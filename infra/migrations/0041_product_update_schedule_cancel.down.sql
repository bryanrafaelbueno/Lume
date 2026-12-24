DELETE FROM product_update_deliveries WHERE status = 'canceled';
ALTER TABLE product_update_deliveries DROP CONSTRAINT IF EXISTS product_update_deliveries_status_check;
ALTER TABLE product_update_deliveries ADD CONSTRAINT product_update_deliveries_status_check
  CHECK (status IN ('pending', 'sent', 'failed'));
ALTER TABLE product_update_campaigns DROP COLUMN IF EXISTS canceled_at;
ALTER TABLE product_update_campaigns DROP COLUMN IF EXISTS scheduled_at;
