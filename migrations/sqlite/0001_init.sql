-- 0001_init.sql — Initial local SQLite schema for workspaces, projects, folders and notes.
-- Applied inside a transaction managed by `crates/storage-sqlite` via PRAGMA user_version.

CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
) STRICT;

CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description_md TEXT NOT NULL DEFAULT '',
    archived_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
) STRICT;

CREATE INDEX idx_projects_workspace
    ON projects(workspace_id, archived_at, updated_at DESC);

CREATE TABLE folders (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    parent_id TEXT NULL REFERENCES folders(id) ON DELETE CASCADE,
    project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    rank INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    CHECK (parent_id IS NULL OR parent_id <> id)
) STRICT;

CREATE INDEX idx_folders_workspace_parent
    ON folders(workspace_id, parent_id, rank, name);

CREATE TABLE notes (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    folder_id TEXT NULL REFERENCES folders(id) ON DELETE SET NULL,
    project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    body_md TEXT NOT NULL DEFAULT '',
    favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
    deleted_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
) STRICT;

CREATE INDEX idx_notes_workspace_active
    ON notes(workspace_id, folder_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_notes_workspace_trashed
    ON notes(workspace_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;

CREATE INDEX idx_notes_workspace_favorites
    ON notes(workspace_id, updated_at DESC)
    WHERE deleted_at IS NULL AND favorite = 1;
