-- +goose Up
-- +goose StatementBegin

-- Adds a 10-second grace window to refresh-token rotation so that two tabs
-- hitting /auth/refresh simultaneously (both arrive carrying the same stale
-- wk_rt cookie, both pass the initial lookup, then the second races the
-- first by a few ms) do not false-positive as a reuse attack.
--
-- Design:
--   rotated_to        — UUID of the child row this token rotated into. NULL
--                       for tokens that were NOT rotated (logout, disabled
--                       user, family-wipe, etc.). Set with rotated_at and
--                       revoked_at at rotation time.
--   rotated_at        — when the rotation happened. The handler compares
--                       this to now() - INTERVAL '10 seconds': if a revoked
--                       token was rotated within the grace window, follow
--                       rotated_to to the child and serve the child's raw
--                       token via grace_child_token so the slow tab
--                       catches up. Outside the window -> genuine reuse,
--                       wipe the family.
--   grace_child_token — the raw opaque refresh-token string of the child
--                       row. Lives ONLY for the grace window so a concurrent
--                       tab can receive the same wk_rt the first tab got.
--                       The handler clears this column (to NULL) whenever it
--                       observes rotated_at falling outside the grace window
--                       during a regular refresh call, and the housekeeping
--                       cleanup deletes the whole row 7 days later anyway.
--                       Yes, this is a raw credential at rest — that is the
--                       unavoidable cost of the grace window. The exposure
--                       is bounded by 10 seconds + the first lazy-clear
--                       opportunity, and reuse-after-grace still triggers
--                       family wipe so a leak here is self-healing.
--
-- rotated_to is a self-reference FK with ON DELETE SET NULL so the 7-day
-- housekeeping DELETE doesn't fail when it reaps a parent before its child.
ALTER TABLE user_refresh_tokens
    ADD COLUMN rotated_to uuid REFERENCES user_refresh_tokens(id) ON DELETE SET NULL,
    ADD COLUMN rotated_at timestamptz,
    ADD COLUMN grace_child_token text;

ALTER TABLE admin_refresh_tokens
    ADD COLUMN rotated_to uuid REFERENCES admin_refresh_tokens(id) ON DELETE SET NULL,
    ADD COLUMN rotated_at timestamptz,
    ADD COLUMN grace_child_token text;

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin

ALTER TABLE admin_refresh_tokens
    DROP COLUMN IF EXISTS grace_child_token,
    DROP COLUMN IF EXISTS rotated_at,
    DROP COLUMN IF EXISTS rotated_to;

ALTER TABLE user_refresh_tokens
    DROP COLUMN IF EXISTS grace_child_token,
    DROP COLUMN IF EXISTS rotated_at,
    DROP COLUMN IF EXISTS rotated_to;

-- +goose StatementEnd
