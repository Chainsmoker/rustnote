# Roadmap

Phases follow [AGENTS.md §12](AGENTS.md) and [ADR 0007](docs/adr/0007-api-first-cloudflare-backend.md).
Entries describe verified state only.

## Phase 0 — Foundation ✅ (2026-12-16)

Delivered:

- Cargo + pnpm workspaces, pinned toolchains, lockfiles, `justfile`, CI workflow, cargo-deny policy,
  ESLint/Prettier, ADRs 0001–0006.
- `crates/core`: `Workspace`, `Project`, `Folder`, `Note` entities, validation (`EntityName`,
  `MarkdownText`, `NoteBody`), revisions, timestamps, typed errors, shared fixtures; native tests
  and `wasm32-unknown-unknown` build.
- `crates/storage-sqlite` + `migrations/sqlite/0001_init.sql` (preserved behind repository traits
  for future Axum self-host and v2 offline mode), `crates/wasm`, `packages/platform` (a Notes local
  persistence slice was validated at the time; ADR 0007 later replaced it with the API-first
  path, and `packages/platform` now only holds the runtime-info adapter boundary).
- `apps/web`: shell, sidebar/drawer, breadcrumbs, command palette, system/light/dark themes,
  Home/Projects/Notes/Calendar/Files/Settings views.
- `apps/native/src-tauri`: Tauri 2 desktop shell, strict CSP, minimal capabilities, `.deb` build.

## Architecture Pivot — API-first Cloud Backend for v1 (2026-12-16)

Recorded in [ADR 0007](docs/adr/0007-api-first-cloudflare-backend.md): prioritize a centralized
Cloudflare Workers (`workers-rs`) + D1 + R2 REST API (`/api/v1`) and shared TypeScript SDK
(`packages/sdk`) for v1 so web, desktop and mobile stay synchronized from day one. Preserve the
pure Rust core, repository traits and `crates/storage-sqlite` for future Axum self-hosting and v2
offline/local-first sync.

## Agent tooling — Workspace API keys + local MCP server (2026-12-17)

Delivered ahead of Phase 4 ([ADR 0008](docs/adr/0008-local-stdio-mcp-server.md)):

- Workspace API keys (`migrations/d1/0006_api_keys.sql`, Worker routes, `packages/sdk`, Settings →
  API keys): hashed tokens, `read` / `read_write` scopes (writes rejected with 403 for `read`),
  revocation and throttled `last_used_at`.
- `crates/mcp` (`workspace-mcp`): `rmcp` 3.15 stdio server with 16 tools covering notes, folders,
  projects/tasks/subtasks and files (see docs/development/mcp.md); read-only mode; HTTPS required
  except loopback; no delete/trash/bulk tools.
- Settings → MCP shows real client configuration for the signed-in workspace (replaces the
  former demo preview).
- `just test-mcp-e2e` (`scripts/mcp-e2e.mjs`) drives the release binary against the real Worker
  on local Wrangler/D1/R2: all 16 tools, `read` key 403, read-only mode and bad key 401. It passes
  locally; the matching `real-e2e` CI job (which also runs the web walkthrough) has not been run on
  GitHub yet.

## Notes search endpoint (2026-12-17)

`GET /api/v1/workspaces/:workspace_id/notes/search?q=&limit=&include_archived=` (any valid session
or API key scope). Rules live in `crates/core` (`NoteSearchQuery`, `NoteSearchResults`); the D1
adapter runs a `LIKE` match with escaped wildcards, title matches first then most recently
updated, trashed notes excluded, archived only on request, and returns at most `limit` (1–50,
default 20) hits plus `has_more`. Each hit carries a bounded body excerpt cut in SQL, never the
full body. `packages/sdk` exposes `searchNotes` and `workspace-mcp`'s `search_notes` now calls
the endpoint instead of scanning the notes snapshot. A shared fixture
(`tests/fixtures/contract/note-search.v1.json`) is checked by Rust and TypeScript.

Verified manually against local Wrangler + D1: ranking, snippets, archived/trash handling, literal
`%` and `_`, bounded excerpt for a ~4 KB body, `has_more`, 400 for invalid `q`/`limit`, 401 without
credentials, 403 for another account's workspace, and the MCP tool end to end. Limits: matching is
ASCII case-insensitive only (SQLite `LIKE`), and it is not an FTS index, so it scans the
workspace's notes; revisit with FTS5 if D1 query cost becomes a problem.

## First Cloudflare deployment (2026-12-17)

- Deployed to `https://notes.alejandr0.dev` (Worker `workspace-notes`, D1 `workspace-notes`, private
  R2 bucket `workspace-notes-files`, custom domain on the owner's zone). One origin: the Worker
  answers `/api/*`, static assets serve the SPA (`run_worker_first: ["/api/*"]`, SPA fallback).
  See [docs/deployment/cloudflare.md](docs/deployment/cloudflare.md); `just deploy-cloudflare`.
- First-account creation on a public URL is protected by the optional `BOOTSTRAP_TOKEN` secret
  (`X-Bootstrap-Token`, constant-time compare); `scripts/bootstrap-remote.mjs` creates the
  superuser. Static security headers (CSP without inline scripts, no framing, no referrer) come
  from `apps/web/public/_headers`; checked locally against the production config with note, file
  image/PDF preview and every main page (no CSP violations or console errors).
- `pnpm install --frozen-lockfile` failed on GitHub (pnpm 12 fails on ignored build scripts):
  `allowBuilds` for `esbuild` and `workerd` is now in `pnpm-workspace.yaml`.
- Not verified on the live site: logged-in flows (no account is created by this repo), real R2
  uploads and the 1 GB quota; they were exercised only against local Wrangler emulation.

## Search, My tasks, deep links, sessions, tags and backlinks (2026-12-17)

- **Boards page removed.** Boards live inside each project; `/boards` now redirects to `/projects`.
  The sidebar's first item is "Home" (it was labeled "Inbox" but is the home page).
- **Deep links:** `/notes/:noteId` (selection follows the URL; Back/Forward work; unknown ids fall
  back to the first note) and `/projects/:id/tasks/:taskId` (opens the task dialog; Back closes it).
- **Search:** `/search?q=` and the command palette (`Ctrl/Cmd+K`, from 2 characters) search notes
  through the API (debounced, titles and bodies, up to 50) and projects, tasks and files from the
  data the app already holds. Every word must match.
- **My tasks** (`/tasks`): all tasks of active projects grouped Overdue / Today / Next 7 days /
  Later / No due date, filters (text, project, priority, show completed), links to the task URL.
- **Signed-in devices:** `GET /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/:id`
  (`AuthRepository::list_active_sessions` / `revoke_account_session`), Settings → Account card, and
  the web login now sends a device label such as "Firefox on Linux" (derived from the user agent).
- **Tags and links:** `/tags` and `/tags/:tag` merge project tags, task tags and `#tags` written in
  notes; `[[Note title]]` (and `[[Title|label]]`) render as links in Preview/Split, unknown titles
  are marked, and the note outline lists Backlinks and the note's tags. All computed in the
  browser from loaded notes; there is no `NoteLink` table or server-side backlink index yet.
- **Narrow screens:** below 1120 px, where the note outline is hidden, Tags and Backlinks appear
  in a section under the editor.
- **CI / tooling:** `wrangler` is now pinned (4.175.0) as a root dev dependency (it was resolved
  by `npx` on each run); the `real-e2e` CI job installs the lockfile, then runs both real-Worker
  scripts.
- **Limits:** the Blocks editor shows `[[links]]` as plain text (rendered links need Preview/Split);
  `#tags` also match things like `#fff`; the palette searches project/task/file names only.

## Change password and full UI review against the real Worker (2026-12-17)

- `POST /api/v1/auth/password` (`current_password`, `new_password`): session only (API keys get
  401), CSRF-checked for cookie sessions, wrong current password → 403 and counted by the
  per-account login throttle, same password → 422 `password_unchanged`. The new hash is stored and
  every other session of the account is revoked in one D1 batch; the current session and API keys
  keep working. SDK `changePassword`, Settings → Account "Change password" card with client-side
  checks (length, confirmation, must differ) and accessible error/status messages.
- The SDK now parses `rate_limited` (429) and `quota_exceeded` (413) errors into readable messages
  (they surfaced as a generic "Request failed" before).
- File sizes format in GB; the file quota is a decimal 1 GB (10⁹ bytes) so Settings reads
  "… of 1 GB" instead of "1073.7 MB".
- `just test-web-real-e2e` (`scripts/web-real-e2e.mjs`, replaces the cookie-only check) walks the
  production web build in real Chromium against the real Worker: cookie sign-in, Notes autosave +
  reload, project task moved to Done + reload, Calendar due date → project,
  Files upload to R2 + reload, Settings storage/quota and ZIP export, MCP section, API key created
  in the UI and used by the real `workspace-mcp` binary (list/search notes, projects, file content,
  create note shown back in the UI), forged write rejected (403), change password, sign out, old
  password refused, new one accepted. It fails on uncaught page errors or unexpected API errors.
- Not covered by that walkthrough: mobile viewport (covered only by the Playwright harness suite),
  ZIP import, archive/trash pages, shares and the Tauri shell.

## Cookie sessions, abuse limits, list endpoints, Boards and Calendar (2026-12-17)

Closes the main gaps found in the Phases 1–3 audit. Decisions:
[ADR 0009](docs/adr/0009-cookie-sessions-and-csrf.md) (cookie sessions + CSRF) and
[ADR 0010](docs/adr/0010-abuse-limits-and-storage-quota.md) (limits and quota).

- **Web sessions:** `POST /auth/login` and `/auth/bootstrap` accept `session_transport: "cookie"`.
  The Worker sets an `HttpOnly` `ws_session` cookie and returns `token: null` plus a `csrf_token`;
  state-changing cookie requests need an allow-listed `Origin` and `X-CSRF-Token`; CORS allows
  credentials for allow-listed origins; `/auth/me` re-issues the CSRF token; logout expires the
  cookie. `apps/web` no longer stores any token (an in-memory CSRF token and a non-secret
  "signed in" hint only). The native shell and tools keep bearer tokens. API keys are never
  accepted from a cookie.
- **Abuse limits:** D1 fixed-window counters (migration `0007_rate_limits.sql`) on login (per
  address and per failing account), bootstrap, share-password unlock and uploads/imports, answering
  `429` + `Retry-After`; a 1 GB per-workspace file quota answering `413` before uploads/imports,
  shown in Settings → Data & storage.
- **Notes API:** `GET /workspaces/:id/notes` (metadata only, filters, `limit` 1–100, `has_more`) and
  `GET /workspaces/:id/folders`; `PATCH /notes/:id` accepts `expected_revision` and applies it
  atomically (`UPDATE … WHERE revision = ?`), answering `409` with `current_revision`. The MCP
  `list_notes`, `list_folders` and `update_note` use them (no more notes snapshot for listings).
- **Boards and Calendar:** (the `/boards` overview added here was removed later, see the newest
  milestone) `/calendar` shows the due dates of real tasks with status filter and
  "Open in project". Sample data is gone from both; only `/projects/board-preview` (labeled) keeps it.
- **Verified** (`just ci`, exit 0): Rust core 78, storage-sqlite 7, MCP 8 unit + 10 protocol,
  Vitest ui 21 / platform 8 / sdk 12 / web 38, Playwright 105 (desktop + mobile, axe), WASM smoke,
  cargo-deny. Real-Worker scripts (local Wrangler/D1/R2, isolated state):
  `just test-mcp-e2e` (16 tools, revision conflict, list endpoints, cookie + CSRF + CORS semantics,
  login throttling) and `just test-web-real-e2e` (real Chromium against the production web build:
  HttpOnly cookie not readable from the page, no token in web storage, CSRF-protected writes,
  reload restores the session, a forged write gets 403, sign-out clears the cookie).
- **Not verified / limits:** the `real-e2e` CI job has not run on GitHub; the 1 GB quota is checked by a unit test, not by uploading
  1 GB; limits are constants (not configurable) and not a substitute for edge rate limiting;
  nothing was deployed. Cookie mode needs the SPA and API on the same site (ADR 0009).

## Audit of Phases 1–3 (2026-12-17)

The code already covers most of Phases 1–3 against local Wrangler emulation (`just dev-cloudflare`).
Status below is from reading the code and running the suites; nothing was deployed or provisioned
in Cloudflare.

### Phase 1 — Centralized API-first MVP: Auth + Notes — mostly done

Done:

- Repository traits in `crates/core`; D1 schema `migrations/d1/0001`–`0006`; `crates/storage-d1`.
- Worker `/api/v1`: health, auth (`bootstrap`, `login`, `logout`, `me`), admin account creation,
  notes and folders (create, rename, move, archive, trash, restore, permanent delete, favorites),
  PBKDF2-SHA256 (100k iterations) password hashing, hashed session tokens (30-day TTL), CORS
  allowlist (`ALLOWED_ORIGINS`).
- `packages/sdk` with runtime contract validation; web + Tauri use the same client. Notes use
  350 ms debounced autosave. The Tauri shell is down to one `runtime_info` command.

Deviations from the original plan:

- Public registration was replaced by a one-time bootstrap plus superuser-created accounts.
- DTOs live in `crates/core` (no separate `crates/api` crate yet).
- The web session token was stored in `sessionStorage` at audit time; since replaced by an
  `HttpOnly` cookie + CSRF (see above and ADR 0009).

Gaps:

- No rate limiting at audit time; since added (see above and ADR 0010).
- No automated test runs the real Worker: Playwright uses an in-process `/api/v1` harness
  (`apps/web/e2e/api-harness.ts`), and Rust Worker tests are unit tests (8 today). Real-API
  behavior was verified manually with Wrangler.

### Phase 2 — Projects, Tasks, Boards and Search — mostly done

Done: projects (status, priority, tags, favorites, archive, trash), board columns with ranks,
tasks (priority, due date, tags, subtasks), milestones, note/file links, project list filter
(`q`, `status`), notes search endpoint, Projects UI wired to the SDK.

Gaps:

- The `/boards` page and Calendar rendered sample data at audit time; Calendar now uses real
  project tasks and `/boards` was removed (boards live in each project).
- Note search is `LIKE`-based, not full-text. The Search page and palette also match projects,
  tasks and files, but those matches are computed in the browser from already-loaded data.

### Phase 3 — Files (R2), Export and Import — mostly done

Done: private R2 binding (local emulation), authorized upload/download with a size cap,
normalized MIME and SHA-256 recorded, folders, favorites, notes attached to files, password-capable
public folder shares, storage stats, ZIP export/import (Markdown + YAML front matter, project JSON,
original files) with preview/apply, collision handling and tests for round trip, path traversal and
zip bombs.

Gaps:

- Rate limits and the storage quota were missing at audit time; since added (see above).
- R2 was never provisioned remotely; remote deployment still needs explicit approval.
- Import/export are exercised in unit tests and the web harness, not against the real Worker in CI.

### Next small slices

1. Confirm the `real-e2e` CI job on a real GitHub run (needs Wrangler, `worker-build` and Chromium
   on the runner) and extend the real-Worker coverage to files, shares and import/export.
2. Store the native shell's bearer token in the OS keyring instead of `sessionStorage`.
3. Full-text search (FTS5) including tasks and files; make rate limits and quota configurable.
4. Task drag-and-drop on the Calendar (change due date) and a week/agenda mobile view polish.

## Phase 4 — Axum Self-Host, Distribution and Agent Tooling

Axum + Docker alternative backend over the same repository traits, CLI and scoped MCP tools talking
to `/api/v1`, Windows/macOS packaging and release hardening.

## Phase 5 (v2) — Optional Local-first & Offline Sync

Layer optional local SQLite/IndexedDB caching, outbox synchronization and recoverable conflict
resolution onto the preserved repository interfaces, `revision` counters and `deleted_at`
tombstones.
