# Contributing

The project is pre-alpha; contribution terms (license, CLA/DCO) are not finalized.

## Workflow

1. `just setup`, then `just check` and `just test` before and after changes.
2. Keep changes small and vertical. Significant decisions get an ADR in `docs/adr/`.
3. Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:` …).
4. Read [AGENTS.md](AGENTS.md) for the architecture, security and UI rules.

## Conventions

- Rust: domain logic in `crates/core` only; no I/O, clocks or RNG there. Typed errors with
  `thiserror`; no `unwrap`/`expect` on external input; `#![forbid(unsafe_code)]`.
- TypeScript: strict mode; validate data crossing IPC/WASM/storage boundaries; no business rules in
  components.
- UI: semantic tokens only (no hex colors in features); every interactive element keyboard
  reachable and labelled; check both themes and a narrow viewport. `just test-e2e` runs axe.
- Fixtures: deterministic, illustrative data only; never real personal data.
- Never commit secrets or `.env` files.
