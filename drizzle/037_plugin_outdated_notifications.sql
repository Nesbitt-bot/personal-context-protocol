CREATE TABLE IF NOT EXISTS plugin_update_notifications (
  instance_id text NOT NULL REFERENCES plugin_instances(id) ON DELETE CASCADE,
  release_version text NOT NULL,
  PRIMARY KEY (instance_id, release_version)
);

INSERT INTO schema_migrations (version, checksum)
VALUES ('037_plugin_outdated_notifications', 'deduplicated_plugin_update_notifications')
ON CONFLICT (version) DO NOTHING;
