-- Lume Workspace — documentos CRDT Yjs para colaboração em tempo real
CREATE TABLE IF NOT EXISTS yjs_documents (
  page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_yjs_documents_workspace ON yjs_documents(workspace_id);

ALTER TABLE yjs_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON yjs_documents;
CREATE POLICY tenant_isolation ON yjs_documents
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
