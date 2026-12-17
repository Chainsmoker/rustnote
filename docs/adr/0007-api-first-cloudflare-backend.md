# 0007 — API-first Cloud Backend on Cloudflare Workers (v1)

- Status: Accepted (supersedes ADR 0004 for v1 initial release; ADR 0004 local persistence is preserved for v2 offline mode and Axum self-hosting)
- Date: 2026-12-16

## Context

Phase 0 and the initial Notes prototype validated local SQLite (`crates/storage-sqlite`) and
IndexedDB + WASM persistence. However, the primary v1 workflow assumes internet connectivity and
requires immediate multi-device synchronization (web, desktop and later mobile) with centralized
accounts and sessions—without paying the upfront complexity of offline outbox queues, multi-device
reconciliation and conflict resolution before the core product modules exist.

## Decision

### 1. Centralized API-first Backend for v1

- **Backend runtime:** Cloudflare Workers written in Rust using `workers-rs` (`crates/worker`),
  exposing a versioned JSON REST API under `/api/v1`.
- **Authoritative database:** Cloudflare D1 (`migrations/d1/`, `crates/storage-d1`). Clients never
  access D1 directly.
- **Object storage:** Cloudflare R2 private bucket (`crates/worker` authorized upload/download
  endpoints) when file attachments are implemented. No paid cloud resources or remote deployments
  are provisioned without explicit owner approval; all development and integration tests run
  against local Wrangler emulation first.
- **Centralized authority:** authentication, session verification, workspace authorization,
  validation and business rules live in the Rust backend (`crates/core` + `crates/worker`).
- **No premature infra:** do not introduce Cloudflare Queues, Durable Objects, Upstash/Redis,
  CRDTs or WebSockets in v1.

### 2. Shared TypeScript SDK and Thin Clients

- **Shared SDK (`packages/sdk`):** all web (`apps/web`), desktop (Tauri 2) and future mobile
  clients consume the exact same `/api/v1` REST API through one typed TypeScript SDK.
- **Thin Tauri shell (`apps/native/src-tauri`):** provides native OS capabilities (window
  lifecycle, host diagnostics, OS secure storage, native file dialogs) without duplicating backend
  API endpoints or business rules.

### 3. Preserved Hexagonal Boundaries for v2 Local-first & Axum Self-Hosting

- `crates/core` stays 100% independent of Cloudflare, `workers-rs`, D1, R2, Axum, SQLite, Tauri
  and browsers, compiling for both native and `wasm32-unknown-unknown`.
- Repository traits decouple use cases from D1 so:
  1. An **Axum + Docker** self-hosted server can implement the exact same traits over SQLite or
     Postgres + S3/filesystem.
  2. A **v2 local-first / offline sync** mode can reuse `crates/storage-sqlite`, entity `revision`
     counters and `deleted_at` tombstones without rewriting domain rules or the UI.

## Consequences

- Faster, simpler v1 delivery: every new module (Notes, Projects, Tasks, Boards, Files) ships
  synchronized across web and desktop from day one.
- Offline editing, local outbox queues and conflict resolution are deferred cleanly to v2.
- `crates/storage-sqlite` and `crates/wasm` remain clean, tested assets in the monorepo rather than
  mandatory v1 runtime dependencies for every feature.
