package migrations

import "embed"

const SchemaReadyQuery = "SELECT to_regclass('accounts') IS NOT NULL AND to_regclass('operations') IS NOT NULL AND to_regclass('account_events') IS NOT NULL"

//go:embed *.sql
var Files embed.FS
