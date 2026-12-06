ALTER TABLE sessions ADD COLUMN IF NOT EXISTS external_key text;
ALTER TABLE plugin_instances ADD COLUMN IF NOT EXISTS client_type text NOT NULL DEFAULT 'plugin';
ALTER TABLE plugin_instances ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'upload';
ALTER TABLE plugin_instances ADD COLUMN IF NOT EXISTS scope_session_id text REFERENCES sessions(id) ON DELETE CASCADE;
ALTER TABLE plugin_instances ADD COLUMN IF NOT EXISTS credential_expires_at timestamptz;
ALTER TABLE plugin_instances ADD COLUMN IF NOT EXISTS rotated_at timestamptz;
ALTER TABLE plugin_instances ADD COLUMN IF NOT EXISTS last_confirmed_sync_at timestamptz;
ALTER TABLE plugin_bind_requests ADD COLUMN IF NOT EXISTS client_type text NOT NULL DEFAULT 'plugin';
ALTER TABLE plugin_bind_requests ADD COLUMN IF NOT EXISTS oauth_client_id text;
ALTER TABLE plugin_bind_requests ADD COLUMN IF NOT EXISTS pending_credential text;
ALTER TABLE plugin_bind_requests ADD COLUMN IF NOT EXISTS next_poll_at timestamptz;
ALTER TABLE plugin_bind_requests ADD COLUMN IF NOT EXISTS poll_interval integer NOT NULL DEFAULT 5;
CREATE TABLE IF NOT EXISTS connection_sessions (
  instance_id text NOT NULL REFERENCES plugin_instances(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('upload', 'resume')),
  local_key text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, session_id, purpose)
);
CREATE UNIQUE INDEX IF NOT EXISTS connection_sessions_local_key_idx ON connection_sessions(instance_id, local_key);
-- Existing clients have a 30-day upgrade window; no new rights are granted.
UPDATE plugin_instances SET credential_expires_at = now() + interval '30 days'
WHERE credential_expires_at IS NULL;
-- Adopt only unambiguous existing device/owner pairs into their existing connection.
INSERT INTO connection_sessions(instance_id, session_id, purpose, local_key)
SELECT i.id, s.id, 'upload', s.external_key FROM plugin_instances i JOIN sessions s
ON s.owner_user_id = i.owner_user_id AND s.device_id = i.device_id AND s.agent_name = 'codex'
WHERE NOT i.revoked AND (SELECT count(*) FROM plugin_instances other
WHERE other.owner_user_id = i.owner_user_id AND other.device_id = i.device_id AND NOT other.revoked) = 1
ON CONFLICT DO NOTHING;
INSERT INTO schema_migrations(version, checksum) VALUES ('031_connections', 'purpose_owner_connection_session_rotation_v1') ON CONFLICT DO NOTHING;
