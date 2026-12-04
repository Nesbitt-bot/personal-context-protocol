UPDATE plugin_instances
SET desired_config = desired_config || '{"model":null,"reasoning_effort":null}'::jsonb
WHERE desired_config->'model' IS DISTINCT FROM 'null'::jsonb OR desired_config->'reasoning_effort' IS DISTINCT FROM 'null'::jsonb;

UPDATE plugin_bind_requests
SET desired_config = desired_config || '{"model":null,"reasoning_effort":null}'::jsonb
WHERE desired_config IS NOT NULL AND (desired_config->'model' IS DISTINCT FROM 'null'::jsonb OR desired_config->'reasoning_effort' IS DISTINCT FROM 'null'::jsonb);
