-- Scoped workspace API keys for external clients, CLI, and MCP access.

CREATE TABLE api_keys (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 120),
    key_prefix TEXT NOT NULL CHECK (length(key_prefix) > 0 AND length(key_prefix) <= 32),
    token_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL CHECK (scope IN ('read', 'read_write')),
    last_used_at TEXT,
    expires_at TEXT,
    revoked_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_api_keys_workspace
    ON api_keys (workspace_id, created_at DESC, id ASC);

CREATE INDEX idx_api_keys_account
    ON api_keys (account_id, created_at DESC);
