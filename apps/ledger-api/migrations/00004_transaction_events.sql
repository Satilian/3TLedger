-- +goose Up
-- Events outlive their source and a transaction can now emit multiple events.
ALTER TABLE transaction_outbox
 DROP CONSTRAINT transaction_outbox_transaction_id_key,
 DROP CONSTRAINT transaction_outbox_transaction_id_fkey;
CREATE INDEX transaction_events ON transaction_outbox(transaction_id, created_at);

-- +goose Down
-- Refuse rollback if it would require discarding any events.
DROP INDEX transaction_events;
ALTER TABLE transaction_outbox
 ADD UNIQUE(transaction_id),
 ADD FOREIGN KEY(transaction_id) REFERENCES transactions(id);
