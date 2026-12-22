ALTER TABLE mcp_connections
  ADD COLUMN IF NOT EXISTS transport TEXT NOT NULL DEFAULT 'streamable-http'
  CHECK (transport IN ('streamable-http', 'sse'));
