-- Replace the non-Notion custom view type with the standard minimal list layout.
UPDATE views v
SET type = 'list',
    name = CASE
      WHEN v.name <> 'Custom' THEN v.name
      WHEN EXISTS (
        SELECT 1 FROM views other
        WHERE other.database_id = v.database_id AND other.id <> v.id AND other.name = 'List'
      ) THEN 'List 2'
      ELSE 'List'
    END,
    config = jsonb_set(COALESCE(v.config, '{}'::jsonb), '{type}', '"list"'::jsonb, true),
    updated_at = now()
WHERE v.type = 'custom';
