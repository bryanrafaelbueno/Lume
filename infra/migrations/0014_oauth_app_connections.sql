-- Allow per-user OAuth app connections for every integration provider and store provider-specific metadata.
ALTER TABLE oauth_connections DROP CONSTRAINT IF EXISTS oauth_connections_provider_check;
ALTER TABLE oauth_connections
  ADD CONSTRAINT oauth_connections_provider_check
  CHECK (provider IN ('google', 'github', 'figma', 'zendesk'));
ALTER TABLE oauth_connections ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
