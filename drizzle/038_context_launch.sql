ALTER TABLE task_context_policies ADD COLUMN IF NOT EXISTS launch_key text;
CREATE UNIQUE INDEX IF NOT EXISTS context_launch_owner_key ON task_context_policies(owner_user_id,launch_key) WHERE launch_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS task_published_briefs (
  task_id text REFERENCES tasks(id) ON DELETE CASCADE,
  revision integer NOT NULL, publisher text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body jsonb NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(task_id,revision)
);
CREATE TABLE IF NOT EXISTS context_history_snapshots (
  grant_hash text REFERENCES task_context_grants(token_hash) ON DELETE CASCADE,
  source_id text REFERENCES sessions(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE, rows_json jsonb NOT NULL,
  PRIMARY KEY(grant_hash,source_id)
);
INSERT INTO schema_migrations(version,checksum) VALUES('038_context_launch','context_launch_brief_snapshot_v1') ON CONFLICT DO NOTHING;
