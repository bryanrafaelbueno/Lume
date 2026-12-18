ALTER TABLE subscriptions ALTER COLUMN provider SET DEFAULT 'sandbox';
ALTER TABLE integration_connections DROP CONSTRAINT IF EXISTS integration_connections_status_check;
ALTER TABLE integration_connections ALTER COLUMN status SET DEFAULT 'sandbox';
ALTER TABLE integration_connections
  ADD CONSTRAINT integration_connections_status_check CHECK (status IN ('connected', 'disconnected', 'sandbox', 'error'));
ALTER TABLE ai_connectors DROP CONSTRAINT IF EXISTS ai_connectors_status_check;
ALTER TABLE ai_connectors ALTER COLUMN status SET DEFAULT 'sandbox';
ALTER TABLE ai_connectors
  ADD CONSTRAINT ai_connectors_status_check CHECK (status IN ('connected', 'disconnected', 'sandbox', 'error'));
