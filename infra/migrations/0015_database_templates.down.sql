DROP INDEX IF EXISTS idx_records_default_template;
ALTER TABLE records DROP COLUMN IF EXISTS is_default_template;
