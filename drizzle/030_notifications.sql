ALTER TABLE session_presence ADD COLUMN IF NOT EXISTS activity text;
ALTER TABLE session_presence ADD COLUMN IF NOT EXISTS expired_at timestamptz;
UPDATE session_presence SET expired_at = now() WHERE state <> 'closed' AND seen_at <= now() - interval '65 seconds';
CREATE INDEX IF NOT EXISTS session_presence_pending_expiry_idx ON session_presence (seen_at) WHERE state <> 'closed' AND expired_at IS NULL;

CREATE TABLE IF NOT EXISTS notification_settings (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bark_key text NOT NULL,
  subscriptions text[] NOT NULL DEFAULT '{}',
  last_test_at timestamptz
);
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL REFERENCES notification_settings(user_id) ON DELETE CASCADE,
  kind text NOT NULL,
  object_id text NOT NULL,
  fields text[] NOT NULL DEFAULT '{}',
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_deliveries_due_idx ON notification_deliveries (available_at, id);
CREATE TABLE IF NOT EXISTS notification_completions (
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  reporter text NOT NULL,
  completion_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, reporter, completion_id)
);

-- Queue inside the source transaction. Each recipient is checked again at delivery.
CREATE OR REPLACE FUNCTION pcp_queue_notification(event_kind text, target_id text, changed_fields text[] DEFAULT '{}')
RETURNS void LANGUAGE sql AS $$
  INSERT INTO notification_deliveries (user_id, kind, object_id, fields)
  SELECT n.user_id, event_kind, target_id, changed_fields
    FROM notification_settings n JOIN users u ON u.id = n.user_id
   WHERE event_kind = ANY(n.subscriptions) AND (
     u.is_admin OR EXISTS (
       SELECT 1 FROM tasks t WHERE event_kind LIKE 'task.%' AND t.id = target_id AND t.owner_user_id = n.user_id
     ) OR EXISTS (
       SELECT 1 FROM sessions s
        WHERE ((event_kind LIKE 'session.%' AND s.id = target_id) OR (event_kind LIKE 'task.%' AND s.task_id = target_id))
          AND s.class <> 'group'
          AND (s.owner_user_id = n.user_id OR EXISTS (
            SELECT 1 FROM identities i WHERE i.user_id = n.user_id AND i.principal = s.principal
          ))
     )
   );
$$;

CREATE OR REPLACE FUNCTION pcp_notify_task_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE changed text[] := '{}';
BEGIN
  IF NEW.title IS DISTINCT FROM OLD.title THEN
    PERFORM pcp_queue_notification('task.renamed', NEW.id);
  END IF;
  IF (NEW.parent_id, NEW.topic_id) IS DISTINCT FROM (OLD.parent_id, OLD.topic_id) THEN
    PERFORM pcp_queue_notification('task.moved', NEW.id);
  END IF;
  IF NEW.due_at IS DISTINCT FROM OLD.due_at THEN changed := array_append(changed, 'deadline'); END IF;
  IF NEW.priority IS DISTINCT FROM OLD.priority THEN changed := array_append(changed, 'importance'); END IF;
  IF NEW.completed IS DISTINCT FROM OLD.completed THEN changed := array_append(changed, 'stage'); END IF;
  IF NEW.description IS DISTINCT FROM OLD.description THEN changed := array_append(changed, 'description'); END IF;
  IF NEW.expected_turns IS DISTINCT FROM OLD.expected_turns THEN changed := array_append(changed, 'expected turns'); END IF;
  IF cardinality(changed) > 0 THEN
    PERFORM pcp_queue_notification('task.updated', NEW.id, changed);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS pcp_task_notifications ON tasks;
CREATE TRIGGER pcp_task_notifications AFTER UPDATE OF title, parent_id, topic_id, due_at, priority, completed, description, expected_turns ON tasks
FOR EACH ROW EXECUTE FUNCTION pcp_notify_task_change();

CREATE OR REPLACE FUNCTION pcp_notify_task_create() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tasks WHERE id = NEW.id) THEN
    PERFORM pcp_queue_notification('task.created', NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS pcp_task_creation_notification ON tasks;
CREATE CONSTRAINT TRIGGER pcp_task_creation_notification AFTER INSERT ON tasks DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION pcp_notify_task_create();

INSERT INTO schema_migrations (version, checksum) VALUES ('030_notifications', 'bark_subscriptions_and_session_activity') ON CONFLICT (version) DO NOTHING;
