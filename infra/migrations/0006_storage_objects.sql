-- Persistent object storage for serverless deployments without external S3 credentials.
CREATE TABLE IF NOT EXISTS storage_objects (
  key TEXT PRIMARY KEY,
  data BYTEA NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
