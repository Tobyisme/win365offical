-- name: UpsertServiceAdminGrant :one
INSERT INTO service_agent_admin_grants (
    agent_line_id,
    service_id,
    granted_by,
    notes
) VALUES (
    $1, $2, $3, $4
)
ON CONFLICT (agent_line_id, service_id) DO UPDATE SET
    granted_by = EXCLUDED.granted_by,
    granted_at = now(),
    notes      = EXCLUDED.notes
RETURNING *;

-- name: DeleteServiceAdminGrant :exec
DELETE FROM service_agent_admin_grants
WHERE agent_line_id = $1 AND service_id = $2;

-- name: ListServiceAdminGrantsByService :many
-- All agent lines that have admin-grant for a given service. Super-admin uses
-- this to show "who can administer this service".
SELECT
    sqlc.embed(service_agent_admin_grants),
    sqlc.embed(agent_lines)
FROM service_agent_admin_grants
JOIN agent_lines ON agent_lines.id = service_agent_admin_grants.agent_line_id
WHERE service_agent_admin_grants.service_id = $1
ORDER BY agent_lines.code ASC;

-- name: ListServiceAdminGrantsByAgentLine :many
-- Services a given agent line can administer. Agent's /me/services calls this.
-- Joins services so frontend knows service code/name/icon for sidebar rendering.
-- Filters soft-deleted services, keeps disabled ones (grant stays visible so
-- super admin decisions aren't invisible; frontend/proxy can disable access
-- separately if enabled=false).
SELECT sqlc.embed(services)
FROM service_agent_admin_grants
JOIN services ON services.id = service_agent_admin_grants.service_id
WHERE service_agent_admin_grants.agent_line_id = $1
  AND services.deleted_at IS NULL
  AND services.has_agent_admin = true
ORDER BY services.sort_order ASC, services.name ASC;

-- name: IsServiceAdminGrantedToAgentLine :one
-- Gate used by the proxy middleware. Returns true iff the (line, service) pair
-- has a live grant AND the line itself is still enabled AND the service is
-- still admin-capable + not soft-deleted + enabled.
SELECT EXISTS (
    SELECT 1
    FROM service_agent_admin_grants g
    JOIN agent_lines al ON al.id = g.agent_line_id
    JOIN services s ON s.id = g.service_id
    WHERE g.agent_line_id = $1
      AND g.service_id = $2
      AND al.enabled = true
      AND s.enabled = true
      AND s.has_agent_admin = true
      AND s.deleted_at IS NULL
)::boolean AS allowed;
