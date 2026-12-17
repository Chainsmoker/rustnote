# 0009 — HttpOnly cookie sessions with CSRF protection for the web app

- Status: Accepted
- Date: 2026-12-17

## Context

The web app used to keep the session bearer token in `sessionStorage`, readable by any script that
runs in the page (an XSS bug would exfiltrate a 30-day credential). AGENTS.md asks for secure
cookies with CSRF protection for the web, short-lived credentials and OS secure storage for native.
The SPA and the API are different origins in development (`localhost:5173` or `:4173` against
`localhost:8787`) and the native shell (`tauri://localhost`) is cross-site to any API host.

## Decision

- The Worker can deliver a session in an **`HttpOnly` cookie** (`ws_session`, `Path=/api/v1`,
  `SameSite=Lax` by default, `Secure` on HTTPS, `Max-Age` = session lifetime). Clients opt in with
  `session_transport: "cookie"` on `POST /auth/login` and `/auth/bootstrap`; the response then has
  `token: null` and a `csrf_token`. The default stays `"token"` (bearer in the body) for the
  native shell, scripts, tests and tooling.
- Authentication prefers an explicit `Authorization: Bearer` header and falls back to the cookie.
  API keys (`wsk_…`) are bearer-only and are rejected if presented in a cookie.
- **CSRF**: a state-changing request (anything but GET/HEAD/OPTIONS) authenticated by the cookie must
  (1) come from an allow-listed `Origin` (the `ALLOWED_ORIGINS` list, dev defaults, or the Worker's
  own origin) and (2) carry `X-CSRF-Token` equal to `SHA-256("csrf|" + session token)`. The token is
  derived, not stored, and is returned only in the login/`me` response bodies, so it is readable by
  the SPA that owns the session but not by another site. Comparison is constant time. Bearer
  requests are unaffected (they are not ambient credentials).
- CORS answers allow-listed origins with `Access-Control-Allow-Credentials: true`; `X-CSRF-Token`
  is an allowed request header. Other origins get no CORS headers.
- `GET /auth/me` re-issues the CSRF token for cookie sessions so a reloaded page can recover it;
  `POST /auth/logout` revokes the session and expires the cookie.
- `GET /auth/sessions` lists the account's active sessions (device label, created, expires, which
  one is current; never a token or hash) and `DELETE /auth/sessions/:id` signs one out. Both need a
  session, not an API key; the DELETE is CSRF-checked for cookie sessions, answers 404 for unknown,
  foreign or already revoked sessions, and clears the cookie when it revokes the caller's own.
  `POST /auth/password` revokes every other session of the account.
- `SESSION_COOKIE_SAMESITE` (`Lax` default, `Strict`, `None`) is a Worker variable for unusual
  deployments; `None` forces `Secure`.
- The web app (`AuthMode` `cookie`) keeps no token anywhere: only an in-memory CSRF token and a
  non-secret `workspace.auth.signed-in` hint in `localStorage` that avoids a pointless `/auth/me`
  call for first-time visitors. The native shell (`isNativeHost()`) keeps `token` mode.
  `VITE_AUTH_MODE=cookie|token` overrides the choice.

## Consequences

- Page scripts can no longer read the web session token; XSS can still act as the user while the
  page is open (it can send authenticated requests) but cannot steal the credential.
- Cookies are not sent across sites under `SameSite=Lax`. Browser deployments must serve the SPA
  and API from the same site (for example the Worker serving the static assets, or
  `localhost` for both in development). A split-site deployment needs `SESSION_COOKIE_SAMESITE=None`
  over HTTPS and is exposed to browsers' third-party-cookie restrictions; prefer same-site.
- `127.0.0.1` and `localhost` are different sites. Without `VITE_API_BASE_URL`, the web app therefore
  targets the local Worker on the same loopback host as the page (`localhost` page → `localhost:8787`),
  which keeps `just dev` + `just dev-cloudflare` working in cookie mode.
- Native stores its bearer token in `sessionStorage` today; moving it to the OS keyring remains a
  separate task.
- Verified by unit tests (cookie helpers, SDK, `AuthProvider`), the Playwright suite (harness
  emulates the cookie and CSRF contract) and two real-Worker scripts (`just test-mcp-e2e`,
  `just test-web-real-e2e`). No third-party identity provider is introduced.
