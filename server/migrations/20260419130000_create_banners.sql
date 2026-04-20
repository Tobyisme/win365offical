-- +goose Up
-- +goose StatementBegin
CREATE TABLE banners (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title        text NOT NULL DEFAULT '',
    image_url    text NOT NULL,
    target_url   text NOT NULL DEFAULT '',
    target_blank boolean NOT NULL DEFAULT false,
    position     integer NOT NULL DEFAULT 0,
    enabled      boolean NOT NULL DEFAULT true,
    starts_at    timestamptz NULL,
    ends_at      timestamptz NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_banners_position ON banners (position, created_at DESC);
CREATE INDEX idx_banners_active ON banners (enabled, starts_at, ends_at);

CREATE TRIGGER trg_banners_updated_at
BEFORE UPDATE ON banners
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_banners_updated_at ON banners;
DROP INDEX IF EXISTS idx_banners_active;
DROP INDEX IF EXISTS idx_banners_position;
DROP TABLE IF EXISTS banners;
-- +goose StatementEnd
