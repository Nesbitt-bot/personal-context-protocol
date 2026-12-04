CREATE TABLE IF NOT EXISTS plugin_bind_requests (
  id text PRIMARY KEY,
  code_hash text NOT NULL UNIQUE,
  device_id text NOT NULL,
  label text NOT NULL,
  plugin_version text NOT NULL,
  platform text NOT NULL,
  capabilities jsonb NOT NULL DEFAULT '[]',
  owner_user_id text REFERENCES users(id) ON DELETE SET NULL,
  instance_id text REFERENCES plugin_instances(id) ON DELETE SET NULL,
  desired_config jsonb,
  poll_hash text NOT NULL,
  credential_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  approved_at timestamptz,
  claimed_at timestamptz
);
CREATE INDEX IF NOT EXISTS plugin_bind_requests_expires_idx ON plugin_bind_requests(expires_at);
