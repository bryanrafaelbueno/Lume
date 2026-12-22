ALTER TABLE users ADD COLUMN IF NOT EXISTS number_format TEXT NOT NULL DEFAULT 'default' CHECK (number_format IN ('default', 'comma', 'dot'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_discoverable BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_follow_up TEXT NOT NULL DEFAULT 'automatic' CHECK (ai_follow_up IN ('automatic', 'steer', 'queue'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS show_text_direction BOOLEAN NOT NULL DEFAULT false;
