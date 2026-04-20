# win369 — Database Migrations

Postgres 17 schema for the multi-agent gaming analytics service platform.
Migrations are in [goose](https://github.com/pressly/goose) format.

## Connection

```
postgres://toby:postgres@localhost:5432/win369?sslmode=disable
```

The local Postgres is running inside the `postgres` Docker container.

## File layout

```
server/migrations/
  20260418120000_init_extensions_and_helpers.sql   -- pgcrypto + set_updated_at()
  20260418120100_create_enum_types.sql              -- admin_scope / service_type / sso_mode
  20260418120200_create_platform_config.sql
  20260418120300_create_agent_lines.sql
  20260418120400_create_admin_users.sql
  20260418120500_create_users.sql
  20260418120600_create_services.sql
  20260418120700_create_agent_line_services.sql
  20260418120800_create_user_service_access.sql
  20260418120900_create_service_access_log.sql
  README.md
```

One file per table keeps diffs reviewable and rollbacks safe.
Enums/extensions/helper function live in their own migrations because they are
shared by several tables and should be torn down last.

Seed data lives in [`server/seed/`](../seed/) — goose must not see it
(filenames without a `<timestamp>_<name>` prefix abort the whole run). Run
seeds once after the initial `goose up` on a fresh database.

## Running migrations with goose

Install goose once:

```bash
go install github.com/pressly/goose/v3/cmd/goose@latest
```

Apply all migrations:

```bash
cd /Users/toby/Desktop/win369/server
goose -dir migrations postgres "postgres://toby:postgres@localhost:5432/win369?sslmode=disable" up
```

Other useful commands:

```bash
goose -dir migrations postgres "$DSN" status
goose -dir migrations postgres "$DSN" down      # roll back one step
goose -dir migrations postgres "$DSN" reset     # roll everything back
goose -dir migrations postgres "$DSN" redo      # down + up of latest
```

## Running migrations without goose (Docker + psql)

Useful for quick syntax checks or CI environments that do not have Go:

```bash
# Apply every Up block in order
for f in server/migrations/20260418*.sql; do
  docker exec -i postgres psql -U toby -d win369 \
    -v ON_ERROR_STOP=1 -f - < "$f"
done
```

Note: goose's `-- +goose Up` / `-- +goose Down` markers are SQL comments, so the
files are valid SQL and `psql` runs only the statements (both Up and Down blocks
would execute — acceptable here because every Down is `DROP ... IF EXISTS`,
but the correct path is always the goose CLI).

## Loading seed data

```bash
docker exec -i postgres psql -U toby -d win369 -v ON_ERROR_STOP=1 \
  < server/seed/001_initial.sql
```

The seed script is idempotent (`ON CONFLICT DO NOTHING`) so it is safe to rerun.

### Seed credentials

| Role                | Email                    | Password  |
| ------------------- | ------------------------ | --------- |
| Platform super admin| `admin@win369.local`     | `admin123`|
| A001 agent admin    | `a001-admin@win369.local`| `admin123`|
| A002 agent admin    | `a002-admin@win369.local`| `admin123`|

bcrypt hash used: `$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy`
(rotate immediately for any non-dev environment).

`platform_config` is seeded with placeholder ciphertext fields — replace them
with real LINE credentials before using the LINE / LIFF integration.

## Schema summary

| Table                 | Purpose                                               |
| --------------------- | ----------------------------------------------------- |
| `platform_config`     | Global LINE / LIFF / JWT config — single row enforced |
| `admin_users`         | Platform super admin + agent-line admins              |
| `agent_lines`         | Agent line tenants (subdomain code)                   |
| `users`               | LINE-authenticated end users, bound to one agent line |
| `services`            | Service catalog managed by the platform               |
| `agent_line_services` | Platform → agent-line service whitelist               |
| `user_service_access` | Agent-line → user service whitelist                   |
| `service_access_log`  | Launch audit log                                       |

## Suggested Makefile targets

```makefile
DSN ?= postgres://toby:postgres@localhost:5432/win369?sslmode=disable

migrate-up:
	goose -dir migrations postgres "$(DSN)" up

migrate-down:
	goose -dir migrations postgres "$(DSN)" down

migrate-status:
	goose -dir migrations postgres "$(DSN)" status

migrate-reset:
	goose -dir migrations postgres "$(DSN)" reset

seed:
	docker exec -i postgres psql -U toby -d win369 -v ON_ERROR_STOP=1 < seed/001_initial.sql
```
