-- +goose Up
CREATE TABLE transactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 account_id uuid NOT NULL REFERENCES accounts,
 destination_id uuid REFERENCES accounts,
 category_id uuid REFERENCES user_categories,
 type text NOT NULL CHECK(type IN ('income','expense','transfer')),
 amount numeric(24,8) NOT NULL CHECK(amount > 0 AND amount <> 'NaN'),
 operation_date date NOT NULL,
 note varchar(240) NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((type='transfer') = (destination_id IS NOT NULL)),
 CHECK ((type='transfer') = (category_id IS NULL)),
 CHECK (account_id <> destination_id)
);
CREATE INDEX transaction_history ON transactions(user_id,operation_date DESC,created_at DESC,id DESC);
CREATE INDEX transaction_category ON transactions(category_id);
ALTER TABLE operations DROP CONSTRAINT operations_type_check,
 ADD COLUMN transaction_id uuid REFERENCES transactions,
 ADD CONSTRAINT operation_kind CHECK (
 (type='opening_balance' AND transaction_id IS NULL) OR
 (transaction_id IS NOT NULL AND ((type IN ('income','transfer_in') AND amount>0)
 OR (type IN ('expense','transfer_out') AND amount<0)))),
 ADD UNIQUE(transaction_id,type);
CREATE TABLE transaction_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 transaction_id uuid UNIQUE NOT NULL REFERENCES transactions,
 event_type text NOT NULL DEFAULT 'transaction.created',
 payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz
);
-- +goose Down
-- Refuse rollback if posted transactions would be lost.
ALTER TABLE operations ADD CONSTRAINT operations_type_check CHECK(type='opening_balance');
DROP TABLE transaction_outbox;
ALTER TABLE operations DROP COLUMN transaction_id;
DROP TABLE transactions;
