-- name: UpsertUserServiceAccess :one
INSERT INTO user_service_access (
    user_id,
    service_id,
    enabled,
    granted_by,
    expires_at,
    notes
) VALUES (
    $1, $2, $3, $4, $5, $6
)
ON CONFLICT (user_id, service_id) DO UPDATE SET
    enabled    = EXCLUDED.enabled,
    granted_by = EXCLUDED.granted_by,
    granted_at = now(),
    expires_at = EXCLUDED.expires_at,
    notes      = EXCLUDED.notes
RETURNING *;

-- name: DeleteUserServiceAccess :exec
DELETE FROM user_service_access
WHERE user_id = $1 AND service_id = $2;

-- name: ListUserServiceAccess :many
SELECT
    sqlc.embed(user_service_access),
    sqlc.embed(services)
FROM user_service_access
JOIN services ON services.id = user_service_access.service_id
WHERE user_service_access.user_id = $1
ORDER BY services.sort_order ASC, services.created_at ASC;

-- name: IsServiceEnabledForUser :one
SELECT EXISTS (
    SELECT 1
    FROM user_service_access
    WHERE user_id = $1
      AND service_id = $2
      AND enabled = true
      AND (expires_at IS NULL OR expires_at > now())
)::boolean AS allowed;

-- name: GrantAgentLineServicesToUser :exec
-- Auto-grants every currently-enabled service of the given agent line to the
-- user with enabled=true. Used when a user first binds to an agent line so
-- they can immediately launch all catalog services the line offers. Existing
-- rows are left untouched (ON CONFLICT DO NOTHING) to avoid overwriting any
-- admin-revoked grants.
INSERT INTO user_service_access (user_id, service_id, enabled)
SELECT $1, als.service_id, true
FROM agent_line_services als
JOIN services s ON s.id = als.service_id
WHERE als.agent_line_id = $2
  AND als.enabled = true
  AND s.enabled = true
ON CONFLICT (user_id, service_id) DO NOTHING;
