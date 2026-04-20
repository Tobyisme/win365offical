-- +goose Up
-- +goose StatementBegin
CREATE EXTENSION IF NOT EXISTS pgcrypto;
ALTER TABLE services ADD COLUMN sso_secret text NOT NULL DEFAULT '';
-- Backfill existing rows that need one (internal_jwt / query_token):
UPDATE services SET sso_secret = encode(gen_random_bytes(32), 'hex')
  WHERE sso_mode IN ('internal_jwt', 'query_token') AND sso_secret = '';
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE services DROP COLUMN IF EXISTS sso_secret;
-- +goose StatementEnd
