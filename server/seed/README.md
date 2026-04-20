# win369 — Database Seeds

Idempotent seed data for a fresh dev/demo database. Lives outside
`server/migrations/` so goose does not try to parse these files as migrations
(filenames here intentionally do not follow goose's `<timestamp>_<name>.sql`
convention).

## When to run

Once, after the initial `goose up` on a fresh database. The scripts use
`ON CONFLICT DO NOTHING` so reruns are safe but will not update existing rows.

## Files

- `001_initial.sql` — platform_config singleton, demo agent lines (A001/A002),
  demo admin accounts, sample services, and default agent-line → service grants.
  Passwords and LINE/LIFF credentials are placeholders — rotate before any
  non-dev use.

## How to run

```bash
docker exec -i postgres psql -U toby -d win369 -v ON_ERROR_STOP=1 \
  < server/seed/001_initial.sql
```

Or via the Makefile target (see `server/migrations/README.md`):

```bash
make -C server seed
```
