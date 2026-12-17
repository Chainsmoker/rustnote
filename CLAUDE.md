# CLAUDE.md — Claude Code project instructions

@AGENTS.md

The root `AGENTS.md` is the canonical product, architecture, UI/UX, security, testing and implementation specification. Read it in full before starting. The import keeps these two instruction files in sync; if your Claude Code configuration also loads `AGENTS.md` directly, treat the content as a single instruction set. If import expansion is unavailable, read the file explicitly. Do not duplicate the full specification here.

## Context in one paragraph

This is a new, independent, open-source-ready, API-first workspace (temporary name: Workspace), inspired by Linear, Obsidian and Jira, with Markdown, tasks/Kanban, projects, files and later optional AI-agent tooling. Use a single React/TypeScript/Vite frontend (`apps/web`), a shared TypeScript REST SDK (`packages/sdk`), a centralized Rust backend on Cloudflare Workers (`workers-rs`) with Cloudflare D1 (authoritative DB) and Cloudflare R2 (object storage), a pure Rust domain core (`crates/core`) with repository interfaces preserved for future Axum self-hosting and v2 local-first/SQLite offline sync, and a thin Tauri 2 native shell (`apps/native/src-tauri`) for OS capabilities. Target web and Linux first. Dark/light/system themes, purple accent, minimal professional UI; see `docs/design/workspace-concept.png` if present. No existing code is assumed. No paid service or remote deployment without explicit approval. Do not use Inkstone as a code dependency or substitute an experimental language for Rust.

## Claude Code working protocol

1. Read the root and any applicable nested agent instructions, inspect the repository and `git status`, then determine the current phase. Do not assume a clean repository means initialized or that proposed commands exist.
2. For multi-file changes, make a short implementation plan with measurable acceptance criteria. Use plan mode for a consequential architecture or sync/security change if available. For normal local work, proceed without unnecessary confirmation. Avoid spending the entire session planning instead of implementing.
3. Prefer upstream official documentation, installed package source and actual compiler errors to guesses. Use available project tools or MCP only where authorized; do not install untrusted skills, execute downloaded scripts blindly or expose secrets to external tools.
4. Work in small, testable vertical slices. Use subagents for bounded read-only investigation or independent review when useful; give them explicit scope. Do not let parallel agents edit overlapping files or decide incompatible architectures. Main agent integrates and verifies all results.
5. Implement real behavior, not mock success. Avoid speculative crates, duplicate frontends, massive dependency additions and placeholder features. Use existing project abstractions once present. Preserve unrelated user changes.
6. Run the smallest relevant checks while iterating, then appropriate broader checks. Capture actual errors. If a platform SDK or service is unavailable, report that limitation and what was verified, rather than claiming a full pass or disabling tests.
7. Maintain a short, factual progress entry in `ROADMAP.md` or the relevant issue/ADR when completing a milestone. Keep transient reasoning, secrets, local machine paths and personal data out of committed docs. Do not auto-commit, push, publish, provision Cloudflare resources or deploy without an explicit request.
8. Finish with concise delivery notes: implementation, key files, test/build results, limitations and the next concrete slice. Respond to the owner in Spanish unless asked otherwise; source identifiers, UI default strings and public project docs are English.

## First session in an empty repository

Execute **Phase 0 only** unless the owner explicitly requests a larger scope. Do not attempt to build the entire product in one generation.

- Verify Git, Rust/Cargo, Node/pnpm, optional `just`, Linux Tauri prerequisites and WASM tooling. Report missing tools; use official installation guidance and ask before privileged/system changes.
- Initialize the root Cargo and pnpm workspaces, pinned stable toolchains, lockfiles, `.gitignore`, `.editorconfig`, README, ADRs, initial CI and runnable root task recipes. Keep only packages needed for Phase 0. Leave final branding/application identifier/license owner unconfirmed; use clearly temporary local identifiers. Do not create an external repository.
- Scaffold `apps/web` as the sole React/Vite SPA. Implement semantic design tokens and working system/dark/light theme selection, accessible responsive layout, sidebar, top bar and a minimal useful project/workspace view. Use the design reference; no landing-page hero or decorative fake analytics. Clearly label illustrative fixtures if used and do not ship them as real user data.
- Implement a small pure Rust domain slice with serialization, validation and tests. Verify native compilation and a WASM compilation spike; do not pull native libraries into portable crates.
- Scaffold `apps/native/src-tauri` as a thin wrapper that points at the shared Vite frontend, with narrow capabilities. Verify native build/dev on Linux if the environment supports it. Do not claim mobile/Windows/macOS tested from a Linux browser build.
- Establish the typed platform-adapter boundary and document the Phase 1 persistence decision. Do not implement placeholder Cloudflare sync, provision resources or install an entire future ecosystem.
- Run and report actual setup/check/test/build commands; ensure a second developer can reproduce them. Stop at a clean, usable foundation with specific Phase 1 tasks in the roadmap.

## Review checklist before declaring completion

- [ ] Scope matches the current phase and no unrelated refactor was added.
- [ ] Single shared frontend, portable Rust boundary and target-specific adapters respected.
- [ ] Real behavior, no fake success, with meaningful tests and reproducible commands.
- [ ] UI is accessible, responsive and coherent in both themes; unimplemented controls are hidden or explicit.
- [ ] Data ownership, portable exports, authorization boundaries and repository abstractions for v2 local-first/Axum preserved where relevant.
- [ ] No credentials, unrestricted Tauri permissions, unsafe HTML or unauthorized remote actions.
- [ ] Docs and roadmap reflect actual implementation, not aspirations presented as complete.
- [ ] Actual checks and platform limitations reported.

Claude Code reference: https://code.claude.com/docs/en/memory . Use `/context` (or the currently supported context inspection command) to verify project instructions loaded if necessary.
