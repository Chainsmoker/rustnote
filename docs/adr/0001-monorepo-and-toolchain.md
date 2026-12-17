# 0001 — Monorepo layout and pinned toolchains

- Status: Accepted
- Date: 2026-12-16

## Context

The product needs one frontend shared by web and desktop, a portable Rust core and target-specific
adapters. Contributors must reproduce builds exactly.

## Decision

- Single repository with a Cargo workspace (resolver 3, edition 2024) and a pnpm workspace.
- Cargo members: `crates/core`, `crates/wasm`, `apps/native/src-tauri`. `default-members` is only
  `crates/core`, so a bare `cargo build`/`cargo test` never requires GTK/WebKit system libraries.
  Target-specific commands are spelled out in the `justfile` instead of one
  `--workspace --all-targets` invocation.
- pnpm packages: `apps/web`, `apps/native` (Tauri CLI only), `packages/ui`, `packages/platform`.
  Internal packages are consumed as TypeScript source (no build step) under the temporary,
  unpublished `@workspace-app/*` scope.
- Pinned versions: Rust `1.99.1` (`rust-toolchain.toml`, with `wasm32-unknown-unknown`), pnpm
  `12.21.0` (`packageManager`), Node 24 (`.nvmrc`). Lockfiles are committed.
- TypeScript is pinned to `~6.0.3` and ESLint to `^9` because `typescript-eslint` 8.x supports
  TypeScript `<6.1` and `eslint-plugin-jsx-a11y` 6.10 supports ESLint `<=9` (verified with
  `pnpm peers check`). Revisit when those plugins support TypeScript 7 / ESLint 10.
- Workspace lints: `unsafe_code = "forbid"`, Clippy `unwrap_used`/`expect_used` warn (allowed in
  tests), CI runs Clippy with `-D warnings`.
- `just` is the task interface; CI runs the same commands.
- Temporary identifiers: Tauri identifier `local.workspace.prealpha`, product name `Workspace`.

## Consequences

- One `pnpm install` and one `cargo` workspace for everything; the native crate is built only when
  asked for.
- Dropping a crate from `default-members` means contributors must use the `just` recipes (or `-p`)
  to check the Tauri shell.
