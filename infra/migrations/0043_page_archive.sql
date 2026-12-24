ALTER TABLE pages ADD COLUMN IF NOT EXISTS archived_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pages_archived_workspace ON pages(workspace_id, is_archived, archived_at DESC);
