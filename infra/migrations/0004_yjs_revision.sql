-- Lume Workspace - Yjs document revision for HTTP polling fallback
ALTER TABLE yjs_documents ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;
