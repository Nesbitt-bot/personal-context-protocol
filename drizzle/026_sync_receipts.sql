CREATE TABLE IF NOT EXISTS sync_receipts (
  session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  source_key text NOT NULL UNIQUE,
  provider text NOT NULL,
  device_id text,
  source_fingerprint text,
  source_updated_at timestamptz,
  cursor integer NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'synced' CHECK (state IN ('synced', 'queued', 'failed', 'conflict', 'never')),
  last_error text,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  deployment_version text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_receipts_state_idx ON sync_receipts(state);
