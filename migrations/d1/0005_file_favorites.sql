-- Add favorite flag to files for workspace Favorites pinning.

ALTER TABLE files ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1));

CREATE INDEX idx_files_workspace_favorites
    ON files (workspace_id, updated_at DESC, id ASC)
    WHERE deleted_at IS NULL AND archived_at IS NULL AND favorite = 1;
