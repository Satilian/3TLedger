# Ledger API

## Local setup

Use Go 1.23 and a dedicated PostgreSQL database (13 or newer). Copy
`.env.example` to `.env`, set `DATABASE_URL`, then run from this directory:

```sh
go run ./cmd/migrate -env .env
```

Start the repository's `dev.ps1` with the frontend running. The script loads
the local service environment. For a standalone server export the variables
from the example in your shell before running `go run .`. The server expects
an identity service at `IDENTITY_URL` and an HTTPS origin in `PUBLIC_BASE_URL`.
Readiness verifies that the migration has run.

## Accounts

All routes are relative to `/api/v1/accounts`. Forward the identity session
cookies. For writes send the browser Origin and the `X-CSRF-Token` returned
by `GET /api/v1/session`.

- GET returns `{accounts, currencies}` including archived accounts. The currency
  map gives the permitted decimal places for each supported currency.
- POST creates an account and its opening operation atomically. Example body:

```json
{"name":"Wallet","type":"cash","currency":"EUR","openingBalance":{"amount":"12.50","date":"2026-01-02"}}
```

- GET `/{id}` returns a single account. PATCH accepts changes to `name`,
  `type` and `institution`. Currency is immutable.
- PUT `/{id}/opening-balance` accepts `{"amount":"-10.25","date":"2026-01-02"}`.
- POST `/{id}/archive` and POST `/{id}/restore` take no body.

Writes return the resulting account. Monetary values are signed decimal
strings. The balance sums recorded operations, including the opening amount.
The opening date is a calendar date, not a scheduled posting time.
Every change records before and after snapshots in `account_events`.

## Verification and release

Run `go test ./...` and `go vet ./...`. Set `LEDGER_TEST_DATABASE_URL` to
a disposable PostgreSQL database to enable the integration test. It creates
and drops its own schema. From the ledger frontend directory run
`node --test tests/*.mjs` (Node 24), `pnpm exec tsc --noEmit` and `pnpm build`.

For the production workflow set `LEDGER_ENV_SECRET` to the Kubernetes Secret
name containing `DATABASE_URL`, and `APP_HOST` to the application hostname.
The Helm pre-install/pre-upgrade Job runs the embedded Goose migrations.
Deploy ledger-api before the frontend. Check `/health/ready` on the service
and the authenticated accounts list through the same-origin API gateway.
