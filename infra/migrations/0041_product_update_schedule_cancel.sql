ALTER TABLE product_update_campaigns ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;
ALTER TABLE product_update_campaigns ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMPTZ;
ALTER TABLE product_update_deliveries DROP CONSTRAINT IF EXISTS product_update_deliveries_status_check;
ALTER TABLE product_update_deliveries ADD CONSTRAINT product_update_deliveries_status_check
  CHECK (status IN ('pending', 'sent', 'failed', 'canceled'));
