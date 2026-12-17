-- 0001_init.sql — Authoritative Cloudflare D1 schema for accounts, sessions,
-- workspaces, projects, folders and notes (v1 API-first backend).

CREATE TABLE accounts (
    id TEXT PRIMARY KEY NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    device_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT NULL
);

CREATE INDEX idx_sessions_account
    ON sessions(account_id, revoked_at, expires_at);

CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    owner_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
);

CREATE INDEX idx_workspaces_owner
    ON workspaces(owner_account_id, created_at ASC);

CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description_md TEXT NOT NULL DEFAULT '',
    archived_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
);

CREATE INDEX idx_projects_workspace
    ON projects(workspace_id, archived_at, updated_at DESC);

CREATE TABLE folders (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    parent_id TEXT NULL REFERENCES folders(id) ON DELETE CASCADE,
    project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    rank INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE INDEX idx_folders_workspace_active
    ON folders(workspace_id, parent_id, rank, name)
    WHERE deleted_at IS NULL;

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
);

CREATE INDEX idx_notes_workspace_active
    ON notes(workspace_id, folder_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_notes_workspace_trashed
    ON notes(workspace_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;

CREATE INDEX idx_notes_workspace_favorites
    ON notes(workspace_id, updated_at DESC)
    WHERE deleted_at IS NULL AND favorite = 1;
