-- +goose Up
-- +goose StatementBegin
CREATE TYPE admin_scope AS ENUM ('platform', 'agent_line');
CREATE TYPE service_type AS ENUM ('analysis', 'prediction', 'data', 'other');
CREATE TYPE sso_mode AS ENUM ('public', 'query_token', 'signed_url', 'internal_jwt');
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TYPE IF EXISTS sso_mode;
DROP TYPE IF EXISTS service_type;
DROP TYPE IF EXISTS admin_scope;
-- +goose StatementEnd
