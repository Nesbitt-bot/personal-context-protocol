CREATE TABLE IF NOT EXISTS plugin_instances (
  id text PRIMARY KEY,
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  label text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  desired_config jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  report jsonb NOT NULL DEFAULT '{}',
  last_seen_at timestamptz,
  revoked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plugin_instances_owner_idx ON plugin_instances(owner_user_id);

ALTER TABLE sync_receipts ADD COLUMN IF NOT EXISTS snapshot_hash text;
