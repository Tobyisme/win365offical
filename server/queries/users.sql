-- name: GetUserByID :one
SELECT *
FROM users
WHERE id = $1
LIMIT 1;

-- name: GetUserByLineUserID :one
SELECT *
FROM users
WHERE line_user_id = $1
LIMIT 1;

-- name: UpsertLineUser :one
INSERT INTO users (
    line_user_id,
    display_name,
    picture_url,
    agent_line_id
) VALUES (
    $1, $2, $3, $4
)
ON CONFLICT (line_user_id) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    picture_url  = EXCLUDED.picture_url
RETURNING *;

-- name: BindUserToAgentLine :one
UPDATE users
SET
    agent_line_id = $2,
    bound_at      = now()
WHERE id = $1
  AND agent_line_id IS NULL
RETURNING *;

-- name: AdminRebindUser :one
UPDATE users
SET
    agent_line_id = $2,
    bound_at      = now()
WHERE id = $1
RETURNING *;

-- name: ListUsersByAgentLine :many
SELECT *
FROM users
WHERE agent_line_id = $1
  AND (sqlc.narg('search')::text IS NULL
       OR line_user_id ILIKE '%' || sqlc.narg('search')::text || '%'
       OR display_name ILIKE '%' || sqlc.narg('search')::text || '%')
  AND (sqlc.narg('enabled')::boolean IS NULL
       OR enabled = sqlc.narg('enabled')::boolean)
  AND (sqlc.narg('cursor_created_at')::timestamptz IS NULL
       OR created_at < sqlc.narg('cursor_created_at')::timestamptz)
ORDER BY created_at DESC
LIMIT COALESCE(sqlc.narg('lim')::int, 50);

-- name: DisableUser :exec
UPDATE users
SET enabled = false
WHERE id = $1;

-- name: DeleteServiceAccessLogsByUser :exec
-- Clears all service_access_log rows for a single user. Paired with
-- HardDeleteUser so the RESTRICT FK on service_access_log.user_id does not
-- block the user row delete.
DELETE FROM service_access_log WHERE user_id = $1;

-- name: HardDeleteUser :exec
-- Irreversibly removes the user row. user_service_access rows cascade
-- automatically; service_access_log must be cleared separately (see above).
DELETE FROM users WHERE id = $1;

-- name: EnableUser :exec
UPDATE users
SET enabled = true
WHERE id = $1;

-- name: ListUsersPlatform :many
-- Platform-scope user listing across ALL agent lines. LEFT JOIN agent_lines
-- because agent_line_id may still be NULL (user created but not yet bound).
SELECT
    sqlc.embed(users),
    COALESCE(al.code, '')::text AS agent_line_code,
    COALESCE(al.name, '')::text AS agent_line_name
FROM users
LEFT JOIN agent_lines al ON al.id = users.agent_line_id
WHERE (sqlc.narg('agent_line_id')::uuid IS NULL
       OR users.agent_line_id = sqlc.narg('agent_line_id')::uuid)
  AND (sqlc.narg('enabled')::boolean IS NULL
       OR users.enabled = sqlc.narg('enabled')::boolean)
  AND (sqlc.narg('search')::text IS NULL
       OR users.line_user_id ILIKE '%' || sqlc.narg('search')::text || '%'
       OR users.display_name ILIKE '%' || sqlc.narg('search')::text || '%')
  AND (sqlc.narg('cursor_created_at')::timestamptz IS NULL
       OR users.created_at < sqlc.narg('cursor_created_at')::timestamptz
       OR (users.created_at = sqlc.narg('cursor_created_at')::timestamptz
           AND users.id < sqlc.narg('cursor_id')::uuid))
ORDER BY users.created_at DESC, users.id DESC
LIMIT COALESCE(sqlc.narg('lim')::int, 50);

-- name: GetUserPlatformByID :one
-- Platform-scope detail fetch. LEFT JOIN agent_lines so unbound users still resolve.
SELECT
    sqlc.embed(users),
    COALESCE(al.code, '')::text AS agent_line_code,
    COALESCE(al.name, '')::text AS agent_line_name
FROM users
LEFT JOIN agent_lines al ON al.id = users.agent_line_id
WHERE users.id = $1
LIMIT 1;
