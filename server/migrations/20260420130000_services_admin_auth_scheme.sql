-- +goose Up
-- +goose StatementBegin

-- sportbot expects an `X-Internal-Token: <secret>` header (no bearer prefix),
-- bailine expects the standard `Authorization: Bearer <secret>`. Rather than
-- hard-code the scheme per service in Go, we let super-admin pick it per
-- service row. Default is 'bearer' so pre-existing rows stay unchanged.
CREATE TYPE service_admin_auth_scheme AS ENUM ('bearer', 'internal_token');

ALTER TABLE services
    ADD COLUMN agent_admin_auth_scheme service_admin_auth_scheme NOT NULL DEFAULT 'bearer';

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin

ALTER TABLE services
    DROP COLUMN IF EXISTS agent_admin_auth_scheme;

DROP TYPE IF EXISTS service_admin_auth_scheme;

-- +goose StatementEnd
