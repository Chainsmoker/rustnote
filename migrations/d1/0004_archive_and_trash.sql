-- 0004_archive_and_trash.sql — Add archive support to notes and archive/trash
-- support to files.

ALTER TABLE notes ADD COLUMN archived_at TEXT NULL;

CREATE INDEX idx_notes_workspace_archived
    ON notes(workspace_id, archived_at DESC)
    WHERE deleted_at IS NULL AND archived_at IS NOT NULL;

ALTER TABLE files ADD COLUMN archived_at TEXT NULL;
ALTER TABLE files ADD COLUMN deleted_at TEXT NULL;

CREATE INDEX idx_files_workspace_archived
    ON files(workspace_id, archived_at DESC)
    WHERE deleted_at IS NULL AND archived_at IS NOT NULL;

CREATE INDEX idx_files_workspace_trashed
    ON files(workspace_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;
