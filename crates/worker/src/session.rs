//! How a request proves who it is: a bearer token (native, CLI, MCP, API keys)
//! or the `HttpOnly` session cookie used by the web app.
//!
//! Cookie requests are ambient credentials, so state-changing ones must also
//! pass a CSRF check: an allow-listed `Origin` plus the `X-CSRF-Token` header
//! derived from the session token (only the SPA that logged in ever sees it).

use worker::{Env, Method, Request, Response, RouteContext};
use workspace_core::{
    CSRF_HEADER, SESSION_COOKIE_NAME, SameSite, cleared_session_cookie, constant_time_eq,
    parse_cookie, session_cookie,
};

use crate::cors::allowed_origin;
use crate::crypto::sha256_hex;
use crate::http_err::ApiError;

/// A request's session token and how it was presented.
pub(crate) struct Credentials {
    pub token: String,
    pub via_cookie: bool,
}

fn bearer(req: &Request) -> Result<Option<String>, ApiError> {
    let Some(header) = req.headers().get("Authorization").ok().flatten() else {
        return Ok(None);
    };
    header
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .map(|token| Some(token.to_owned()))
        .ok_or_else(|| ApiError::unauthorized("invalid authorization scheme"))
}

fn cookie_token(req: &Request) -> Option<String> {
    let header = req.headers().get("Cookie").ok().flatten()?;
    parse_cookie(&header, SESSION_COOKIE_NAME).map(str::to_owned)
}

/// The presented credentials, preferring an explicit `Authorization` header.
/// API keys are bearer-only: they are never accepted from a cookie.
pub(crate) fn credentials(req: &Request) -> Result<Credentials, ApiError> {
    if let Some(token) = bearer(req)? {
        return Ok(Credentials {
            token,
            via_cookie: false,
        });
    }
    match cookie_token(req) {
        Some(token) if !token.starts_with(crate::crypto::API_KEY_TOKEN_PREFIX) => Ok(Credentials {
            token,
            via_cookie: true,
        }),
        _ => Err(ApiError::unauthorized("missing authorization header")),
    }
}

/// CSRF token bound to a session token (never stored; recomputed per request).
pub(crate) async fn csrf_token_for(session_token: &str) -> Result<String, ApiError> {
    sha256_hex(&format!("csrf|{session_token}")).await
}

fn is_safe_method(method: &Method) -> bool {
    matches!(method, Method::Get | Method::Head | Method::Options)
}

/// Rejects a state-changing cookie request that fails the CSRF checks.
pub(crate) async fn verify_csrf(
    req: &Request,
    env: &Env,
    creds: &Credentials,
) -> Result<(), ApiError> {
    if !creds.via_cookie || is_safe_method(&req.method()) {
        return Ok(());
    }
    if allowed_origin(req, env).is_none() {
        return Err(ApiError::forbidden("request origin is not allowed"));
    }
    let presented = req.headers().get(CSRF_HEADER).ok().flatten();
    let expected = csrf_token_for(&creds.token).await?;
    match presented {
        Some(value) if constant_time_eq(value.trim(), &expected) => Ok(()),
        _ => Err(ApiError::forbidden("missing or invalid CSRF token")),
    }
}

/// Credentials for an authenticated route, with the CSRF check applied.
pub(crate) async fn authenticate<D>(
    req: &Request,
    ctx: &RouteContext<D>,
) -> Result<Credentials, ApiError> {
    let creds = credentials(req)?;
    verify_csrf(req, &ctx.env, &creds).await?;
    Ok(creds)
}

fn same_site(env: &Env) -> SameSite {
    env.var("SESSION_COOKIE_SAMESITE")
        .ok()
        .and_then(|value| SameSite::parse(&value.to_string()))
        .unwrap_or_default()
}

fn is_secure(req: &Request) -> bool {
    req.url().is_ok_and(|url| url.scheme() == "https")
}

/// Adds the session cookie to `response`.
pub(crate) fn set_session_cookie(
    response: &mut Response,
    req: &Request,
    env: &Env,
    token: &str,
    max_age_secs: i64,
) -> Result<(), ApiError> {
    let value = session_cookie(token, max_age_secs, is_secure(req), same_site(env))
        .ok_or_else(|| ApiError::internal("session token is not cookie safe"))?;
    response
        .headers_mut()
        .append("Set-Cookie", &value)
        .map_err(|_| ApiError::internal("failed to set session cookie"))
}

/// Adds a `Set-Cookie` that removes the session cookie.
pub(crate) fn clear_session_cookie(response: &mut Response, req: &Request, env: &Env) {
    let _ = response.headers_mut().append(
        "Set-Cookie",
        &cleared_session_cookie(is_secure(req), same_site(env)),
    );
}
