//! Pure helpers for the browser session cookie and its CSRF companion.
//!
//! Web clients authenticate with an `HttpOnly` cookie so page scripts never
//! see the session token. Because browsers attach cookies automatically, every
//! state-changing request must also carry the CSRF token (see the worker).

/// Name of the cookie that carries the session token.
pub const SESSION_COOKIE_NAME: &str = "ws_session";
/// Header that must echo the CSRF token on state-changing cookie requests.
pub const CSRF_HEADER: &str = "X-CSRF-Token";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SameSite {
    Strict,
    #[default]
    Lax,
    /// Needed only when the SPA and API are on different sites; forces `Secure`.
    None,
}

impl SameSite {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "strict" => Some(Self::Strict),
            "lax" => Some(Self::Lax),
            "none" => Some(Self::None),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Strict => "Strict",
            Self::Lax => "Lax",
            Self::None => "None",
        }
    }
}

/// Value of cookie `name` in a `Cookie` request header, if present and non-empty.
pub fn parse_cookie<'a>(header: &'a str, name: &str) -> Option<&'a str> {
    header
        .split(';')
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.trim())
        .filter(|value| !value.is_empty() && value.len() <= 512)
}

fn cookie(value: &str, max_age_secs: i64, secure: bool, same_site: SameSite) -> String {
    let secure = secure || same_site == SameSite::None;
    format!(
        "{SESSION_COOKIE_NAME}={value}; Max-Age={max_age_secs}; Path=/api/v1; HttpOnly; SameSite={}{}",
        same_site.as_str(),
        if secure { "; Secure" } else { "" },
    )
}

/// `Set-Cookie` value that stores the session token for `max_age_secs`.
/// Returns `None` if the token contains characters that are unsafe in a cookie.
pub fn session_cookie(
    token: &str,
    max_age_secs: i64,
    secure: bool,
    same_site: SameSite,
) -> Option<String> {
    let safe = !token.is_empty()
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.');
    safe.then(|| cookie(token, max_age_secs.max(0), secure, same_site))
}

/// `Set-Cookie` value that removes the session cookie.
pub fn cleared_session_cookie(secure: bool, same_site: SameSite) -> String {
    cookie("", 0, secure, same_site)
}

/// Comparison whose time does not depend on where the inputs first differ.
pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        diff |= usize::from(a.get(i).copied().unwrap_or(0) ^ b.get(i).copied().unwrap_or(0));
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_session_cookie_among_others() {
        let header = "theme=dark; ws_session=abc-123_x.y; other=1";
        assert_eq!(
            parse_cookie(header, SESSION_COOKIE_NAME),
            Some("abc-123_x.y")
        );
        assert_eq!(parse_cookie("ws_session=", SESSION_COOKIE_NAME), None);
        assert_eq!(parse_cookie("xws_session=a", SESSION_COOKIE_NAME), None);
        assert_eq!(parse_cookie("", SESSION_COOKIE_NAME), None);
        let long = format!("ws_session={}", "a".repeat(600));
        assert_eq!(parse_cookie(&long, SESSION_COOKIE_NAME), None);
    }

    #[test]
    fn session_cookie_is_http_only_and_scoped() {
        let value = session_cookie("tok_1", 3600, true, SameSite::Lax).unwrap();
        assert_eq!(
            value,
            "ws_session=tok_1; Max-Age=3600; Path=/api/v1; HttpOnly; SameSite=Lax; Secure"
        );
        let local = session_cookie("tok_1", 60, false, SameSite::Strict).unwrap();
        assert!(local.ends_with("SameSite=Strict"));
        assert!(!local.contains("Secure"));
    }

    #[test]
    fn same_site_none_always_sets_secure() {
        let value = session_cookie("t", 1, false, SameSite::None).unwrap();
        assert!(value.contains("SameSite=None; Secure"));
    }

    #[test]
    fn rejects_tokens_that_could_inject_attributes() {
        for bad in ["", "a;b", "a b", "a=b", "a\r\nSet-Cookie: x=y", "é"] {
            assert_eq!(session_cookie(bad, 1, true, SameSite::Lax), None, "{bad:?}");
        }
    }

    #[test]
    fn clearing_expires_immediately() {
        let value = cleared_session_cookie(true, SameSite::Lax);
        assert!(value.starts_with("ws_session=; Max-Age=0;"));
        assert!(value.contains("HttpOnly"));
    }

    #[test]
    fn parses_same_site_values() {
        assert_eq!(SameSite::parse(" LAX "), Some(SameSite::Lax));
        assert_eq!(SameSite::parse("none"), Some(SameSite::None));
        assert_eq!(SameSite::parse("lax; Secure"), None);
    }

    #[test]
    fn constant_time_eq_compares_whole_values() {
        assert!(constant_time_eq("abc", "abc"));
        assert!(!constant_time_eq("abc", "abd"));
        assert!(!constant_time_eq("abc", "abcd"));
        assert!(!constant_time_eq("", "a"));
    }
}
