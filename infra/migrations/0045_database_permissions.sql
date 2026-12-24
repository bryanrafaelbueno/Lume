CREATE TABLE IF NOT EXISTS database_permissions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
  principal_kind TEXT NOT NULL CHECK (principal_kind IN ('user', 'group')),
  principal_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('none', 'view', 'comment', 'edit', 'full')),
  can_create_pages BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (database_id, principal_kind, principal_id)
);
CREATE INDEX IF NOT EXISTS idx_database_permissions_database ON database_permissions(database_id);
CREATE INDEX IF NOT EXISTS idx_database_permissions_workspace ON database_permissions(workspace_id);

ALTER TABLE database_permissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON database_permissions;
CREATE POLICY tenant_isolation ON database_permissions
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

CREATE TABLE IF NOT EXISTS property_access_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  data_source_id TEXT NOT NULL REFERENCES data_sources(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL,
  principal_kind TEXT NOT NULL CHECK (principal_kind IN ('default', 'user', 'group')),
  principal_id TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL CHECK (level IN ('inherit', 'edit_property', 'edit_values', 'view_values', 'view_property', 'none')),
  created_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (data_source_id, property_id, principal_kind, principal_id)
);
CREATE INDEX IF NOT EXISTS idx_property_access_rules_data_source ON property_access_rules(data_source_id);
CREATE INDEX IF NOT EXISTS idx_property_access_rules_workspace ON property_access_rules(workspace_id);

ALTER TABLE property_access_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON property_access_rules;
CREATE POLICY tenant_isolation ON property_access_rules
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
