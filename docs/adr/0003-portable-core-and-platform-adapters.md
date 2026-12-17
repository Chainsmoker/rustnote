# 0003 — Pure domain core and platform adapters

- Status: Accepted
- Date: 2026-12-16

## Context

The same rules must run natively (Tauri, later CLI/server), in the browser (WASM) and in a
Cloudflare Worker. Clocks, randomness, storage and IPC differ per target.

## Decision

1. `workspace-core` has no I/O, no clock and no RNG. Callers supply IDs (`WorkspaceId`,
   `ProjectId`) and `Timestamp`s. `uuid` is used without the `v4` feature and `time` without
   `local-offset`/`wasm-bindgen`, so the crate compiles unchanged for `wasm32-unknown-unknown`
   with no `getrandom` backend configuration.
2. Value types validate on construction _and_ deserialization (`serde(try_from)`), so a
   deserialized entity is always valid.
3. Timestamps have millisecond precision and serialize exactly like JavaScript
   `toISOString()` — discovered during Phase 0 when `time`'s RFC 3339 output (`.25Z`) differed
   from JavaScript (`.250Z`).
4. The UI talks to hosts only through `PlatformAdapter` (`packages/platform`). One adapter is
   chosen at startup: native when `globalThis.isTauri === true`, browser otherwise. No hidden
   fallback. Tauri code is imported lazily so the web bundle does not ship it.
5. IPC/WASM payloads use versioned `snake_case` JSON DTOs, validated on the receiving side and
   pinned by fixtures in `tests/fixtures/`. Contract version: `CONTRACT_VERSION`.
6. The WASM boundary passes JSON strings in Phase 0 (no `serde-wasm-bindgen`); revisit if profiling
   shows serialization cost matters.

## Consequences

- Adapters are responsible for ID generation (`crypto.randomUUID()` in the browser, `uuid` v4/v7 in
  native adapters) and for reading the clock.
- Business rules are written once in Rust; the browser will call them through `crates/wasm`.
- Tests use deterministic IDs/times with no mocking of globals.
