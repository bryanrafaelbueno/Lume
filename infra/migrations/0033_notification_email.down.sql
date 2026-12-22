DROP INDEX IF EXISTS idx_notifications_email_pending;
ALTER TABLE notifications DROP COLUMN IF EXISTS email_error;
ALTER TABLE notifications DROP COLUMN IF EXISTS email_sent_at;
