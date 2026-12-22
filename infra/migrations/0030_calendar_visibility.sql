CREATE TABLE IF NOT EXISTS calendar_calendars (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'local',
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#2352D8',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_calendar_calendars_workspace ON calendar_calendars(workspace_id, provider);

ALTER TABLE calendar_calendars ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON calendar_calendars;
CREATE POLICY tenant_isolation ON calendar_calendars
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

CREATE TABLE IF NOT EXISTS calendar_visibility (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL REFERENCES calendar_calendars(id) ON DELETE CASCADE,
  visible BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id, calendar_id)
);

ALTER TABLE calendar_visibility ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON calendar_visibility;
CREATE POLICY tenant_isolation ON calendar_visibility
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS calendar_id TEXT;
CREATE INDEX IF NOT EXISTS idx_calendar_events_calendar ON calendar_events(workspace_id, calendar_id);

INSERT INTO calendar_calendars (id, workspace_id, provider, external_id, name, color, is_primary)
SELECT 'cal_local_' || id, id, 'local', 'default', 'Lume Calendar', '#2352D8', true
FROM workspaces
ON CONFLICT (workspace_id, provider, external_id) DO NOTHING;

UPDATE calendar_events SET calendar_id = 'cal_local_' || workspace_id
WHERE calendar_id IS NULL AND provider <> 'google';

INSERT INTO calendar_calendars (id, workspace_id, provider, external_id, name, color, is_primary)
SELECT DISTINCT 'cal_g_' || workspace_id || '_primary', workspace_id, 'google', 'primary', 'Google Calendar', '#0F9D58', true
FROM calendar_events
WHERE provider = 'google'
ON CONFLICT (workspace_id, provider, external_id) DO NOTHING;

UPDATE calendar_events SET calendar_id = (
  SELECT c.id FROM calendar_calendars c
  WHERE c.workspace_id = calendar_events.workspace_id AND c.provider = 'google' AND c.external_id = 'primary'
)
WHERE provider = 'google' AND calendar_id IS NULL;
