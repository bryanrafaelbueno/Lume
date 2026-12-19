ALTER TABLE ai_sessions ADD COLUMN IF NOT EXISTS share_token TEXT;
ALTER TABLE ai_sessions ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_sessions_share_token ON ai_sessions(share_token);
