-- +goose Up
ALTER TABLE sessions
    ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    ADD COLUMN platform text NOT NULL DEFAULT 'Unknown device';
CREATE INDEX sessions_by_user ON sessions(user_id) WHERE user_id IS NOT NULL;

-- +goose Down
DROP INDEX sessions_by_user;
ALTER TABLE sessions DROP COLUMN public_id, DROP COLUMN platform;
