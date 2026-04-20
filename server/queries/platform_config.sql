-- name: GetPlatformConfig :one
SELECT *
FROM platform_config
WHERE singleton = true
LIMIT 1;

-- name: UpdatePlatformConfig :one
UPDATE platform_config
SET
    line_channel_id                  = COALESCE(sqlc.narg('line_channel_id'), line_channel_id),
    line_channel_secret_cipher       = COALESCE(sqlc.narg('line_channel_secret_cipher'), line_channel_secret_cipher),
    line_channel_access_token_cipher = COALESCE(sqlc.narg('line_channel_access_token_cipher'), line_channel_access_token_cipher),
    liff_id                          = COALESCE(sqlc.narg('liff_id'), liff_id),
    jwt_secret_cipher                = COALESCE(sqlc.narg('jwt_secret_cipher'), jwt_secret_cipher),
    settings                         = COALESCE(sqlc.narg('settings'), settings)
WHERE singleton = true
RETURNING *;
