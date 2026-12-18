ALTER TABLE records ADD COLUMN IF NOT EXISTS is_default_template BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_records_default_template
  ON records(data_source_id)
  WHERE is_default_template = true;
