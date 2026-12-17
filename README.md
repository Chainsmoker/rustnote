# Workspace (working name)

> **Status: pre-alpha.** The API-first stack (Rust Cloudflare Worker + D1 + R2) runs against local
> Wrangler emulation only; nothing is deployed. Do not use it for real data.

Workspace is an open-source, API-first workspace for notes, projects and tasks, combining portable
Markdown, Kanban-style task management and a simple file explorer. It runs as a web app and as a
Linux desktop app (Tauri 2) from a single React frontend that talks to one versioned REST API
(`/api/v1`, Rust on Cloudflare Workers with D1 and R2). Local-first/offline sync is planned for v2.

The final name, identifier and license are not decided yet (see [Licensing](#licensing)).

## What works today

Deployment to Cloudflare: [docs/deployment/cloudflare.md](docs/deployment/cloudflare.md).

Verified against the local Wrangler emulation (see [ROADMAP.md](ROADMAP.md) for gaps):

- **Accounts and sessions:** one-time bootstrap of the first superuser, login/logout, superuser-only
  account creation (public registration is closed), password change that re-checks the current
  password and signs out other sessions, and a list of signed-in devices that can be signed out
  one by one. The web app keeps its session in an `HttpOnly`
  cookie with CSRF protection (scripts never see the token); native clients and tools use bearer
  tokens ([ADR 0009](docs/adr/0009-cookie-sessions-and-csrf.md)).
- **Notes:** folders, Markdown editor with debounced autosave, favorites, archive, trash and
  restore, a search endpoint (`GET /api/v1/workspaces/:id/notes/search`), a metadata-only list endpoint
  and revision preconditions (`expected_revision`) for conflict-safe updates.
- **Projects, tasks and Calendar:** Kanban boards (inside each project) with configurable columns,
  tasks (priority, due date, tags, subtasks), milestones, archive/trash, and links to notes and
  files. **My tasks** lists every task across projects grouped by due date, and the Calendar shows
  the due dates of real tasks. Tasks and notes have their own URLs (`/projects/:id/tasks/:taskId`,
  `/notes/:id`).
- **Search, tags and links:** `Ctrl/Cmd+K` and the Search page find notes (title and body, through
  the API), projects, tasks and files. `[[Note title]]` links render in the preview and show up as
  backlinks; `#tags` in notes and the tags of projects and tasks are indexed on the Tags page.
- **Files:** private R2-backed uploads and downloads, folders, favorites, notes attached to files,
  and password-protectable public folder share links.
- **Export / import:** ZIP with Markdown notes, structured project JSON and original files, with
  preview and collision handling; path-traversal and zip-bomb checks.
- **Workspace API keys** (`read` / `read_write`, shown once, revocable) and a local stdio MCP server
  (`crates/mcp`, `workspace-mcp`). See [docs/development/mcp.md](docs/development/mcp.md).
- **UI shell:** collapsible sidebar, command palette (`Ctrl/Cmd+K`), system/light/dark themes with
  semantic tokens and automated WCAG 2.2 AA checks, responsive layouts.
- **Rust core** (`crates/core`) builds for native and `wasm32-unknown-unknown`; the Tauri 2 desktop
  shell wraps the same web build with one IPC command, a strict CSP and no plugin permissions.

- **Abuse limits:** D1-backed rate limits on login, bootstrap, share unlock and uploads, and a 1 GB
  per-workspace file quota ([ADR 0010](docs/adr/0010-abuse-limits-and-storage-quota.md)).

Not implemented yet: full-text indexing (search uses SQL `LIKE`), OS keyring storage for the native
shell's token, edge-level rate limiting, and offline/local-first sync. The board layout preview at
`/projects/board-preview` is the only page that still shows labeled sample data. Nothing has been
deployed to Cloudflare.

## Requirements

| Tool               | Version    | Notes                                                                                                                                                                                                                                                      |
| ------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust (rustup)      | 1.99.1     | Pinned in `rust-toolchain.toml` with `wasm32-unknown-unknown`                                                                                                                                                                                              |
| Node.js            | 24+        | `.nvmrc`                                                                                                                                                                                                                                                   |
| pnpm               | 12.21.0    | Pinned in `package.json#packageManager`                                                                                                                                                                                                                    |
| just               | any recent | Task runner (`cargo install just` or distro package)                                                                                                                                                                                                       |
| wasm-bindgen-cli   | 0.2.130    | Optional, for `just wasm-smoke`; must match the crate                                                                                                                                                                                                      |
| cargo-deny         | 0.22+      | Optional, for `just deny`                                                                                                                                                                                                                                  |
| Linux desktop libs | —          | Tauri prerequisites: `libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev build-essential` (Debian/Ubuntu names). See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). |

## Getting started

```sh
just setup              # rustup toolchain + pnpm install --frozen-lockfile
just dev-cloudflare     # local Worker API + D1/R2 emulation at http://localhost:8787
just dev                # web app at http://localhost:5173 (in a second terminal)
just dev-native         # desktop window against the same Vite dev server
```

On an empty local database the login page offers the one-time first-account setup.

## Common tasks

| Command                  | What it does                                                                 |
| ------------------------ | ---------------------------------------------------------------------------- |
| `just check`             | Formatting, Clippy (native + wasm32), ESLint, TypeScript                     |
| `just test`              | Rust unit/contract tests and Vitest suites                                   |
| `just test-e2e`          | Builds the web app and runs Playwright (desktop + mobile, axe accessibility) |
| `just wasm-smoke`        | Builds the WASM spike, generates bindings, runs the Node smoke test          |
| `just build-web`         | Production web build in `apps/web/dist`                                      |
| `just mcp`               | Local stdio MCP server (needs an API key; see the MCP guide)                 |
| `just test-mcp-e2e`      | Release `workspace-mcp` against the real Worker on local Wrangler            |
| `just test-web-real-e2e` | Real Chromium + production web build + real Worker: every page, MCP          |
| `just build-desktop`     | Release desktop binary and `.deb` package                                    |
| `just deny`              | Rust advisories, licenses, bans and sources                                  |
| `just ci`                | Everything above, in CI order                                                |

## Repository layout

```text
apps/web/              The only React/Vite application (browser and desktop UI)
apps/native/src-tauri/ Thin Tauri 2 desktop shell
crates/core/           Portable Rust domain core and repository traits (no platform dependencies)
crates/storage-d1/     Cloudflare D1 adapter (Worker only)
crates/worker/         `/api/v1` REST API on Cloudflare Workers (workers-rs)
crates/mcp/            Local stdio MCP server over `/api/v1`
crates/storage-sqlite/ SQLite adapter, preserved for Axum self-hosting and v2 offline mode
crates/wasm/           Browser bindings for the core (spike)
migrations/d1/         D1 schema migrations
deploy/cloudflare/     Wrangler configuration for local development
packages/sdk/          Typed TypeScript client for `/api/v1`
packages/ui/           Design tokens and accessible UI primitives
packages/platform/     Typed platform-adapter boundary (browser / Tauri)
tests/fixtures/        Shared JSON fixtures for cross-language contract tests
docs/                  ADRs (`adr/`), design notes and development guides
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for boundaries and data flow.

## Licensing

No license has been granted yet. Apache-2.0 is proposed and pending the owner's approval; until then
the source is not licensed for redistribution. Third-party dependencies are checked with
`cargo-deny` (Rust) and reviewed manually (JavaScript).
