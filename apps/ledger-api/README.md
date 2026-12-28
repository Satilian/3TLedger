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

## Categories

Migration 00002 requires PostgreSQL contrib and permission to create
`pg_trgm`, or an existing installation on the service search path. Rollback
keeps the extension. Use a UTF-8 database with Unicode-aware case folding.

The same cookie and CSRF requirements apply under `/api/v1/categories`.
First access initializes 12 starter links. GET returns `{categories}` filtered
by optional `type=expense|income`, `status=active|archived` (default active)
and `locale=ru` (English fallback). GET `/suggestions?type=expense&q=car`
returns up to ten entries in `suggestions` with availability and catalog IDs.

POST with `{"categoryId":"<catalog UUID>"}` to attach a shared entry or
`{"type":"expense","name":"Repairs","icon":"wrench","color":"green"}`
to create a private one. GET and PATCH `/{id}` use the personal link ID.
PATCH supports name, icon, color and sortOrder. Null clears a display override.
POST `/{id}/archive` or `/{id}/restore` retains that ID. Restore accepts an
optional name to resolve a conflict atomically. Duplicate active labels
within a type return 409, including collisions in another supported locale.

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

## Transactions

Apply migrations through 00004 before deploying the API. GET /api/v1/operations returns
the signed-in user's transaction history, newest operation date first. Opening
balances are excluded. A transfer appears once. History currently has no paging.

POST /api/v1/operations uses the same session, Origin and CSRF checks as accounts.
Example expense body:

```json
{
  "type": "expense",
  "accountId": "00000000-0000-0000-0000-000000000001",
  "categoryId": "00000000-0000-0000-0000-000000000002",
  "amount": "12.34",
  "date": "2026-04-12",
  "note": "Lunch"
}
```

Use the active user category's **id** from GET /api/v1/categories. Its type must
match income or expense. For a transfer supply destinationId instead of categoryId.
Both accounts must be active, distinct and use the same currency. Amounts are
positive decimal strings. The server assigns signs to the account postings.
POST returns 201 with the transaction ID and fields. Check history before retrying
a request with an unknown outcome, as repeated submissions create new entries.

PUT /api/v1/operations/{id} accepts the same complete body as POST and
returns the updated transaction with its original ID. DELETE on the same path
returns the removed ID. Both require the same session, Origin and CSRF headers.
Unknown entries and entries owned by another user return 404.

The transaction, all affected postings and the corresponding outbox event
(transaction.created, transaction.updated or transaction.deleted) commit together.
Deletion retains the last snapshot in the outbox. Delivery to the event broker
is pending. Migration rollback refuses to discard historical events.

## Monthly budgets

Apply migration 00005 before deploying Ledger. The gateway forwards the specific
`/api/v1/budgets/monthly` path to Ledger so that actual spending is read directly
from current transactions. Other budget routes keep their existing upstream.

GET `/api/v1/budgets/monthly?month=2026-07&currency=USD&locale=en` returns the
user's expense categories, decimal string limits and actual expenses, available
account currencies, decimal scale and CSRF token. The default is the first
currency alphabetically. With no accounts the response is `{"currencies":[]}`.
Expenses without limits count toward spending. Transfers and income are excluded.

PUT `/api/v1/budgets/monthly/{userCategoryId}?month=2026-07&currency=USD`
with `{"amount":"250.00"}` sets a positive limit. DELETE removes the limit.
Both require Origin and X-CSRF-Token and return the updated plan.
A month without its own plan inherits the most recent preceding snapshot for
that currency. Its first edit saves a separate snapshot, even after removing
the last limit. Changes affect subsequent months up to the next saved plan.
Rollback requires an empty monthly_budgets table.
