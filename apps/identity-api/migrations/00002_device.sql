-- +goose Up
CREATE TABLE trusted_devices (
    session_hash bytea PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    device_hash bytea UNIQUE,
    sealed_refresh bytea NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX device_expiry ON trusted_devices(expires_at);

-- +goose Down
DROP TABLE trusted_devices;
