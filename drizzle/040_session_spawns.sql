CREATE TABLE IF NOT EXISTS session_spawns (
  child_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  parent_id text REFERENCES sessions(id) ON DELETE CASCADE,
  instance_id text REFERENCES plugin_instances(id) ON DELETE SET NULL,
  parent_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (child_id <> parent_id)
);
CREATE INDEX IF NOT EXISTS session_spawns_parent_idx ON session_spawns(parent_id);
CREATE INDEX IF NOT EXISTS session_spawns_pending_idx ON session_spawns(instance_id, parent_key) WHERE parent_id IS NULL;
INSERT INTO schema_migrations(version,checksum) VALUES('040_session_spawns','session_spawns_v1') ON CONFLICT DO NOTHING;
