//! Startup configuration read from environment variables.
//!
//! The API key is a bearer credential: it is only accepted over HTTPS, or over
//! plain HTTP when the API runs on the local loopback interface (Wrangler dev).

use reqwest::Url;
use thiserror::Error;
use workspace_core::WorkspaceId;

pub const ENV_API_URL: &str = "WORKSPACE_API_URL";
pub const ENV_API_KEY: &str = "WORKSPACE_API_KEY";
pub const ENV_WORKSPACE_ID: &str = "WORKSPACE_ID";
pub const ENV_READ_ONLY: &str = "WORKSPACE_MCP_READ_ONLY";

/// Local Wrangler dev server used when no API URL is configured.
pub const DEFAULT_API_URL: &str = "http://127.0.0.1:8787";

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("{0} is required")]
    Missing(&'static str),
    #[error("{ENV_API_URL} is not a valid URL: {0}")]
    InvalidUrl(String),
    #[error(
        "{ENV_API_URL} must use https:// (plain http:// is only allowed for localhost, 127.0.0.1 or [::1])"
    )]
    InsecureUrl,
    #[error("{ENV_WORKSPACE_ID} must be a UUID")]
    InvalidWorkspaceId,
    #[error("{ENV_API_KEY} must not contain whitespace")]
    InvalidApiKey,
    #[error("{ENV_READ_ONLY} must be one of: 1, true, 0, false")]
    InvalidReadOnly,
}

#[derive(Clone, PartialEq, Eq)]
pub struct Config {
    /// API origin without a trailing slash, e.g. `https://api.example.com`.
    pub api_url: String,
    pub api_key: String,
    pub workspace_id: WorkspaceId,
    /// When set, write tools are not registered at all.
    pub read_only: bool,
}

// Hand-written so the API key never reaches logs.
impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("api_url", &self.api_url)
            .field("api_key", &"<redacted>")
            .field("workspace_id", &self.workspace_id)
            .field("read_only", &self.read_only)
            .finish()
    }
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// Builds the configuration from any variable source (testable without
    /// mutating the process environment).
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let non_empty = |name: &str| lookup(name).filter(|value| !value.trim().is_empty());

        let api_url = parse_api_url(non_empty(ENV_API_URL).as_deref().unwrap_or(DEFAULT_API_URL))?;

        let api_key = non_empty(ENV_API_KEY).ok_or(ConfigError::Missing(ENV_API_KEY))?;
        let api_key = api_key.trim().to_owned();
        if api_key.chars().any(char::is_whitespace) {
            return Err(ConfigError::InvalidApiKey);
        }

        let workspace_id = non_empty(ENV_WORKSPACE_ID)
            .ok_or(ConfigError::Missing(ENV_WORKSPACE_ID))?
            .trim()
            .parse::<WorkspaceId>()
            .map_err(|_| ConfigError::InvalidWorkspaceId)?;

        let read_only = match non_empty(ENV_READ_ONLY).as_deref().map(str::trim) {
            None | Some("0" | "false") => false,
            Some("1" | "true") => true,
            Some(_) => return Err(ConfigError::InvalidReadOnly),
        };

        Ok(Self {
            api_url,
            api_key,
            workspace_id,
            read_only,
        })
    }
}

fn parse_api_url(raw: &str) -> Result<String, ConfigError> {
    let url = Url::parse(raw.trim()).map_err(|err| ConfigError::InvalidUrl(err.to_string()))?;
    match url.scheme() {
        "https" => {}
        "http" if is_loopback(&url) => {}
        "http" => return Err(ConfigError::InsecureUrl),
        other => {
            return Err(ConfigError::InvalidUrl(format!(
                "unsupported scheme {other}"
            )));
        }
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(ConfigError::InvalidUrl(
            "query strings and fragments are not allowed".to_owned(),
        ));
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

fn is_loopback(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const WS: &str = "0190d6a4-5b7c-7d8e-9f01-23456789abcd";

    fn lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name| map.get(name).cloned()
    }

    #[test]
    fn defaults_to_local_wrangler_and_read_write() {
        let config =
            Config::from_lookup(lookup(&[(ENV_API_KEY, "wsk_abc"), (ENV_WORKSPACE_ID, WS)]))
                .unwrap_or_else(|err| panic!("{err}"));
        assert_eq!(config.api_url, DEFAULT_API_URL);
        assert_eq!(config.workspace_id.to_string(), WS);
        assert!(!config.read_only);
    }

    #[test]
    fn requires_key_and_workspace() {
        assert_eq!(
            Config::from_lookup(lookup(&[(ENV_WORKSPACE_ID, WS)])),
            Err(ConfigError::Missing(ENV_API_KEY))
        );
        assert_eq!(
            Config::from_lookup(lookup(&[(ENV_API_KEY, "wsk_abc")])),
            Err(ConfigError::Missing(ENV_WORKSPACE_ID))
        );
        assert_eq!(
            Config::from_lookup(lookup(&[
                (ENV_API_KEY, "wsk_abc"),
                (ENV_WORKSPACE_ID, "nope")
            ])),
            Err(ConfigError::InvalidWorkspaceId)
        );
    }

    #[test]
    fn rejects_plain_http_to_remote_hosts() {
        let base = [(ENV_API_KEY, "wsk_abc"), (ENV_WORKSPACE_ID, WS)];
        let with_url = |url: &'static str| {
            let mut pairs = base.to_vec();
            pairs.push((ENV_API_URL, url));
            Config::from_lookup(lookup(&pairs))
        };
        assert_eq!(
            with_url("http://api.example.com"),
            Err(ConfigError::InsecureUrl)
        );
        assert!(with_url("http://localhost:8787/").is_ok());
        assert!(with_url("http://[::1]:8787").is_ok());
        assert_eq!(
            with_url("https://api.example.com/").map(|c| c.api_url),
            Ok("https://api.example.com".to_owned())
        );
        assert!(matches!(
            with_url("ftp://api.example.com"),
            Err(ConfigError::InvalidUrl(_))
        ));
        assert!(matches!(
            with_url("https://api.example.com/?x=1"),
            Err(ConfigError::InvalidUrl(_))
        ));
    }

    #[test]
    fn parses_read_only_flag_strictly() {
        let pairs = |flag: &'static str| {
            [
                (ENV_API_KEY, "wsk_abc"),
                (ENV_WORKSPACE_ID, WS),
                (ENV_READ_ONLY, flag),
            ]
        };
        assert_eq!(
            Config::from_lookup(lookup(&pairs("1"))).map(|c| c.read_only),
            Ok(true)
        );
        assert_eq!(
            Config::from_lookup(lookup(&pairs("false"))).map(|c| c.read_only),
            Ok(false)
        );
        assert_eq!(
            Config::from_lookup(lookup(&pairs("yes"))),
            Err(ConfigError::InvalidReadOnly)
        );
    }

    #[test]
    fn debug_output_redacts_the_api_key() {
        let config = Config::from_lookup(lookup(&[
            (ENV_API_KEY, "wsk_secret_value"),
            (ENV_WORKSPACE_ID, WS),
        ]))
        .unwrap_or_else(|err| panic!("{err}"));
        let debug = format!("{config:?}");
        assert!(!debug.contains("wsk_secret_value"));
        assert!(debug.contains("<redacted>"));
    }
}
