CREATE TABLE IF NOT EXISTS workspace_contacts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT,
  phone TEXT,
  company TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workspace_contacts_workspace ON workspace_contacts(workspace_id, lower(name), created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_contacts_email
  ON workspace_contacts(workspace_id, lower(email)) WHERE email IS NOT NULL;

ALTER TABLE workspace_contacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON workspace_contacts;
CREATE POLICY tenant_isolation ON workspace_contacts
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
