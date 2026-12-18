-- Remove simulated integration/connector records and retire legacy status values.
DELETE FROM integration_connections WHERE status = 'sandbox';
DELETE FROM ai_connectors WHERE status = 'sandbox';

ALTER TABLE integration_connections DROP CONSTRAINT IF EXISTS integration_connections_status_check;
UPDATE integration_connections SET status = 'disconnected' WHERE status NOT IN ('connected', 'disconnected', 'error');
ALTER TABLE integration_connections ALTER COLUMN status SET DEFAULT 'disconnected';
ALTER TABLE integration_connections
  ADD CONSTRAINT integration_connections_status_check CHECK (status IN ('connected', 'disconnected', 'error'));

ALTER TABLE ai_connectors DROP CONSTRAINT IF EXISTS ai_connectors_status_check;
UPDATE ai_connectors SET status = 'disconnected' WHERE status NOT IN ('connected', 'disconnected', 'error');
ALTER TABLE ai_connectors ALTER COLUMN status SET DEFAULT 'disconnected';
ALTER TABLE ai_connectors
  ADD CONSTRAINT ai_connectors_status_check CHECK (status IN ('connected', 'disconnected', 'error'));

UPDATE subscriptions SET provider = 'none' WHERE provider = 'sandbox';
ALTER TABLE subscriptions ALTER COLUMN provider SET DEFAULT 'none';
