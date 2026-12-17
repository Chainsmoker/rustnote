# Workspace task runner. Run `just` to list recipes.
# Requires: rustup, Node 24+, pnpm (via corepack or standalone), just.
# Optional: wasm-bindgen-cli 0.2.130 (wasm-smoke), cargo-deny (deny).

set shell := ["bash", "-euo", "pipefail", "-c"]

wasm_bindgen_version := "0.2.130"
wasm_out := "target/wasm-bindgen"

# List available recipes
default:
    @just --list

# Install the pinned Rust toolchain/targets and JS dependencies
setup:
    rustup toolchain install
    pnpm install --frozen-lockfile

# Run the web app (Vite dev server on http://localhost:5173)
dev:
    pnpm --filter @workspace-app/web dev

# Run the desktop shell against the Vite dev server
dev-native:
    pnpm --filter @workspace-app/native tauri dev

# Formatting, lint and type checks (no tests)
check: fmt-check lint typecheck

# Verify formatting of Rust and web sources
fmt-check:
    cargo fmt --all -- --check
    pnpm format:check

# Apply formatting
fmt:
    cargo fmt --all
    pnpm format

# Clippy for each target family, then ESLint
lint: lint-rust
    pnpm lint

# Clippy: portable crates (native + wasm32), Cloudflare Worker/D1 (wasm32), SQLite, MCP server, and Tauri shell
lint-rust:
    cargo clippy -p workspace-core -p workspace-wasm --all-targets -- -D warnings
    cargo clippy -p workspace-core -p workspace-wasm -p workspace-storage-d1 -p workspace-worker --target wasm32-unknown-unknown -- -D warnings
    cargo clippy -p workspace-storage-sqlite --all-targets -- -D warnings
    cargo clippy -p workspace-mcp --all-targets -- -D warnings
    cargo clippy -p workspace-native --all-targets -- -D warnings

# TypeScript type checks for all packages
typecheck:
    pnpm typecheck

# Unit and contract tests (Rust + TypeScript)
test: test-rust test-web

# Rust tests: portable crates, Worker pure unit tests, SQLite adapter, MCP server, and the native shell
test-rust:
    cargo test -p workspace-core -p workspace-wasm -p workspace-worker
    cargo test -p workspace-storage-sqlite
    cargo test -p workspace-mcp
    cargo test -p workspace-native

# Only the portable crates (no GTK/WebKit system libraries needed)
test-portable:
    cargo test -p workspace-core -p workspace-wasm

# Vitest suites in every package
test-web:
    pnpm test

# Browser end-to-end tests (builds the web app first)
test-e2e: build-web
    pnpm --filter @workspace-app/web exec playwright test

# Build the WASM spike for the browser target
build-wasm:
    cargo build -p workspace-wasm --target wasm32-unknown-unknown --profile wasm-release

# Generate JS bindings with wasm-bindgen and run the Node smoke test
wasm-smoke: build-wasm
    @command -v wasm-bindgen >/dev/null || { echo "wasm-bindgen-cli {{wasm_bindgen_version}} is required: cargo install wasm-bindgen-cli --version {{wasm_bindgen_version}} --locked"; exit 1; }
    @[[ "$(wasm-bindgen --version)" == "wasm-bindgen {{wasm_bindgen_version}}" ]] || { echo "wasm-bindgen-cli must be {{wasm_bindgen_version}} (found: $(wasm-bindgen --version))"; exit 1; }
    wasm-bindgen --target nodejs --out-dir {{wasm_out}} target/wasm32-unknown-unknown/wasm-release/workspace_wasm.wasm
    # The nodejs glue is CommonJS; the repository root is "type": "module".
    echo '{"type":"commonjs"}' > {{wasm_out}}/package.json
    node scripts/wasm-smoke.mjs {{wasm_out}}

# Run the centralized Rust Cloudflare Worker API locally with Wrangler + local D1
dev-cloudflare:
    npx wrangler d1 migrations apply DB --local --config deploy/cloudflare/wrangler.jsonc
    npx wrangler dev --local --config deploy/cloudflare/wrangler.jsonc --ip 127.0.0.1 --port 8787

# Run the local stdio MCP server (needs WORKSPACE_API_KEY and WORKSPACE_ID; see docs/development/mcp.md)
mcp:
    cargo run -q -p workspace-mcp

# Build the release MCP server binary (target/release/workspace-mcp)
build-mcp:
    cargo build -p workspace-mcp --release --locked

# Real end-to-end: workspace-mcp (stdio) against the Rust Worker on local Wrangler/D1/R2
test-mcp-e2e: build-mcp
    node scripts/mcp-e2e.mjs target/release/workspace-mcp

# Real Chromium + production web build + real Worker (local Wrangler): walks every page,
# the cookie session/CSRF, change password, and the MCP binary with a key created in the UI.
test-web-real-e2e: build-mcp
    node scripts/web-real-e2e.mjs target/release/workspace-mcp

# REMOTE: builds the web app for the same origin, applies D1 migrations and deploys the Worker +
# static assets to Cloudflare (deploy/cloudflare/wrangler.production.jsonc). Run only with the
# owner's explicit approval. Needs CLOUDFLARE_API_TOKEN (Workers, D1, R2, zone access).
deploy-cloudflare:
    VITE_API_BASE_URL= pnpm --filter @workspace-app/web build
    pnpm exec wrangler d1 migrations apply DB --remote --config deploy/cloudflare/wrangler.production.jsonc
    pnpm exec wrangler deploy --config deploy/cloudflare/wrangler.production.jsonc

# Production build of the web app (apps/web/dist)
build-web:
    pnpm --filter @workspace-app/web build

# Release desktop build and .deb package (Linux)
build-desktop:
    pnpm --filter @workspace-app/native tauri build --bundles deb

# Dependency advisories, licenses and sources (requires cargo-deny)
deny:
    cargo deny check

# Everything CI runs on Linux, in order
ci: fmt-check lint typecheck test wasm-smoke test-e2e deny
