-- name: UpsertAgentLineService :one
INSERT INTO agent_line_services (
    agent_line_id,
    service_id,
    enabled,
    granted_by,
    notes
) VALUES (
    $1, $2, $3, $4, $5
)
ON CONFLICT (agent_line_id, service_id) DO UPDATE SET
    enabled    = EXCLUDED.enabled,
    granted_by = EXCLUDED.granted_by,
    granted_at = now(),
    notes      = EXCLUDED.notes
RETURNING *;

-- name: DeleteAgentLineService :exec
DELETE FROM agent_line_services
WHERE agent_line_id = $1 AND service_id = $2;

-- name: ListAgentLineServices :many
SELECT
    sqlc.embed(agent_line_services),
    sqlc.embed(services)
FROM agent_line_services
JOIN services ON services.id = agent_line_services.service_id
WHERE agent_line_services.agent_line_id = $1
ORDER BY services.sort_order ASC, services.created_at ASC;

-- name: IsServiceEnabledForAgentLine :one
-- Returns true only when the (agent_line, service) pair is explicitly granted
-- AND the owning agent line itself is still enabled. Joining agent_lines here
-- closes a revocation gap: a platform-disabled agent line would previously
-- still let its users launch services on their existing JWTs.
SELECT EXISTS (
    SELECT 1
    FROM agent_line_services als
    JOIN agent_lines al ON al.id = als.agent_line_id
    WHERE als.agent_line_id = $1
      AND als.service_id = $2
      AND als.enabled = true
      AND al.enabled = true
)::boolean AS allowed;

-- name: ListEnabledServicesForAgentLine :many
-- Services this agent line is currently granted AND that are still catalog-
-- enabled. Used by the agent-line admin UI to know which services may be
-- handed to users. No cursor — returns the full set.
SELECT services.*
FROM agent_line_services
JOIN services ON services.id = agent_line_services.service_id
WHERE agent_line_services.agent_line_id = $1
  AND agent_line_services.enabled = true
  AND services.enabled = true
ORDER BY services.sort_order ASC, services.name ASC;
