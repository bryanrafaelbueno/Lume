ALTER TABLE oauth_connections DROP COLUMN IF EXISTS metadata;
DELETE FROM oauth_connections WHERE provider IN ('github', 'figma', 'zendesk');
ALTER TABLE oauth_connections DROP CONSTRAINT IF EXISTS oauth_connections_provider_check;
ALTER TABLE oauth_connections
  ADD CONSTRAINT oauth_connections_provider_check
  CHECK (provider IN ('google'));
