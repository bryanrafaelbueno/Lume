CREATE TABLE IF NOT EXISTS workspace_invite_links (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  rotated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_workspace_invite_links_token_hash ON workspace_invite_links(token_hash);

ALTER TABLE workspace_invite_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON workspace_invite_links;
CREATE POLICY tenant_isolation ON workspace_invite_links
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
