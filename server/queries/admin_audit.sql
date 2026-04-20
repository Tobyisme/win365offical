-- name: InsertAdminActionAudit :one
-- Writes a single admin-action audit row. Sensitive fields (passwords, secrets,
-- tokens) MUST be stripped by the caller BEFORE JSON-encoding before/after.
INSERT INTO admin_action_audit (
    admin_id,
    actor_scope,
    agent_line_id,
    action,
    resource_type,
    resource_id,
    "before",
    "after",
    ip,
    user_agent,
    request_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
)
RETURNING id, created_at;

-- name: ListAdminActionAudits :many
-- Lists admin-action audit rows joined with admin_users and agent_lines so the
-- caller can render actor identity and agent line without N+1 lookups.
-- Supports optional filters: admin_id, agent_line_id, action substring (ILIKE),
-- since/until timestamptz window, offset + limit for pagination.
SELECT
    aa.id,
    aa.created_at,
    aa.admin_id,
    aa.actor_scope,
    aa.agent_line_id,
    aa.action,
    aa.resource_type,
    aa.resource_id,
    aa."before",
    aa."after",
    aa.ip,
    aa.user_agent,
    aa.request_id,
    au.username::text          AS admin_username,
    au.display_name::text      AS admin_display_name,
    COALESCE(al.code, '')::text AS agent_line_code,
    COALESCE(al.name, '')::text AS agent_line_name
FROM admin_action_audit aa
JOIN admin_users au ON au.id = aa.admin_id
LEFT JOIN agent_lines al ON al.id = aa.agent_line_id
WHERE (sqlc.narg('admin_id')::uuid IS NULL
       OR aa.admin_id = sqlc.narg('admin_id')::uuid)
  AND (sqlc.narg('agent_line_id')::uuid IS NULL
       OR aa.agent_line_id = sqlc.narg('agent_line_id')::uuid)
  AND (sqlc.narg('action')::text IS NULL
       OR aa.action ILIKE '%' || sqlc.narg('action')::text || '%')
  AND (sqlc.narg('since')::timestamptz IS NULL
       OR aa.created_at >= sqlc.narg('since')::timestamptz)
  AND (sqlc.narg('until')::timestamptz IS NULL
       OR aa.created_at < sqlc.narg('until')::timestamptz)
ORDER BY aa.created_at DESC, aa.id DESC
LIMIT sqlc.arg('lim')::int OFFSET sqlc.arg('off')::int;

-- name: CountAdminActionAudits :one
-- Returns the total count of admin-action audit rows matching the filters.
-- Pairs with ListAdminActionAudits so the UI can render a running total.
SELECT COUNT(*)::bigint AS total
FROM admin_action_audit aa
WHERE (sqlc.narg('admin_id')::uuid IS NULL
       OR aa.admin_id = sqlc.narg('admin_id')::uuid)
  AND (sqlc.narg('agent_line_id')::uuid IS NULL
       OR aa.agent_line_id = sqlc.narg('agent_line_id')::uuid)
  AND (sqlc.narg('action')::text IS NULL
       OR aa.action ILIKE '%' || sqlc.narg('action')::text || '%')
  AND (sqlc.narg('since')::timestamptz IS NULL
       OR aa.created_at >= sqlc.narg('since')::timestamptz)
  AND (sqlc.narg('until')::timestamptz IS NULL
       OR aa.created_at < sqlc.narg('until')::timestamptz);
