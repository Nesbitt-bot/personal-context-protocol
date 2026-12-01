ALTER TABLE tasks ADD COLUMN IF NOT EXISTS owner_user_id text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE topics ADD COLUMN IF NOT EXISTS owner_user_id text REFERENCES users(id) ON DELETE SET NULL;
INSERT INTO schema_migrations(version, checksum) VALUES ('025_board_ownership','member_work_items') ON CONFLICT DO NOTHING;
