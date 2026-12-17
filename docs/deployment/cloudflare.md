# Deploying to Cloudflare

The production setup serves the API and the web app from **one origin** (for example
`notes.example.com`): the Worker answers `/api/*`, every other path is the built SPA from Workers
static assets. Same origin means a first-party `HttpOnly` session cookie and no CORS.

Config: [`deploy/cloudflare/wrangler.production.jsonc`](../../deploy/cloudflare/wrangler.production.jsonc).
Static security headers (CSP, `nosniff`, no framing, no referrer) are in `apps/web/public/_headers`.

## First deployment

Everything here uses Cloudflare free-tier products; none of it runs without you choosing to.

1. A Cloudflare API token with Workers, D1, R2 and zone/DNS access in `CLOUDFLARE_API_TOKEN`, and
   the domain's zone on the same account.
2. Create the resources and put the D1 id into the config:
   `wrangler d1 create workspace-notes` and `wrangler r2 bucket create workspace-notes-files`.
3. Edit `routes[0].pattern` (the custom domain) and `d1_databases[0].database_id`.
4. Protect first-account creation before the Worker is reachable:
   `openssl rand -hex 32 | wrangler secret put BOOTSTRAP_TOKEN --config deploy/cloudflare/wrangler.production.jsonc`
   (keep the value; without the secret anyone who reaches the URL first could claim the superuser).
5. `just deploy-cloudflare` builds the web app for the same origin, applies D1 migrations remotely
   and deploys.
6. Create the superuser once: `node scripts/bootstrap-remote.mjs https://your-domain`
   (asks for email and password; sends the token as `X-Bootstrap-Token`). After that
   registration is closed and the token has no further use.

## Updating

`just deploy-cloudflare` again. Migrations are applied before the new Worker version goes live;
write them to be backward compatible with the previous version.

## Notes

- The Worker reads the client address from `CF-Connecting-IP` for rate limits (set by Cloudflare).
- Do not set `SESSION_COOKIE_SAMESITE=None` here; `Lax` is correct for a single origin.
- Files live in the private R2 bucket and are only reachable through authorized API calls.
- The per-workspace file quota is 1 GB (`crates/core/src/limits.rs`); R2's free tier is 10 GB.
