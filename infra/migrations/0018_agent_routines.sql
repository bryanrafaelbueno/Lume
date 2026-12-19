CREATE TABLE IF NOT EXISTS agent_routines (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT REFERENCES ai_agents(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  instructions TEXT NOT NULL,
  schedule JSONB NOT NULL DEFAULT '{"frequency":"daily","time":"09:00"}'::jsonb,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agent_routines_due ON agent_routines(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_agent_routines_workspace ON agent_routines(workspace_id, created_at DESC);

ALTER TABLE agent_routines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON agent_routines;
CREATE POLICY tenant_isolation ON agent_routines
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

CREATE TABLE IF NOT EXISTS agent_routine_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  routine_id TEXT NOT NULL REFERENCES agent_routines(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  trigger_kind TEXT NOT NULL DEFAULT 'schedule' CHECK (trigger_kind IN ('schedule', 'manual')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  output TEXT,
  error TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_routine_runs_routine ON agent_routine_runs(routine_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_routine_runs_workspace ON agent_routine_runs(workspace_id, started_at DESC);

ALTER TABLE agent_routine_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON agent_routine_runs;
CREATE POLICY tenant_isolation ON agent_routine_runs
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
