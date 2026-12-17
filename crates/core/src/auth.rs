use std::fmt;

use serde::{Deserialize, Serialize};

use crate::ids::{AccountId, ApiKeyId, SessionId, WorkspaceId};
use crate::text::{EntityName, TextError};
use crate::timestamp::Timestamp;

/// Reasons an authentication input fails domain validation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum AuthValidationError {
    #[error("email address is invalid")]
    InvalidEmail,
    #[error("password must be at least {min} characters")]
    PasswordTooShort { min: usize },
    #[error("password must be at most {max} characters")]
    PasswordTooLong { max: usize },
    #[error("password must not contain control characters")]
    PasswordControlCharacters,
    #[error("display name is invalid: {0}")]
    InvalidDisplayName(#[from] TextError),
    #[error("new password must differ from the current password")]
    PasswordUnchanged,
}

/// Normalized, lowercase account email address.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Email(String);

impl Email {
    pub const MAX_CHARS: usize = 254;

    pub fn new(value: impl AsRef<str>) -> Result<Self, AuthValidationError> {
        let normalized = value.as_ref().trim().to_ascii_lowercase();
        if normalized.is_empty()
            || normalized.len() > Self::MAX_CHARS
            || normalized
                .chars()
                .any(|c| c.is_control() || c.is_whitespace())
        {
            return Err(AuthValidationError::InvalidEmail);
        }
        let mut parts = normalized.split('@');
        let local = parts.next().unwrap_or("");
        let domain = parts.next().unwrap_or("");
        if parts.next().is_some()
            || local.is_empty()
            || domain.len() < 3
            || !domain.contains('.')
            || domain.starts_with('.')
            || domain.ends_with('.')
            || domain.contains("..")
        {
            return Err(AuthValidationError::InvalidEmail);
        }
        Ok(Self(normalized))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for Email {
    type Error = AuthValidationError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<Email> for String {
    fn from(value: Email) -> Self {
        value.0
    }
}

impl fmt::Display for Email {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Validated plaintext password input. Redacted in `Debug` so credentials never
/// leak into logs or diagnostics.
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub struct PasswordInput(String);

impl PasswordInput {
    pub const MIN_CHARS: usize = 12;
    pub const MAX_CHARS: usize = 128;

    pub fn new(value: impl Into<String>) -> Result<Self, AuthValidationError> {
        let value = value.into();
        let len = value.chars().count();
        if len < Self::MIN_CHARS {
            return Err(AuthValidationError::PasswordTooShort {
                min: Self::MIN_CHARS,
            });
        }
        if len > Self::MAX_CHARS {
            return Err(AuthValidationError::PasswordTooLong {
                max: Self::MAX_CHARS,
            });
        }
        if value.chars().any(char::is_control) {
            return Err(AuthValidationError::PasswordControlCharacters);
        }
        Ok(Self(value))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for PasswordInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("PasswordInput([REDACTED])")
    }
}

impl TryFrom<String> for PasswordInput {
    type Error = AuthValidationError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

/// Authorization role of an account.
///
/// Registration is closed publicly; only `Admin` (superuser) accounts can
/// provision additional accounts from the dashboard.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountRole {
    Admin,
    #[default]
    Member,
}

impl AccountRole {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Admin => "admin",
            Self::Member => "member",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "admin" => Some(Self::Admin),
            "member" => Some(Self::Member),
            _ => None,
        }
    }
}

/// Public account profile returned by `/api/v1/auth/*` and `/api/v1/admin/*`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    pub id: AccountId,
    pub email: Email,
    pub display_name: EntityName,
    pub role: AccountRole,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Account {
    pub const fn is_admin(&self) -> bool {
        matches!(self.role, AccountRole::Admin)
    }
}

/// Persisted account record including password hash metadata (backend-only,
/// never serialized to clients).
#[derive(Clone, PartialEq, Eq)]
pub struct AccountRecord {
    pub account: Account,
    pub password_hash: String,
    pub password_salt: String,
}

impl fmt::Debug for AccountRecord {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AccountRecord")
            .field("account", &self.account)
            .field("password_hash", &"[REDACTED]")
            .field("password_salt", &"[REDACTED]")
            .finish()
    }
}

/// Non-secret metadata for an authenticated session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionInfo {
    pub id: SessionId,
    pub account_id: AccountId,
    pub device_name: EntityName,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
    pub revoked_at: Option<Timestamp>,
}

impl SessionInfo {
    pub fn is_active(&self, now: Timestamp) -> bool {
        self.revoked_at.is_none() && now < self.expires_at
    }
}

/// Permission level granted to a workspace API key.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApiKeyScope {
    #[default]
    Read,
    ReadWrite,
}

impl ApiKeyScope {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::ReadWrite => "read_write",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "read" => Some(Self::Read),
            "read_write" => Some(Self::ReadWrite),
            _ => None,
        }
    }

    pub const fn allows_write(self) -> bool {
        matches!(self, Self::ReadWrite)
    }
}

/// Validated input for creating a scoped workspace API key.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApiKeyDraft {
    pub name: String,
    #[serde(default)]
    pub scope: ApiKeyScope,
}

/// Non-secret metadata for a scoped workspace API key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApiKeyInfo {
    pub id: ApiKeyId,
    pub account_id: AccountId,
    pub workspace_id: WorkspaceId,
    pub name: EntityName,
    pub key_prefix: String,
    pub scope: ApiKeyScope,
    pub last_used_at: Option<Timestamp>,
    pub expires_at: Option<Timestamp>,
    pub revoked_at: Option<Timestamp>,
    pub created_at: Timestamp,
}

impl ApiKeyInfo {
    pub fn is_active(&self, now: Timestamp) -> bool {
        self.revoked_at.is_none() && self.expires_at.is_none_or(|exp| now < exp)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_normalizes_and_validates() {
        let email = Email::new("  Calvin@Example.COM ").unwrap();
        assert_eq!(email.as_str(), "calvin@example.com");

        for bad in [
            "",
            "no-at",
            "a@b",
            "a@.com",
            "a@b.",
            "a@b..c",
            "a b@c.com",
            "a@b@c.com",
        ] {
            assert_eq!(
                Email::new(bad),
                Err(AuthValidationError::InvalidEmail),
                "{bad}"
            );
        }
    }

    #[test]
    fn password_checks_length_and_redacts_debug() {
        assert_eq!(
            PasswordInput::new("short"),
            Err(AuthValidationError::PasswordTooShort {
                min: PasswordInput::MIN_CHARS
            })
        );
        let ok = PasswordInput::new("correct-horse-battery-staple").unwrap();
        let debug = format!("{ok:?}");
        assert!(!debug.contains("correct-horse"));
        assert!(debug.contains("REDACTED"));
    }

    #[test]
    fn api_key_scope_and_activity_checks() {
        assert!(!ApiKeyScope::Read.allows_write());
        assert!(ApiKeyScope::ReadWrite.allows_write());
        assert_eq!(ApiKeyScope::parse("read"), Some(ApiKeyScope::Read));
        assert_eq!(
            ApiKeyScope::parse("read_write"),
            Some(ApiKeyScope::ReadWrite)
        );
        assert_eq!(ApiKeyScope::parse("admin"), None);

        let now = "2026-12-17T12:00:00Z".parse::<Timestamp>().unwrap();
        let future = "2026-12-18T12:00:00Z".parse::<Timestamp>().unwrap();
        let past = "2026-12-16T12:00:00Z".parse::<Timestamp>().unwrap();
        let base = ApiKeyInfo {
            id: "0193b6a2-0000-7000-8000-000000000010".parse().unwrap(),
            account_id: "0193b6a2-0000-7000-8000-000000000001".parse().unwrap(),
            workspace_id: "0193b6a2-0000-7000-8000-000000000002".parse().unwrap(),
            name: EntityName::new("Claude Desktop").unwrap(),
            key_prefix: "wsk_1a2b3c4d".into(),
            scope: ApiKeyScope::Read,
            last_used_at: None,
            expires_at: None,
            revoked_at: None,
            created_at: past,
        };
        assert!(base.is_active(now));

        let mut expired = base.clone();
        expired.expires_at = Some(past);
        assert!(!expired.is_active(now));

        let mut valid_exp = base.clone();
        valid_exp.expires_at = Some(future);
        assert!(valid_exp.is_active(now));

        let mut revoked = base;
        revoked.revoked_at = Some(now);
        assert!(!revoked.is_active(now));
    }

    #[test]
    fn session_respects_expiry_and_revocation() {
        let now: Timestamp = "2026-06-01T00:00:00Z".parse().unwrap();
        let expires: Timestamp = "2026-07-01T00:00:00Z".parse().unwrap();
        let mut session = SessionInfo {
            id: "0193b6a2-0000-7000-8000-000000000301".parse().unwrap(),
            account_id: "0193b6a2-0000-7000-8000-000000000201".parse().unwrap(),
            device_name: EntityName::new("Web browser").unwrap(),
            created_at: now,
            expires_at: expires,
            revoked_at: None,
        };
        assert!(session.is_active(now));
        assert!(!session.is_active(expires));
        session.revoked_at = Some(now);
        assert!(!session.is_active(now));
    }
}
