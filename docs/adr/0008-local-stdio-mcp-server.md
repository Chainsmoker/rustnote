# 0008 — Local stdio MCP server over `/api/v1`

- Status: Accepted
- Date: 2026-12-17

## Context

AGENTS.md asks for optional, scoped agent tooling (MCP) that talks to the versioned API, runs over
local stdio by default and never gets arbitrary SQL, shell or path access. Workspace-scoped API
keys (`migrations/d1/0006_api_keys.sql`) already authenticate non-browser clients, and the Worker
rejects mutating methods for `read` scoped keys.

## Decision

- Add `crates/mcp` (`workspace-mcp` binary), a native Rust MCP server using the official Rust SDK
  `rmcp` 3.x over **stdio only**. Remote Streamable HTTP MCP is out of scope until it has its own
  authentication design.
- The server is a thin API client: every tool calls `/api/v1` with a bearer API key through
  `reqwest`. It holds no data and never touches D1, R2 or SQLite. Authorization, scope and domain
  validation stay in the Worker; the MCP layer only pre-validates ids, enums and dates for clearer
  errors.
- Tools (16): `list_projects`, `get_project`, `get_task`, `list_folders`, `list_notes`,
  `search_notes`, `get_note`, `list_files`, `get_file` (read) and `create_note`, `update_note`,
  `create_folder`, `create_task`, `update_task`, `add_subtask`, `update_subtask` (write). No
  delete, trash, archive, bulk, upload, share, import/export or raw-request tools. `update_note`
  replaces the body, so it requires the `expected_revision` read with `get_note` or `list_notes`;
  the API enforces it atomically (HTTP 409 with `current_revision` when the note moved on).
  `WORKSPACE_MCP_READ_ONLY=1` removes write tools from the tool list
  and from dispatch; a `read` key is still rejected by the API if write tools are enabled.
- Reuse `workspace-core` DTOs to deserialize API responses instead of duplicating types.
- Security defaults: API key only from the environment, redacted from `Debug`; HTTPS required
  except for loopback hosts; redirects disabled so the key is never forwarded; response bodies
  bounded (8 MiB) and requests time out (30 s). Server instructions tell clients that note and
  task text is untrusted data.
- `rmcp` is used without its default `chrono` feature (RUSTSEC-2026-0543 is noted in its README).
- The rustls TLS stack adds ISC and CDLA-Permissive-2.0 licensed crates; both are permissive and
  were added to the `deny.toml` allowlist.

## Consequences

- `search_notes`, `list_notes` and `list_folders` use the server-side `/notes/search`, `/notes`
  (metadata only, bounded, `has_more`) and `/folders` endpoints, so no tool downloads every note body.
- The revision precondition is part of `PATCH /notes/:id` (`expected_revision`): the SQL `UPDATE`
  matches the revision it read, so concurrent writers cannot overwrite each other.
- `WORKSPACE_ID` must be configured because keys are workspace-scoped and there is no key
  introspection endpoint yet.
- The binary is built from source (`cargo install --path crates/mcp --locked`); no package is
  published.
