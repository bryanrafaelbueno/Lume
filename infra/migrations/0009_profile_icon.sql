-- Profile avatars can use an icon from the Lume icon set, an emoji, a brand icon or an uploaded image.
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_icon TEXT;
