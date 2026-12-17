# 0004 — Phase 1 local persistence

- Status: Superseded for v1 by ADR 0007 (preserved for v2 local-first mode and Axum SQLite adapter)
- Date: 2026-12-16

## Context

Phase 1 must persist workspaces, projects and notes on both Linux desktop and the browser, offline,
with migrations, transactions and later full-text search.

## Decision

### Native (Tauri, later CLI)

- **`rusqlite` with the `bundled` feature** in a new `crates/storage-sqlite` crate.
  - Verified in a Phase 0 spike (rusqlite 0.44 / libsqlite3-sys 0.41, SQLite 3.55 bundled): FTS5
    virtual tables, transactions and `PRAGMA user_version` work out of the box on Linux x86_64.
  - Bundling avoids depending on the system SQLite version and is the documented path for
    Android/iOS cross-compilation (not yet verified here).
  - Chosen over SQLx: synchronous API fits a single-writer local DB on a dedicated thread, no
    async runtime or compile-time database needed, fewer dependencies.
- Migrations: ordered SQL files in `migrations/sqlite/`, applied in one transaction per migration,
  tracked with `PRAGMA user_version`. Foreign keys on, WAL mode, `busy_timeout` set.
- DB access runs off the UI thread (Tauri async command → blocking task); commands are coarse
  (no per-keystroke IPC).
- Database file in the OS app-data directory resolved by Tauri; path never exposed to the UI.

### Browser

- **IndexedDB through a small hand-written TypeScript adapter** (or the `idb` wrapper if the code
  grows), implementing the same `PlatformAdapter` methods as native.
- Domain validation and state transitions run in Rust via `crates/wasm`; IndexedDB I/O stays in
  TypeScript. Generated bindings use `wasm-bindgen --target web`, loaded lazily.
- Request `navigator.storage.persist()` and surface quota/eviction status in the UI.
- SQLite-in-WASM (OPFS) is not adopted: larger payload and limited browser support for sync OPFS
  handles; revisit only with measurements.

### Shared

- A storage contract test suite (CRUD, reopen, migration, transaction rollback) runs against each
  adapter.
- No mock store ships in production; the in-memory adapter exists only in tests.

## Consequences

- Two persistence implementations sharing one interface and fixtures.
- Search: SQLite FTS5 natively; the browser needs its own index (decided in Phase 2).
