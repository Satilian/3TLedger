package migrations

import "embed"

const SchemaReadyQuery = "SELECT to_regclass('accounts') IS NOT NULL AND to_regclass('operations') IS NOT NULL AND to_regclass('account_events') IS NOT NULL AND to_regclass('categories') IS NOT NULL AND to_regclass('user_categories') IS NOT NULL AND to_regclass('category_events') IS NOT NULL AND to_regclass('category_translations') IS NOT NULL AND to_regclass('transactions') IS NOT NULL AND to_regclass('transaction_outbox') IS NOT NULL AND to_regclass('transaction_events') IS NOT NULL AND to_regclass('monthly_budgets') IS NOT NULL"

//go:embed *.sql
var Files embed.FS
