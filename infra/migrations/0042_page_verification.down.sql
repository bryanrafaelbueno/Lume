DROP TABLE IF EXISTS page_owners;
ALTER TABLE pages DROP COLUMN IF EXISTS verification_expiry_notified_at;
ALTER TABLE pages DROP COLUMN IF EXISTS verified_by;
ALTER TABLE pages DROP COLUMN IF EXISTS verification_expires_at;
ALTER TABLE pages DROP COLUMN IF EXISTS verified_at;
