DROP INDEX IF EXISTS idx_ai_sessions_share_token;
ALTER TABLE ai_sessions DROP COLUMN IF EXISTS shared_at;
ALTER TABLE ai_sessions DROP COLUMN IF EXISTS share_token;
