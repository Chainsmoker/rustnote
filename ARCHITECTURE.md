# Architecture

This document describes what exists today and the approved v1 API-first direction. The canonical
rules are in [AGENTS.md](AGENTS.md); architectural decisions are recorded in [docs/adr](docs/adr).

## Approved v1 Target Architecture (ADR 0007)

```text
          Web (Browser)      Desktop (Tauri 2)      Mobile (future)
                \                   |                     /
                 +-----> Shared React SPA (apps/web) <---+
                                    |
                     Shared TypeScript SDK (packages/sdk)
                     + PlatformAdapter (native OS capabilities)
                                    |
                             HTTPS /api/v1 (JSON)
                                    |
                   Cloudflare Worker (crates/worker, workers-rs)
                  [Auth, Authorization, Validation, Rate Limits]
                                    |
                    Portable Rust Core (crates/core)
                     [Domain Entities + Repository Traits]
                          /                       \
            crates/storage-d1 (v1)       crates/storage-sqlite (v2 / Axum)
             Cloudflare D1 + R2           Local SQLite + Offline Sync
```

## Implemented Today

| Component                                    | Responsibility                                                                                                                                                                                                                                       | Depends on                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `crates/core` (`workspace-core`)             | Pure domain entities, validated value types, typed errors, repository traits (`NotesRepository`, `ProjectsRepository`, `FilesRepository`, `AuthRepository`), ZIP export/import and note-search rules                                                 | `serde`, `thiserror`, `uuid`, `time`, `zip`          |
| `crates/storage-d1`                          | D1 implementation of the repository traits (`migrations/d1/`)                                                                                                                                                                                        | `workspace-core`, `worker`                           |
| `crates/worker` (`workspace-worker`)         | `/api/v1` REST API on Cloudflare Workers: auth, sessions, API keys, notes, projects, files (R2), shares, export/import, CORS allowlist                                                                                                               | `workspace-core`, `workspace-storage-d1`, `worker`   |
| `crates/mcp` (`workspace-mcp`)               | Local stdio MCP server; scoped tools that call `/api/v1` with a workspace API key (ADR 0008)                                                                                                                                                         | `workspace-core`, `rmcp`, `reqwest`, `tokio`         |
| `crates/storage-sqlite`                      | SQLite adapter preserved for future Axum self-host and v2 offline mode; not used by the v1 request path                                                                                                                                              | `workspace-core`, `rusqlite` (`bundled`)             |
| `crates/wasm` (`workspace-wasm`)             | `wasm-bindgen` bindings over `workspace-core` (spike)                                                                                                                                                                                                | `workspace-core`, `wasm-bindgen` (pinned `=0.2.130`) |
| `apps/native/src-tauri` (`workspace-native`) | Thin Tauri 2 shell around `apps/web/dist`; one `runtime_info` IPC command, strict CSP, no plugin permissions                                                                                                                                         | `tauri` 2, `workspace-core`                          |
| `packages/sdk`                               | Typed REST client for `/api/v1` with runtime contract validation, shared by web and desktop                                                                                                                                                          | none at runtime                                      |
| `packages/platform`                          | `PlatformAdapter` interface, host detection and browser / Tauri adapters that report runtime information                                                                                                                                             | `@tauri-apps/api` (lazy-loaded)                      |
| `packages/ui`                                | CSS tokens, Tailwind theme mapping, `Button`, `IconButton`, `Badge`, `Kbd`                                                                                                                                                                           | React (peer)                                         |
| `apps/web`                                   | Single React/Vite SPA: auth, Notes, Projects/boards, Files, My tasks, Calendar (real task due dates), Search, Tags, Settings (API keys, MCP, storage, export/import, password, signed-in devices). Web sessions use an HttpOnly cookie + CSRF header | React 19, React Router 8, Tailwind CSS 4, Lucide     |

Everything above runs against local Wrangler emulation (`just dev-cloudflare`); no Cloudflare
resources are provisioned.

## Key Rules

- **API-first, centralized authority for v1 (ADR 0007).** Authentication, authorization, business
  rules and validation run in the Rust Cloudflare Worker (`crates/worker`). Clients talk only to
  `/api/v1` via `packages/sdk` and never access D1 or R2 directly.
- **The domain core is pure (ADR 0003).** `crates/core` never touches HTTP, D1, R2, SQLite, clocks,
  RNG, Tauri or browser APIs. It compiles identically for native targets and
  `wasm32-unknown-unknown`, allowing direct reuse in Cloudflare Workers (`workers-rs`), Axum and
  future offline clients.
- **Repository interfaces preserve future portability.** D1 (`crates/storage-d1`) implements the
  repository traits for v1; SQLite (`crates/storage-sqlite`) and an Axum server adapter can plug
  into the exact same traits without rewriting domain or frontend logic.
- **Tauri stays thin (ADR 0005).** Tauri packages `apps/web/dist` and provides native OS
  capabilities (windowing, diagnostics, secure storage) without duplicating backend API routes.
- **Shared fixtures pin wire formats.** `tests/fixtures/domain/*.json` and
  `tests/fixtures/contract/*.json` are verified across Rust and TypeScript.

## Serialized Conventions

- JSON field names are `snake_case`.
- Timestamps: UTC, millisecond precision (`Date.prototype.toISOString()`, e.g.
  `2026-01-24T09:30:00.000Z`).
- IDs: lowercase hyphenated UUIDs (UUIDv7 for generated IDs); the nil UUID is rejected.
- Revisions start at 1 and increase by one per accepted change; no-op edits do not bump them.
- Errors: `{"kind":"validation","errors":[{"field":"title","error":{"code":"empty"}}]}`.
- Contract version: `workspace_core::CONTRACT_VERSION` (`0.1.0`).
