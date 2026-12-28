-- +goose Up
-- A snapshot is created on first edit. An empty snapshot explicitly stops inheritance.
CREATE TABLE monthly_budgets (
 user_id uuid NOT NULL,
 currency text NOT NULL,
 month date NOT NULL CHECK (extract(day from month) = 1),
 limits jsonb NOT NULL CHECK (jsonb_typeof(limits) = 'object'),
 PRIMARY KEY (user_id, currency, month)
);

-- +goose Down
-- Require explicit backup and removal of plans before rollback.
ALTER TABLE monthly_budgets ADD CONSTRAINT require_empty_budget CHECK (false);
DROP TABLE monthly_budgets;
