-- name: GetAdminUserByUsername :one
SELECT *
FROM admin_users
WHERE username = $1
LIMIT 1;

-- name: GetAdminUserByID :one
SELECT *
FROM admin_users
WHERE id = $1
LIMIT 1;

-- name: CreateAdminUser :one
INSERT INTO admin_users (
    username,
    password_hash,
    display_name,
    scope,
    agent_line_id
) VALUES (
    $1, $2, $3, $4, $5
)
RETURNING *;

-- name: UpdateAdminUserPassword :exec
UPDATE admin_users
SET password_hash = $2
WHERE id = $1;

-- name: UpdateAdminUserLastLogin :exec
UPDATE admin_users
SET last_login_at = now()
WHERE id = $1;

-- name: DisableAdminUser :exec
UPDATE admin_users
SET enabled = false
WHERE id = $1;

-- name: DeleteAdminUser :exec
DELETE FROM admin_users
WHERE id = $1;

-- name: UpdateAdminUserProfile :one
UPDATE admin_users
SET display_name = COALESCE(sqlc.narg('display_name')::varchar, display_name),
    enabled      = COALESCE(sqlc.narg('enabled')::boolean, enabled)
WHERE id = $1
RETURNING *;

-- name: ListAdminUsers :many
SELECT *
FROM admin_users
WHERE (sqlc.narg('scope')::admin_scope IS NULL OR scope = sqlc.narg('scope')::admin_scope)
  AND (sqlc.narg('agent_line_id')::uuid IS NULL OR agent_line_id = sqlc.narg('agent_line_id')::uuid)
  AND (
    sqlc.narg('search')::text IS NULL
    OR username ILIKE '%' || sqlc.narg('search')::text || '%'
    OR display_name ILIKE '%' || sqlc.narg('search')::text || '%'
  )
ORDER BY created_at DESC
LIMIT sqlc.arg('lim')::int OFFSET sqlc.arg('off')::int;

-- name: ListAdminUsersByScope :many
SELECT *
FROM admin_users
WHERE scope = $1
  AND (
      sqlc.narg('agent_line_id')::uuid IS NULL
      OR agent_line_id = sqlc.narg('agent_line_id')::uuid
  )
ORDER BY created_at DESC;
