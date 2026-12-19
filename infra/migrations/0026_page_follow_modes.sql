ALTER TABLE follows ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'all' CHECK (mode IN ('all', 'mentions'));
