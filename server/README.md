# win369 server

Go backend for the win369 multi-agent-line SaaS platform.

## Layout

- `cmd/api/` — HTTP entrypoint
- `internal/config/` — koanf-based config (env + yaml)
- `internal/httpx/` — chi router, middleware, error envelope
- `internal/agentline/` — subdomain → scope / agent_line middleware
- `internal/auth/` — JWT signer, LIFF verifier stub, auth middleware
- `internal/db/` — pgxpool init
- `internal/handlers/` — HTTP handlers (user, admin)
- `internal/line/` — LINE Messaging API client + webhook
- `migrations/` — goose SQL migrations (managed by another agent; do not edit in this tree)
- `queries/` — sqlc input queries
- `configs/config.yaml` — default config

## Run

```bash
go run ./cmd/api
```

Then:

```bash
curl http://localhost:8080/healthz
curl http://localhost:8080/readyz
```

## Make targets

See `Makefile`: `run`, `build`, `test`, `lint`, `migrate-up`, `migrate-down`, `sqlc`, `tidy`.

## Subdomain model

- `platform.{base}` → platform admin scope
- `app.{base}` → LIFF user scope
- `{code}.{base}` → agent line scope (looked up via `agent_lines.code`)

Dev ergonomics: when `base_domain=localhost`, requests can pass
`X-Agent-Code: <code>` or `?agent_code=<code>` to simulate an agent subdomain.
