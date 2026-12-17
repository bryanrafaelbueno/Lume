-- Make public links default to live collaborative editing and upgrade existing public pages.
ALTER TABLE pages ALTER COLUMN public_level SET DEFAULT 'edit';
UPDATE pages SET public_level = 'edit', updated_at = now() WHERE general_access = 'public' AND public_level = 'view';
