ALTER TABLE users ADD COLUMN IF NOT EXISTS enter_for_new_line BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS date_format TEXT NOT NULL DEFAULT 'relative' CHECK (date_format IN ('relative', 'mdy', 'dmy', 'ymd'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS auto_timezone BOOLEAN NOT NULL DEFAULT false;
