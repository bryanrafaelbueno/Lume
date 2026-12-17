-- Rollback for Yjs document revision
ALTER TABLE yjs_documents DROP COLUMN IF EXISTS revision;
