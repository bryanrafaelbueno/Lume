DROP INDEX IF EXISTS idx_pages_archived_workspace;
ALTER TABLE pages DROP COLUMN IF EXISTS archived_by;
