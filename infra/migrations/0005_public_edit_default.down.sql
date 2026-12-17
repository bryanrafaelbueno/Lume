-- Rollback the default public link level.
ALTER TABLE pages ALTER COLUMN public_level SET DEFAULT 'view';
