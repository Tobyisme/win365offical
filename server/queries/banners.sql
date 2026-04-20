-- name: ListActiveBanners :many
SELECT *
FROM banners
WHERE enabled = true
  AND (starts_at IS NULL OR starts_at <= now())
  AND (ends_at IS NULL OR ends_at > now())
  AND (cardinality(agent_line_ids) = 0 OR (sqlc.narg('agent_line_id')::uuid IS NOT NULL AND sqlc.narg('agent_line_id')::uuid = ANY(agent_line_ids)))
ORDER BY position ASC, created_at DESC;

-- name: ListAllBanners :many
SELECT *
FROM banners
ORDER BY position ASC, created_at DESC;

-- name: GetBannerByID :one
SELECT *
FROM banners
WHERE id = $1
LIMIT 1;

-- name: CreateBanner :one
INSERT INTO banners (
    title,
    image_url,
    target_url,
    target_blank,
    position,
    enabled,
    starts_at,
    ends_at,
    agent_line_ids
) VALUES (
    COALESCE(sqlc.narg('title')::text, ''),
    $1,
    COALESCE(sqlc.narg('target_url')::text, ''),
    COALESCE(sqlc.narg('target_blank')::boolean, false),
    COALESCE(sqlc.narg('position')::int, 0),
    COALESCE(sqlc.narg('enabled')::boolean, true),
    sqlc.narg('starts_at')::timestamptz,
    sqlc.narg('ends_at')::timestamptz,
    COALESCE(sqlc.narg('agent_line_ids')::uuid[], '{}'::uuid[])
)
RETURNING *;

-- name: UpdateBanner :one
UPDATE banners
SET
    title          = COALESCE(sqlc.narg('title')::text, title),
    image_url      = COALESCE(sqlc.narg('image_url')::text, image_url),
    target_url     = COALESCE(sqlc.narg('target_url')::text, target_url),
    target_blank   = COALESCE(sqlc.narg('target_blank')::boolean, target_blank),
    position       = COALESCE(sqlc.narg('position')::int, position),
    enabled        = COALESCE(sqlc.narg('enabled')::boolean, enabled),
    starts_at      = CASE WHEN sqlc.arg('starts_at_set')::boolean THEN sqlc.narg('starts_at')::timestamptz ELSE starts_at END,
    ends_at        = CASE WHEN sqlc.arg('ends_at_set')::boolean   THEN sqlc.narg('ends_at')::timestamptz   ELSE ends_at   END,
    agent_line_ids = CASE WHEN sqlc.arg('agent_line_ids_set')::boolean THEN COALESCE(sqlc.narg('agent_line_ids')::uuid[], '{}'::uuid[]) ELSE agent_line_ids END
WHERE id = $1
RETURNING *;

-- name: DeleteBanner :exec
DELETE FROM banners
WHERE id = $1;
