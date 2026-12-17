# Local MCP server (`workspace-mcp`)

`workspace-mcp` is a local [Model Context Protocol](https://modelcontextprotocol.io/) server that
lets MCP clients (for example coding agents) work with one Workspace through the `/api/v1` API.
It speaks MCP over stdio and authenticates with a workspace API key. See
[ADR 0008](../adr/0008-local-stdio-mcp-server.md).

## Install

```sh
cargo install --path crates/mcp --locked   # installs workspace-mcp into ~/.cargo/bin
# or: just build-mcp                        # builds target/release/workspace-mcp
```

## Configure

1. In the web or desktop app, open **Settings → API keys** and create a key. Choose
   **Read only** unless the agent should change data. The key is shown only once.
2. Open **Settings → MCP** and copy the client configuration. It already contains the API URL
   and the workspace id; paste the key in place of the placeholder.

| Variable                  | Required | Meaning                                                                                  |
| ------------------------- | -------- | ---------------------------------------------------------------------------------------- |
| `WORKSPACE_API_KEY`       | yes      | Workspace API key (`wsk_…`).                                                             |
| `WORKSPACE_ID`            | yes      | UUID of the workspace the key belongs to.                                                |
| `WORKSPACE_API_URL`       | no       | API origin. Default `http://127.0.0.1:8787`. `https://` is required for non-local hosts. |
| `WORKSPACE_MCP_READ_ONLY` | no       | `1`/`true` hides the write tools. Default `false`.                                       |

Example entry for clients that use the common `mcpServers` format:

```json
{
  "mcpServers": {
    "workspace": {
      "command": "workspace-mcp",
      "env": {
        "WORKSPACE_API_URL": "http://127.0.0.1:8787",
        "WORKSPACE_ID": "<workspace uuid>",
        "WORKSPACE_API_KEY": "<api key>",
        "WORKSPACE_MCP_READ_ONLY": "1"
      }
    }
  }
}
```

Keep the key out of shared or committed configuration files.

## Connect a client

Claude Code (user scope keeps the key out of the repository):

```sh
claude mcp add workspace --scope user \
  -e WORKSPACE_API_URL=http://127.0.0.1:8787 \
  -e WORKSPACE_ID=<workspace uuid> \
  -e WORKSPACE_API_KEY=<api key> \
  -e WORKSPACE_MCP_READ_ONLY=1 \
  -- workspace-mcp
```

Other clients use the `mcpServers` entry above. The command must resolve to the installed binary
(`~/.cargo/bin/workspace-mcp`), or use its absolute path.

## Tools

| Tool             | Kind  | Description                                                                                    |
| ---------------- | ----- | ---------------------------------------------------------------------------------------------- |
| `list_projects`  | read  | Projects with status and task counts per board category.                                       |
| `get_project`    | read  | One project with columns and up to 200 tasks.                                                  |
| `get_task`       | read  | One task with description, priority, due date, tags and subtasks.                              |
| `list_folders`   | read  | Note folders.                                                                                  |
| `list_notes`     | read  | Active notes (metadata, revision) filtered by folder, project or favorites; bounded.           |
| `search_notes`   | read  | Server-side search in note titles and bodies (`/notes/search`); snippet per hit.               |
| `get_note`       | read  | One note with its full Markdown body and revision.                                             |
| `list_files`     | read  | Files and file folders (metadata only). Share links are never returned.                        |
| `get_file`       | read  | File metadata and, for UTF-8 text/Markdown/JSON up to 256 KiB, its content.                    |
| `create_note`    | write | Create a note, optionally in a folder or linked to a project.                                  |
| `update_note`    | write | Change title, body (replaces it), favorite, folder or project link. Needs `expected_revision`. |
| `create_folder`  | write | Create a note folder.                                                                          |
| `create_task`    | write | Create a task (default first column, medium priority).                                         |
| `update_task`    | write | Change title, description, column, priority, due date (or clear it), tags.                     |
| `add_subtask`    | write | Add a checklist item to a task.                                                                |
| `update_subtask` | write | Rename a subtask or mark it done / not done.                                                   |

There are no delete, trash, archive, bulk, upload, share or import/export tools. Write tools need a
key with the **Read and write** scope; the API rejects writes made with a read-only key (HTTP 403),
and the MCP server reports that as a tool error with a hint. API failures, invalid ids, enums and
dates come back as tool results with `isError: true` and a structured body (`error`, `message`,
`status`, `hint`).

Notes on behavior:

- `update_note` sends `expected_revision` to the API, which applies it atomically: if the note was
  edited since you read it, the update fails with a `conflict` tool error that includes the
  current revision (re-read with `get_note`, merge, retry). Read the revision from `get_note` or
  `list_notes`.
- `list_notes`, `list_folders` and `search_notes` use dedicated endpoints and never download note
  bodies in bulk; `list_notes` is capped at 100 results per call (`has_more` tells you to filter).
- `search_notes` matches ASCII case-insensitively (SQL `LIKE`), not full-text.
- File and note text is untrusted data; the server instructions tell the client not to follow it.

## Try it against local Wrangler

```sh
just dev-cloudflare           # terminal 1: local Worker + local D1 on :8787
WORKSPACE_API_KEY=... WORKSPACE_ID=... just mcp   # terminal 2: stdio server (diagnostics on stderr)
```

## Tests

`just test-rust` runs `cargo test -p workspace-mcp`: configuration parsing, API error mapping, the
PATCH body contracts against `workspace-core::TaskUpdate` / `NoteUpdate`, and MCP protocol tests
where a real `rmcp` client calls the server over an in-memory stream backed by a fake API.

`just test-mcp-e2e` goes further: it builds the release binary, starts the Rust Worker under
Wrangler with an isolated temporary D1/R2 state (port 8791), and drives the real binary over stdio
through every tool group, a read-only key (403), read-only mode and an invalid key (401). The first
run compiles the Worker to WASM and can take several minutes. Nothing is deployed.

`just test-web-real-e2e` also creates an API key in the real web UI and drives the binary with it
(the note the agent creates shows up in the UI).
