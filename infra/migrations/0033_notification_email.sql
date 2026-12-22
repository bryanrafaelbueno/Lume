ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_error TEXT;
CREATE INDEX IF NOT EXISTS idx_notifications_email_pending ON notifications(created_at) WHERE email_sent_at IS NULL;
