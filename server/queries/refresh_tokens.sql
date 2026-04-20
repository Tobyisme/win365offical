-- name: CreateUserRefreshToken :one
INSERT INTO user_refresh_tokens (
    user_id,
    token_hash,
    expires_at,
    user_agent,
    ip
) VALUES (
    $1, $2, $3, $4, $5
)
RETURNING *;

-- name: GetUserRefreshTokenByHash :one
SELECT *
FROM user_refresh_tokens
WHERE token_hash = $1
LIMIT 1;

-- name: RevokeUserRefreshToken :exec
UPDATE user_refresh_tokens
SET revoked_at = now()
WHERE id = $1
  AND revoked_at IS NULL;

-- name: RevokeUserRefreshTokenByHash :exec
UPDATE user_refresh_tokens
SET revoked_at = now()
WHERE token_hash = $1
  AND revoked_at IS NULL;

-- name: MarkUserRefreshTokenRotated :exec
-- Marks a refresh token as rotated into a child so a concurrent replay
-- within the 10-second grace window can follow rotated_to / grace_child_token
-- to the new row instead of tripping reuse detection. grace_child_token
-- holds the raw opaque refresh token of the child so the slow tab can be
-- handed the same wk_rt value the first tab received.
UPDATE user_refresh_tokens
SET revoked_at = now(),
    rotated_to = $2,
    rotated_at = now(),
    grace_child_token = $3
WHERE id = $1
  AND revoked_at IS NULL;

-- name: ClearExpiredUserRefreshTokenGracePayloads :exec
-- Wipes the raw child-token payload on every row for this user whose grace
-- window has already passed. Called opportunistically from the refresh
-- handler after a successful rotation so leaked DB snapshots can't replay
-- a long-dormant row's child token.
UPDATE user_refresh_tokens
SET grace_child_token = NULL
WHERE user_id = $1
  AND grace_child_token IS NOT NULL
  AND (rotated_at IS NULL OR rotated_at < now() - INTERVAL '10 seconds');

-- name: GetUserRefreshTokenByID :one
SELECT *
FROM user_refresh_tokens
WHERE id = $1
LIMIT 1;

-- name: RevokeAllUserRefreshTokens :exec
UPDATE user_refresh_tokens
SET revoked_at = now()
WHERE user_id = $1
  AND revoked_at IS NULL;

-- name: RevokeUserRefreshTokensByAgentLine :exec
-- Cascades a DisableAgentLine into every bound user's refresh tokens so
-- disabling an entire line kicks all its users off within the access-token
-- grace window.
UPDATE user_refresh_tokens
SET revoked_at = now()
WHERE revoked_at IS NULL
  AND user_id IN (SELECT id FROM users WHERE agent_line_id = $1);

-- name: TouchUserRefreshToken :exec
UPDATE user_refresh_tokens
SET last_used_at = now()
WHERE id = $1;

-- name: CreateAdminRefreshToken :one
INSERT INTO admin_refresh_tokens (
    admin_id,
    token_hash,
    expires_at,
    user_agent,
    ip
) VALUES (
    $1, $2, $3, $4, $5
)
RETURNING *;

-- name: GetAdminRefreshTokenByHash :one
SELECT *
FROM admin_refresh_tokens
WHERE token_hash = $1
LIMIT 1;

-- name: RevokeAdminRefreshToken :exec
UPDATE admin_refresh_tokens
SET revoked_at = now()
WHERE id = $1
  AND revoked_at IS NULL;

-- name: RevokeAdminRefreshTokenByHash :exec
UPDATE admin_refresh_tokens
SET revoked_at = now()
WHERE token_hash = $1
  AND revoked_at IS NULL;

-- name: MarkAdminRefreshTokenRotated :exec
-- Admin mirror of MarkUserRefreshTokenRotated — links parent -> child and
-- stashes the child raw token for the grace window.
UPDATE admin_refresh_tokens
SET revoked_at = now(),
    rotated_to = $2,
    rotated_at = now(),
    grace_child_token = $3
WHERE id = $1
  AND revoked_at IS NULL;

-- name: ClearExpiredAdminRefreshTokenGracePayloads :exec
-- Admin mirror of ClearExpiredUserRefreshTokenGracePayloads.
UPDATE admin_refresh_tokens
SET grace_child_token = NULL
WHERE admin_id = $1
  AND grace_child_token IS NOT NULL
  AND (rotated_at IS NULL OR rotated_at < now() - INTERVAL '10 seconds');

-- name: GetAdminRefreshTokenByID :one
SELECT *
FROM admin_refresh_tokens
WHERE id = $1
LIMIT 1;

-- name: RevokeAllAdminRefreshTokens :exec
UPDATE admin_refresh_tokens
SET revoked_at = now()
WHERE admin_id = $1
  AND revoked_at IS NULL;

-- name: RevokeAdminRefreshTokensByAgentLine :exec
-- Companion to RevokeUserRefreshTokensByAgentLine — kills the agent-line
-- admin's active sessions when their line is disabled.
UPDATE admin_refresh_tokens
SET revoked_at = now()
WHERE revoked_at IS NULL
  AND admin_id IN (SELECT id FROM admin_users WHERE agent_line_id = $1);

-- name: TouchAdminRefreshToken :exec
UPDATE admin_refresh_tokens
SET last_used_at = now()
WHERE id = $1;

-- name: DeleteStaleUserRefreshTokens :exec
-- Housekeeping: drop revoked or fully-expired refresh rows older than 7 days
-- for the given user. Called lazily from the refresh handler after a
-- successful rotation so tables don't grow without bound.
DELETE FROM user_refresh_tokens
WHERE user_id = $1
  AND (
    (revoked_at IS NOT NULL AND revoked_at < now() - INTERVAL '7 days')
    OR expires_at < now() - INTERVAL '7 days'
  );

-- name: DeleteStaleAdminRefreshTokens :exec
DELETE FROM admin_refresh_tokens
WHERE admin_id = $1
  AND (
    (revoked_at IS NOT NULL AND revoked_at < now() - INTERVAL '7 days')
    OR expires_at < now() - INTERVAL '7 days'
  );
