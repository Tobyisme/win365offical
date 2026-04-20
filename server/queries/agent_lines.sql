-- name: GetAgentLineByCode :one
SELECT *
FROM agent_lines
WHERE code = $1
LIMIT 1;

-- name: GetAgentLineByID :one
SELECT *
FROM agent_lines
WHERE id = $1
LIMIT 1;

-- name: ListAgentLines :many
SELECT *
FROM agent_lines
WHERE
    (sqlc.narg('search')::text IS NULL
     OR code ILIKE '%' || sqlc.narg('search')::text || '%'
     OR name ILIKE '%' || sqlc.narg('search')::text || '%')
  AND (sqlc.narg('enabled')::boolean IS NULL
       OR enabled = sqlc.narg('enabled')::boolean)
ORDER BY created_at DESC
LIMIT COALESCE(sqlc.narg('lim')::int, 100)
OFFSET COALESCE(sqlc.narg('off')::int, 0);

-- name: ListAgentLinesByIDs :many
-- Bulk existence / lookup helper used when validating references from other
-- tables (e.g. banners.agent_line_ids). Returns only rows whose id is in the
-- supplied array — callers compare len(result) vs. len(input) to detect
-- missing ids without a second round-trip.
SELECT *
FROM agent_lines
WHERE id = ANY(sqlc.arg('ids')::uuid[]);

-- name: CreateAgentLine :one
INSERT INTO agent_lines (
    code,
    name,
    contact,
    enabled
) VALUES (
    $1, $2, $3, COALESCE(sqlc.narg('enabled')::boolean, true)
)
RETURNING *;

-- name: UpdateAgentLine :one
UPDATE agent_lines
SET
    name    = COALESCE(sqlc.narg('name'), name),
    contact = COALESCE(sqlc.narg('contact'), contact),
    enabled = COALESCE(sqlc.narg('enabled')::boolean, enabled)
WHERE id = $1
RETURNING *;

-- name: DisableAgentLine :exec
UPDATE agent_lines
SET enabled = false
WHERE id = $1;

-- name: CountUsersByAgentLine :one
SELECT COUNT(*)::bigint AS total
FROM users
WHERE agent_line_id = $1;

-- name: DeleteServiceAccessLogsByAgentLine :exec
DELETE FROM service_access_log WHERE agent_line_id = $1;

-- name: DeleteUsersByAgentLine :exec
DELETE FROM users WHERE agent_line_id = $1;

-- name: DeleteAdminUsersByAgentLine :exec
DELETE FROM admin_users WHERE agent_line_id = $1;

-- name: HardDeleteAgentLine :exec
DELETE FROM agent_lines WHERE id = $1;
