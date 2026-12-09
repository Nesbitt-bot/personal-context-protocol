CREATE TABLE IF NOT EXISTS task_context_policies (
  task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instance_ids jsonb NOT NULL DEFAULT '[]', enabled boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS task_context_revisions (
  id bigserial PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title text NOT NULL, description text, generated boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_context_revisions_task_idx ON task_context_revisions(task_id,id DESC);
CREATE OR REPLACE FUNCTION pcp_capture_context_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' OR (NEW.title,NEW.description) IS DISTINCT FROM (OLD.title,OLD.description) THEN
    INSERT INTO task_context_revisions(task_id,title,description,generated)
    VALUES(NEW.id,NEW.title,NEW.description,COALESCE(NEW.description=NEW.generated_description,false));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pcp_context_revision ON tasks;
CREATE TRIGGER pcp_context_revision AFTER INSERT OR UPDATE OF title,description ON tasks FOR EACH ROW EXECUTE FUNCTION pcp_capture_context_revision();
INSERT INTO task_context_revisions(task_id,title,description,generated)
SELECT id,title,description,COALESCE(description=generated_description,false) FROM tasks t
WHERE NOT EXISTS(SELECT 1 FROM task_context_revisions r WHERE r.task_id=t.id);
CREATE TABLE IF NOT EXISTS task_context_grants (
  token_hash text PRIMARY KEY, instance_id text NOT NULL REFERENCES plugin_instances(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, run_id text NOT NULL,
  policy_task_id text NOT NULL REFERENCES task_context_policies(task_id) ON DELETE CASCADE,
  scope_hash text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS task_context_grants_expiry_idx ON task_context_grants(expires_at);
-- Membership changes retire existing grants, even if an item is later moved
-- back. Checking only a current tree hash would otherwise resurrect old access.
CREATE OR REPLACE FUNCTION pcp_revoke_moved_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM task_context_grants WHERE instance_id IN
    (SELECT id FROM plugin_instances WHERE owner_user_id IN (OLD.owner_user_id,NEW.owner_user_id));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pcp_context_task_moved ON tasks;
CREATE TRIGGER pcp_context_task_moved AFTER UPDATE OF parent_id,owner_user_id ON tasks
FOR EACH ROW WHEN ((OLD.parent_id,OLD.owner_user_id) IS DISTINCT FROM (NEW.parent_id,NEW.owner_user_id)) EXECUTE FUNCTION pcp_revoke_moved_context();
DROP TRIGGER IF EXISTS pcp_context_session_moved ON sessions;
CREATE TRIGGER pcp_context_session_moved AFTER UPDATE OF task_id,owner_user_id,archived,class ON sessions
FOR EACH ROW WHEN ((OLD.task_id,OLD.owner_user_id,OLD.archived,OLD.class) IS DISTINCT FROM (NEW.task_id,NEW.owner_user_id,NEW.archived,NEW.class)) EXECUTE FUNCTION pcp_revoke_moved_context();
INSERT INTO schema_migrations(version,checksum) VALUES('036_task_context','task_context_policy_brief_grant_v1') ON CONFLICT DO NOTHING;
