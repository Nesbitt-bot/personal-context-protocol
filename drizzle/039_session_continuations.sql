CREATE TABLE IF NOT EXISTS session_continuations (
  destination_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  source_id text REFERENCES sessions(id) ON DELETE SET NULL,
  parent_id text REFERENCES tasks(id) ON DELETE SET NULL,
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (source_id <> destination_id)
);
CREATE INDEX IF NOT EXISTS session_continuations_latest ON session_continuations(source_id, created_at DESC);
-- A null policy is reserved for source-only continuations, checked on every read.
ALTER TABLE task_context_grants ALTER COLUMN policy_task_id DROP NOT NULL;
INSERT INTO schema_migrations(version,checksum) VALUES('039_session_continuations','session_continuations_v1') ON CONFLICT DO NOTHING;
