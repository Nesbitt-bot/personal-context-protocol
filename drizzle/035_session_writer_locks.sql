-- 035_session_writer_locks: one short-lived remote writer lease per session.
-- Transcript merge remains append-only and idempotent; this lease prevents two
-- active local sessions from writing the same remote session concurrently.
CREATE TABLE IF NOT EXISTS session_writer_locks (
  session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  owner_key text NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS session_writer_locks_owner_key_idx ON session_writer_locks(owner_key);
CREATE INDEX IF NOT EXISTS session_writer_locks_expires_at_idx ON session_writer_locks(expires_at);
INSERT INTO schema_migrations(version, checksum)
VALUES ('035_session_writer_locks', 'session_writer_lock_lease_v1')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS session_writer_runs (
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id text NOT NULL, owner_key text NOT NULL, ended_at timestamptz,
  PRIMARY KEY(session_id,run_id,owner_key)
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS generated_title text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS generated_summary text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS generated_title text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS generated_description text;

-- All transcript ingestion paths share this fence, including legacy tokens.
-- The sessions row serializes first acquisition and append transactions.
CREATE OR REPLACE FUNCTION pcp_guard_session_writer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lease session_writer_locks; target text;
BEGIN
  target := NEW.session_id;
  PERFORM 1 FROM sessions WHERE id=target FOR UPDATE;
  SELECT * INTO lease FROM session_writer_locks WHERE session_id=target;
  IF FOUND AND (lease.expires_at <= clock_timestamp()
    OR lease.run_id IS DISTINCT FROM current_setting('pcp.writer_run',true)
    OR lease.owner_key IS DISTINCT FROM current_setting('pcp.writer_owner',true)) THEN
    RAISE EXCEPTION 'Unable to append transcript: session lifecycle / writer fence - SESSION_LOCK_REQUIRED' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pcp_message_writer_guard ON messages;
CREATE TRIGGER pcp_message_writer_guard BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION pcp_guard_session_writer();
DROP TRIGGER IF EXISTS pcp_compaction_writer_guard ON compactions;
CREATE TRIGGER pcp_compaction_writer_guard BEFORE INSERT ON compactions FOR EACH ROW EXECUTE FUNCTION pcp_guard_session_writer();
