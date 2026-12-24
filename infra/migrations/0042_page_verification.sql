ALTER TABLE pages ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE pages ADD COLUMN IF NOT EXISTS verification_expires_at TIMESTAMPTZ;
ALTER TABLE pages ADD COLUMN IF NOT EXISTS verified_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE pages ADD COLUMN IF NOT EXISTS verification_expiry_notified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS page_owners (
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_page_owners_workspace ON page_owners(workspace_id, page_id);

ALTER TABLE page_owners ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON page_owners;
CREATE POLICY tenant_isolation ON page_owners
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
