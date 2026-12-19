ALTER TABLE users ADD COLUMN IF NOT EXISTS week_starts_on SMALLINT NOT NULL DEFAULT 0 CHECK (week_starts_on IN (0, 1));
ALTER TABLE users ADD COLUMN IF NOT EXISTS startup_page TEXT NOT NULL DEFAULT 'last' CHECK (startup_page IN ('last', 'home'));
