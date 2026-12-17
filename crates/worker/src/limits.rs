//! Request-level enforcement of the abuse limits defined in `workspace_core`.

use worker::{Request, RouteContext};
use workspace_core::{
    MAX_WORKSPACE_FILE_BYTES, QuotaExceeded, RateLimitRepository, RateLimitRule, WorkspaceId,
    check_storage_quota,
};
use workspace_storage_d1::D1Store;

use crate::crypto::{now_utc, sha256_hex};
use crate::http_err::ApiError;

const PRUNE_AFTER_SECS: i64 = 24 * 60 * 60;

/// The caller's address as seen by Cloudflare, or a shared placeholder (local
/// development) so limits still apply instead of being skipped.
pub(crate) fn client_address(req: &Request) -> String {
    req.headers()
        .get("CF-Connecting-IP")
        .ok()
        .flatten()
        .map(|ip| ip.trim().to_owned())
        .filter(|ip| !ip.is_empty() && ip.len() <= 64)
        .unwrap_or_else(|| "unknown".to_owned())
}

async fn bucket_key(rule: &RateLimitRule, subject: &str) -> Result<String, ApiError> {
    // Hashed so addresses and emails are not stored in clear text.
    sha256_hex(&format!("{}|{subject}", rule.scope)).await
}

fn unix_now() -> Result<i64, ApiError> {
    Ok(now_utc()?.as_offset_date_time().unix_timestamp())
}

fn too_many(retry_after_secs: u64) -> ApiError {
    ApiError::rate_limited(retry_after_secs)
}

/// Counts one hit for `subject` and rejects with 429 once `rule` is exceeded.
pub(crate) async fn enforce<D>(
    ctx: &RouteContext<D>,
    rule: &RateLimitRule,
    subject: &str,
) -> Result<(), ApiError> {
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let now = unix_now()?;
    let window = rule.window_start(now);
    let hits = store
        .record_hit(&bucket_key(rule, subject).await?, window)
        .await?;
    if hits == 1 {
        // A new window row was created: a cheap moment to drop stale ones.
        let _ = store.prune_windows(now - PRUNE_AFTER_SECS).await;
    }
    let decision = rule.decide(hits, now);
    if decision.allowed {
        Ok(())
    } else {
        Err(too_many(decision.retry_after_secs))
    }
}

/// Rejects with 429 if `subject` already used up `rule`, without counting this check.
pub(crate) async fn ensure_not_blocked<D>(
    ctx: &RouteContext<D>,
    rule: &RateLimitRule,
    subject: &str,
) -> Result<(), ApiError> {
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let now = unix_now()?;
    let hits = store
        .current_hits(&bucket_key(rule, subject).await?, rule.window_start(now))
        .await?;
    let decision = rule.is_blocked(hits, now);
    if decision.allowed {
        Ok(())
    } else {
        Err(too_many(decision.retry_after_secs))
    }
}

/// Counts one hit without checking (used to record failures).
pub(crate) async fn record<D>(
    ctx: &RouteContext<D>,
    rule: &RateLimitRule,
    subject: &str,
) -> Result<(), ApiError> {
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let now = unix_now()?;
    D1Store::new(&db)
        .record_hit(&bucket_key(rule, subject).await?, rule.window_start(now))
        .await?;
    Ok(())
}

/// 413 when `incoming` more bytes would pass the workspace file quota.
pub(crate) async fn ensure_file_quota(
    store: &D1Store<'_>,
    workspace_id: WorkspaceId,
    incoming: u64,
) -> Result<(), ApiError> {
    let stats = store.workspace_storage_stats(workspace_id).await?;
    check_storage_quota(stats.files_bytes, incoming, MAX_WORKSPACE_FILE_BYTES)
        .map_err(|QuotaExceeded { used, max, .. }| ApiError::quota_exceeded(used, max))
}
