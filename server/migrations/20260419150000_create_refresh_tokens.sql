-- +goose Up
-- +goose StatementBegin

-- Refresh tokens for LIFF users. Stores only a SHA-256 hash of the
-- token so a DB read never exposes usable credentials. Rotation is
-- enforced by the handler: on successful refresh the current row is
-- marked revoked_at = now() and a new row replaces it. A replayed
-- (already-revoked) token triggers family-wide revocation to contain
-- stolen-token scenarios.
--
-- expires_at is sliding — extended each time the token is refreshed.
-- The handler may also enforce an absolute ceiling computed from
-- created_at; we keep the column here simple.
CREATE TABLE user_refresh_tokens (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash    text        NOT NULL UNIQUE,
    issued_at     timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz NOT NULL,
    revoked_at    timestamptz,
    last_used_at  timestamptz,
    user_agent    text        NOT NULL DEFAULT '',
    ip            text        NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_user_refresh_tokens_user_id
    ON user_refresh_tokens(user_id)
    WHERE revoked_at IS NULL;

CREATE INDEX idx_user_refresh_tokens_expires_at
    ON user_refresh_tokens(expires_at)
    WHERE revoked_at IS NULL;

-- Refresh tokens for platform + agent_line admins. Mirrors the user
-- table with the admin_users foreign key.
CREATE TABLE admin_refresh_tokens (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id      uuid        NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    token_hash    text        NOT NULL UNIQUE,
    issued_at     timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz NOT NULL,
    revoked_at    timestamptz,
    last_used_at  timestamptz,
    user_agent    text        NOT NULL DEFAULT '',
    ip            text        NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_refresh_tokens_admin_id
    ON admin_refresh_tokens(admin_id)
    WHERE revoked_at IS NULL;

CREATE INDEX idx_admin_refresh_tokens_expires_at
    ON admin_refresh_tokens(expires_at)
    WHERE revoked_at IS NULL;

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE IF EXISTS admin_refresh_tokens;
DROP TABLE IF EXISTS user_refresh_tokens;
-- +goose StatementEnd
