//! Abuse limits: fixed-window rate-limit rules and the per-workspace file quota.
//!
//! The decisions are pure so they can be tested without a database; adapters
//! only count hits (`RateLimitRepository`) and enforce the verdict.

use thiserror::Error;

/// Total bytes (1 GB, decimal) of files a workspace may keep (trashed files still count until
/// purged). Chosen to stay far inside Cloudflare R2's free tier for personal use.
pub const MAX_WORKSPACE_FILE_BYTES: u64 = 1_000_000_000;

/// A fixed-window limit: at most `limit` hits per `window_secs` for one subject.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RateLimitRule {
    pub scope: &'static str,
    pub limit: u32,
    pub window_secs: u64,
}

/// Login attempts from one client address.
pub const LOGIN_PER_IP: RateLimitRule = RateLimitRule::new("login_ip", 30, 15 * 60);
/// Failed logins for one account (counted on failure only).
pub const LOGIN_FAILURES_PER_ACCOUNT: RateLimitRule =
    RateLimitRule::new("login_account", 10, 15 * 60);
/// First-account bootstrap attempts from one client address.
pub const BOOTSTRAP_PER_IP: RateLimitRule = RateLimitRule::new("bootstrap_ip", 5, 60 * 60);
/// Password attempts on one public share from one client address.
pub const SHARE_UNLOCK_PER_IP: RateLimitRule = RateLimitRule::new("share_unlock", 10, 15 * 60);
/// File uploads and imports per workspace.
pub const UPLOADS_PER_WORKSPACE: RateLimitRule = RateLimitRule::new("uploads", 120, 60 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RateLimitDecision {
    pub allowed: bool,
    /// Seconds until the current window ends (0 when allowed).
    pub retry_after_secs: u64,
}

impl RateLimitRule {
    pub const fn new(scope: &'static str, limit: u32, window_secs: u64) -> Self {
        Self {
            scope,
            limit,
            window_secs,
        }
    }

    /// Start (unix seconds) of the window containing `now_unix`.
    pub fn window_start(&self, now_unix: i64) -> i64 {
        let window = self.window_secs as i64;
        now_unix - now_unix.rem_euclid(window)
    }

    /// Verdict once `hits` have been counted in the window containing `now_unix`.
    pub fn decide(&self, hits: u32, now_unix: i64) -> RateLimitDecision {
        if hits <= self.limit {
            return RateLimitDecision {
                allowed: true,
                retry_after_secs: 0,
            };
        }
        let end = self.window_start(now_unix) + self.window_secs as i64;
        RateLimitDecision {
            allowed: false,
            retry_after_secs: (end - now_unix).max(1) as u64,
        }
    }

    /// Whether a subject that already has `hits` recorded is blocked, without
    /// counting another hit (used when only failures are counted).
    pub fn is_blocked(&self, hits: u32, now_unix: i64) -> RateLimitDecision {
        self.decide(hits.saturating_add(1), now_unix)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("storage quota exceeded: {used} of {max} bytes used, {incoming} more requested")]
pub struct QuotaExceeded {
    pub used: u64,
    pub incoming: u64,
    pub max: u64,
}

/// Rejects when adding `incoming` bytes to `used` would pass `max`.
pub fn check_storage_quota(used: u64, incoming: u64, max: u64) -> Result<(), QuotaExceeded> {
    if used.saturating_add(incoming) > max {
        Err(QuotaExceeded {
            used,
            incoming,
            max,
        })
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULE: RateLimitRule = RateLimitRule::new("t", 3, 60);

    #[test]
    fn windows_align_to_the_window_length() {
        assert_eq!(RULE.window_start(0), 0);
        assert_eq!(RULE.window_start(59), 0);
        assert_eq!(RULE.window_start(60), 60);
        assert_eq!(RULE.window_start(1_700_000_030), 1_699_999_980);
        assert_eq!(RULE.window_start(1_699_999_980), 1_699_999_980);
    }

    #[test]
    fn allows_up_to_the_limit_then_reports_time_left() {
        for hits in 1..=3 {
            assert!(RULE.decide(hits, 100).allowed);
        }
        let blocked = RULE.decide(4, 100);
        assert!(!blocked.allowed);
        assert_eq!(blocked.retry_after_secs, 20); // window 60..120, now 100
        assert_eq!(RULE.decide(4, 119).retry_after_secs, 1);
    }

    #[test]
    fn is_blocked_does_not_count_the_check_itself() {
        assert!(RULE.is_blocked(2, 0).allowed);
        assert!(!RULE.is_blocked(3, 0).allowed);
    }

    #[test]
    fn quota_is_inclusive_and_overflow_safe() {
        assert!(check_storage_quota(90, 10, 100).is_ok());
        let err = check_storage_quota(90, 11, 100).unwrap_err();
        assert_eq!((err.used, err.incoming, err.max), (90, 11, 100));
        assert!(check_storage_quota(u64::MAX, 1, 100).is_err());
    }
}
