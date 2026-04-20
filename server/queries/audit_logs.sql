-- name: ListServiceAccessLogs :many
-- Lists service_access_log rows joined with user / agent_line / service lookups
-- so the callers render denormalized rows without N+1. Cursor is the tuple
-- (launched_at DESC, id DESC); callers pass the previous page's last row.
SELECT
    sqlc.embed(service_access_log),
    u.display_name::text        AS user_display_name,
    u.line_user_id::text        AS user_line_user_id,
    al.code::text               AS agent_line_code,
    al.name::text               AS agent_line_name,
    s.code::text                AS service_code,
    s.name::text                AS service_name,
    s.sso_mode::text            AS service_sso_mode
FROM service_access_log
JOIN users       u  ON u.id  = service_access_log.user_id
JOIN agent_lines al ON al.id = service_access_log.agent_line_id
JOIN services    s  ON s.id  = service_access_log.service_id
WHERE (sqlc.narg('agent_line_id')::uuid IS NULL
       OR service_access_log.agent_line_id = sqlc.narg('agent_line_id')::uuid)
  AND (sqlc.narg('user_id')::uuid IS NULL
       OR service_access_log.user_id = sqlc.narg('user_id')::uuid)
  AND (sqlc.narg('service_id')::uuid IS NULL
       OR service_access_log.service_id = sqlc.narg('service_id')::uuid)
  AND (sqlc.narg('success')::boolean IS NULL
       OR service_access_log.success = sqlc.narg('success')::boolean)
  AND (sqlc.narg('sso_mode')::sso_mode IS NULL
       OR s.sso_mode = sqlc.narg('sso_mode')::sso_mode)
  AND (sqlc.narg('from_ts')::timestamptz IS NULL
       OR service_access_log.launched_at >= sqlc.narg('from_ts')::timestamptz)
  AND (sqlc.narg('to_ts')::timestamptz IS NULL
       OR service_access_log.launched_at < sqlc.narg('to_ts')::timestamptz)
  AND (sqlc.narg('after_ts')::timestamptz IS NULL
       OR service_access_log.launched_at < sqlc.narg('after_ts')::timestamptz
       OR (service_access_log.launched_at = sqlc.narg('after_ts')::timestamptz
           AND service_access_log.id < sqlc.narg('after_id')::bigint))
ORDER BY service_access_log.launched_at DESC, service_access_log.id DESC
LIMIT COALESCE(sqlc.narg('lim')::int, 50);

-- name: GetServiceAccessLogByID :one
SELECT
    sqlc.embed(service_access_log),
    u.display_name::text   AS user_display_name,
    u.line_user_id::text   AS user_line_user_id,
    al.code::text          AS agent_line_code,
    al.name::text          AS agent_line_name,
    s.code::text           AS service_code,
    s.name::text           AS service_name,
    s.sso_mode::text       AS service_sso_mode
FROM service_access_log
JOIN users       u  ON u.id  = service_access_log.user_id
JOIN agent_lines al ON al.id = service_access_log.agent_line_id
JOIN services    s  ON s.id  = service_access_log.service_id
WHERE service_access_log.id = $1;
