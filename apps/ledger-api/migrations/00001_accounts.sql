-- +goose Up
CREATE TABLE accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    name varchar(120) NOT NULL CHECK (btrim(name) <> ''),
    type varchar(32) NOT NULL CHECK (type IN ('checking','savings','credit','investment','cash')),
    institution varchar(120) NOT NULL DEFAULT '',
    currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE INDEX accounts_owner ON accounts(user_id, created_at, id);

CREATE TABLE operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES accounts(id),
    type varchar(32) NOT NULL CHECK (type = 'opening_balance'),
    amount numeric(24,8) NOT NULL CHECK (amount <> 'NaN'),
    operation_date date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX operations_account ON operations(account_id);
CREATE UNIQUE INDEX one_opening_balance ON operations(account_id) WHERE type='opening_balance';

CREATE TABLE account_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts(id),
    actor_id uuid NOT NULL,
    event_type text NOT NULL,
    previous_state jsonb,
    new_state jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE account_events, operations, accounts;
