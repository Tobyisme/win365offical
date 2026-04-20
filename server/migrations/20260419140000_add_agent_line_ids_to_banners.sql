-- +goose Up
-- +goose StatementBegin
ALTER TABLE banners
    ADD COLUMN agent_line_ids uuid[] NOT NULL DEFAULT '{}';

CREATE INDEX idx_banners_agent_line_ids ON banners USING GIN (agent_line_ids);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS idx_banners_agent_line_ids;
ALTER TABLE banners DROP COLUMN IF EXISTS agent_line_ids;
-- +goose StatementEnd
