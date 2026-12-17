# 0005 — Desktop shell security baseline

- Status: Accepted
- Date: 2026-12-16

## Decision

- Tauri serves the bundled `apps/web/dist` (`frontendDist`); no remote URL is loaded.
- CSP (production): `default-src 'self'; script-src 'self'; style-src 'self';
img-src 'self' data: blob:; font-src 'self'; connect-src ipc: http://ipc.localhost;
object-src 'none'; base-uri 'self'; form-action 'none'; frame-src 'none'`.
  `devCsp` additionally allows `'unsafe-inline'` and the Vite HMR WebSocket, in development only.
- `freezePrototype: true`, `withGlobalTauri: false`.
- `capabilities/default.json` grants **no** permissions. The app's own commands are reachable
  without ACL entries; every future plugin permission must be added individually with a reason.
- IPC commands take typed arguments, return typed DTOs, never expose filesystem paths or secrets,
  and are validated again on the TypeScript side.
- Bundles: `.deb` only for now (AppImage tooling is downloaded at build time; add when needed).

## Verification (Phase 0)

The release binary was launched under Xvfb (WebKitGTK 2.52) and rendered the app with
`runtime_info` answering over IPC under the production CSP. This was a manual smoke test; automated
WebView tests (tauri-driver + WebKitWebDriver) are a later task.
