-- Queries for the SSE kick-notification fan-out. See
-- internal/sessionstream/listener.go for the consumer side. Each query emits a
-- pg_notify per matching id so every live /session/stream connection for that
-- principal receives a "kicked" event within milliseconds.

-- name: NotifyUsersOfAgentLineKicked :exec
-- Fires one NOTIFY user_kicked per user bound to the given agent line. Used by
-- DisableAgentLine / PurgeAgentLine so every bound LIFF tab drops immediately.
SELECT pg_notify('user_kicked', id::text)
FROM users
WHERE agent_line_id = $1;

-- name: NotifyAdminsOfAgentLineKicked :exec
-- Companion to NotifyUsersOfAgentLineKicked: kicks every agent-line admin whose
-- line just went away.
SELECT pg_notify('admin_kicked', id::text)
FROM admin_users
WHERE agent_line_id = $1;
