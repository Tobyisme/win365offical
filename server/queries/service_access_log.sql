-- name: InsertServiceAccessLog :one
INSERT INTO service_access_log (
    user_id,
    service_id,
    agent_line_id,
    ip,
    user_agent,
    success,
    error_code,
    error_msg
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
)
RETURNING *;

-- name: ListRecentLogsByAgentLine :many
SELECT *
FROM service_access_log
WHERE agent_line_id = $1
  AND (sqlc.narg('cursor_launched_at')::timestamptz IS NULL
       OR launched_at < sqlc.narg('cursor_launched_at')::timestamptz)
ORDER BY launched_at DESC
LIMIT COALESCE(sqlc.narg('lim')::int, 50);

-- name: ListRecentLogsByUser :many
SELECT *
FROM service_access_log
WHERE user_id = $1
  AND (sqlc.narg('cursor_launched_at')::timestamptz IS NULL
       OR launched_at < sqlc.narg('cursor_launched_at')::timestamptz)
ORDER BY launched_at DESC
LIMIT COALESCE(sqlc.narg('lim')::int, 50);

-- name: CountLaunchesByAgentLineToday :one
SELECT COUNT(*)::bigint AS total
FROM service_access_log
WHERE agent_line_id = $1
  AND launched_at >= date_trunc('day', now())
  AND launched_at <  date_trunc('day', now()) + interval '1 day';

-- name: CountLaunchesByServiceToday :one
SELECT COUNT(*)::bigint AS total
FROM service_access_log
WHERE service_id = $1
  AND launched_at >= date_trunc('day', now())
  AND launched_at <  date_trunc('day', now()) + interval '1 day';
