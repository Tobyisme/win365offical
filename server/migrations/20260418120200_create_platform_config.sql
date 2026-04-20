-- +goose Up
-- +goose StatementBegin
CREATE TABLE platform_config (
    id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    singleton                   boolean NOT NULL DEFAULT true,
    line_channel_id             varchar(64),
    line_channel_secret_cipher  text,
    line_channel_access_token_cipher text,
    liff_id                     varchar(64),
    jwt_secret_cipher           text,
    settings                    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at                  timestamptz NOT NULL DEFAULT now(),
    updated_at                  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT platform_config_singleton_chk CHECK (singleton = true),
    CONSTRAINT platform_config_singleton_unique UNIQUE (singleton)
);

CREATE TRIGGER trg_platform_config_updated_at
    BEFORE UPDATE ON platform_config
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_platform_config_updated_at ON platform_config;
DROP TABLE IF EXISTS platform_config;
-- +goose StatementEnd
