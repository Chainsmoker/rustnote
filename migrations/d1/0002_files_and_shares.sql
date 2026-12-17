-- 0002_files_and_shares.sql — File explorer folders, R2-backed files,
-- file-note relations, and folder magic-link shares (public or password-protected).

CREATE TABLE file_folders (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    parent_id TEXT NULL REFERENCES file_folders(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE INDEX idx_file_folders_workspace_parent
    ON file_folders(workspace_id, parent_id, name);

CREATE TABLE files (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    folder_id TEXT NULL REFERENCES file_folders(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('image', 'document', 'markdown', 'spreadsheet', 'archive')),
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256 TEXT NOT NULL,
    r2_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
);

CREATE INDEX idx_files_workspace_folder
    ON files(workspace_id, folder_id, name);

CREATE TABLE file_note_links (
    file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (file_id, note_id)
);

CREATE INDEX idx_file_note_links_note
    ON file_note_links(note_id);

CREATE TABLE file_notes (
    id TEXT PRIMARY KEY NOT NULL,
    file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('md', 'txt')),
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_file_notes_file
    ON file_notes(file_id, created_at DESC);

CREATE TABLE folder_shares (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES file_folders(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    password_hash TEXT NULL,
    password_salt TEXT NULL,
    expires_at TEXT NULL,
    revoked_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_folder_shares_workspace_folder
    ON folder_shares(workspace_id, folder_id, revoked_at);

CREATE TABLE folder_share_grants (
    id TEXT PRIMARY KEY NOT NULL,
    share_id TEXT NOT NULL REFERENCES folder_shares(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX idx_folder_share_grants_share
    ON folder_share_grants(share_id, expires_at);
