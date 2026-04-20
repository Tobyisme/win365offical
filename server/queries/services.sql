-- name: GetServiceByID :one
SELECT *
FROM services
WHERE id = $1
  AND deleted_at IS NULL
LIMIT 1;

-- name: GetServiceByCode :one
SELECT *
FROM services
WHERE code = $1
  AND deleted_at IS NULL
LIMIT 1;

-- name: ListServices :many
SELECT *
FROM services
WHERE deleted_at IS NULL
  AND (sqlc.narg('enabled')::boolean IS NULL
       OR enabled = sqlc.narg('enabled')::boolean)
ORDER BY sort_order ASC, created_at ASC;

-- name: CreateService :one
INSERT INTO services (
    code,
    name,
    description,
    service_type,
    sso_mode,
    launch_url,
    icon_url,
    sso_secret,
    enabled,
    sort_order,
    maintenance
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8,
    COALESCE(sqlc.narg('enabled')::boolean, true),
    COALESCE(sqlc.narg('sort_order')::int, 0),
    COALESCE(sqlc.narg('maintenance')::boolean, false)
)
RETURNING *;

-- name: RegenerateServiceSSOSecret :one
UPDATE services
SET sso_secret = encode(gen_random_bytes(32), 'hex')
WHERE id = $1
  AND deleted_at IS NULL
RETURNING *;

-- name: SetServiceSSOSecret :one
UPDATE services
SET sso_secret = $2
WHERE id = $1
  AND deleted_at IS NULL
RETURNING *;

-- name: UpdateService :one
UPDATE services
SET
    name                   = COALESCE(sqlc.narg('name'), name),
    description            = COALESCE(sqlc.narg('description'), description),
    service_type           = COALESCE(sqlc.narg('service_type')::service_type, service_type),
    sso_mode               = COALESCE(sqlc.narg('sso_mode')::sso_mode, sso_mode),
    launch_url             = COALESCE(sqlc.narg('launch_url'), launch_url),
    icon_url               = COALESCE(sqlc.narg('icon_url'), icon_url),
    enabled                = COALESCE(sqlc.narg('enabled')::boolean, enabled),
    sort_order             = COALESCE(sqlc.narg('sort_order')::int, sort_order),
    maintenance            = COALESCE(sqlc.narg('maintenance')::boolean, maintenance),
    has_agent_admin        = COALESCE(sqlc.narg('has_agent_admin')::boolean, has_agent_admin),
    agent_admin_base_url   = COALESCE(sqlc.narg('agent_admin_base_url'), agent_admin_base_url),
    agent_admin_auth_token = COALESCE(sqlc.narg('agent_admin_auth_token'), agent_admin_auth_token),
    agent_admin_auth_scheme = COALESCE(sqlc.narg('agent_admin_auth_scheme')::service_admin_auth_scheme, agent_admin_auth_scheme)
WHERE id = $1
  AND deleted_at IS NULL
RETURNING *;

-- name: DisableService :exec
UPDATE services
SET enabled = false
WHERE id = $1
  AND deleted_at IS NULL;

-- name: SoftDeleteService :exec
UPDATE services
SET deleted_at = now(), enabled = false
WHERE id = $1 AND deleted_at IS NULL;
