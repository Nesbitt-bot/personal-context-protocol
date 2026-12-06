ALTER TABLE notification_settings
  ADD COLUMN id text NOT NULL DEFAULT 'legacy',
  ADD COLUMN nickname text NOT NULL DEFAULT 'Bark device';

ALTER TABLE notification_deliveries
  DROP CONSTRAINT notification_deliveries_user_id_fkey,
  ADD COLUMN device_id text NOT NULL DEFAULT 'legacy',
  ADD COLUMN device_nickname text NOT NULL DEFAULT 'Bark device',
  ADD COLUMN event_id bigint;
ALTER TABLE notification_settings
  DROP CONSTRAINT notification_settings_pkey,
  ADD PRIMARY KEY (user_id, id);
ALTER TABLE notification_deliveries ADD FOREIGN KEY (user_id, device_id)
  REFERENCES notification_settings(user_id, id) ON DELETE CASCADE;
CREATE INDEX notification_deliveries_device_idx ON notification_deliveries (user_id, device_id);

CREATE SEQUENCE notification_event_id_seq AS bigint;
ALTER TABLE notification_history
  ADD COLUMN device_id text NOT NULL DEFAULT 'legacy',
  ADD COLUMN device_nickname text NOT NULL DEFAULT 'Bark device',
  ADD COLUMN event_id bigint,
  ADD COLUMN event_at timestamptz;

-- Older records have no shared event identity. Preserve each as a distinct event.
UPDATE notification_history SET event_id = id, event_at = created_at;
SELECT setval('notification_event_id_seq', COALESCE(max(event_id) + 1, 1), false) FROM notification_history;
UPDATE notification_deliveries SET event_id = nextval('notification_event_id_seq');
ALTER TABLE notification_deliveries ALTER COLUMN event_id SET NOT NULL;
ALTER TABLE notification_history
  ALTER COLUMN event_id SET NOT NULL,
  ALTER COLUMN event_at SET NOT NULL;
CREATE INDEX notification_history_user_event_idx ON notification_history (user_id, event_id DESC);
CREATE INDEX notification_history_user_device_idx ON notification_history (user_id, device_id, id DESC);

-- Allocate one event ID for the entire fan-out. Workers retain it across retries.
CREATE OR REPLACE FUNCTION pcp_queue_notification(event_kind text, target_id text, changed_fields text[] DEFAULT '{}')
RETURNS void LANGUAGE sql AS $$
  WITH event AS MATERIALIZED (SELECT nextval('notification_event_id_seq') AS id)
  INSERT INTO notification_deliveries (user_id, device_id, device_nickname, event_id, kind, object_id, fields)
  SELECT n.user_id, n.id, n.nickname, event.id, event_kind, target_id, changed_fields
    FROM notification_settings n JOIN users u ON u.id = n.user_id CROSS JOIN event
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

INSERT INTO schema_migrations (version, checksum)
VALUES ('033_notification_devices', 'bark_devices_event_fanout') ON CONFLICT (version) DO NOTHING;
