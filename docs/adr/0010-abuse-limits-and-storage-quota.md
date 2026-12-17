# 0010 — Abuse limits and per-workspace file quota

- Status: Accepted
- Date: 2026-12-17

## Context

Public endpoints (login, bootstrap, share password unlock) had no throttling and uploads had no
total size limit. AGENTS.md rules out Durable Objects, Queues and external stores in v1, and asks
for application-level rate limits and storage quotas inside Cloudflare's free tiers.

## Decision

- Fixed-window counters in D1 (`rate_limit_counters`, migration 0007) behind a
  `RateLimitRepository` port. The bucket key is a SHA-256 of `"<scope>|<subject>"`, so addresses
  and emails are never stored in clear text; windows older than a day are pruned when a new window
  row is created. Rules are pure data in `workspace-core::limits` and unit tested.
- Limits (per client address from `CF-Connecting-IP`, with a shared `unknown` bucket locally):
  login 30 per 15 min; failed logins per account 10 per 15 min (only failures count, and it is
  checked before verifying the password); bootstrap 5 per hour; share password attempts 10 per
  15 min per address and link; uploads/imports 120 per hour per workspace. A refused request gets
  `429` with a JSON body `retry_after_secs` and a `Retry-After` header.
- Storage quota: `MAX_WORKSPACE_FILE_BYTES` (1 GB = 10⁹ bytes, trashed files included until purged) is
  checked before an upload and before a ZIP import writes files, and answers `413
quota_exceeded`. `GET /storage/stats` and Settings show usage against the quota.

## Consequences

- Throttling an account after repeated failures lets an attacker lock a known email for up to 15
  minutes; this is accepted because the alternative is unlimited guessing. Other accounts and
  successful logins are unaffected.
- Counters add one D1 write per limited request; reads and normal API use are not counted.
- Limits are application-level and per D1 database; they are not a substitute for Cloudflare's
  edge rate limiting or WAF rules if the API is exposed publicly.
- The values are constants for now; making them configurable is a later, separate change.
