CREATE TABLE IF NOT EXISTS notification_history (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  object_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'retrying', 'skipped')),
  title text NOT NULL,
  body text NOT NULL,
  detail text,
  attempt integer NOT NULL CHECK (attempt > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_history_user_id_idx ON notification_history (user_id, id DESC);
CREATE INDEX IF NOT EXISTS events_created_id_idx ON events (created_at DESC, id DESC);
INSERT INTO schema_migrations (version, checksum)
VALUES ('032_notification_history', 'bark_delivery_status_history')
ON CONFLICT (version) DO NOTHING;
