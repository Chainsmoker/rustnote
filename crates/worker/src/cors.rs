use worker::{Env, Headers, Method, Request, Response};

const DEFAULT_ALLOWED_ORIGINS: &[&str] = &[
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
];

pub(crate) fn allowed_origin(req: &Request, env: &Env) -> Option<String> {
    let origin = req.headers().get("Origin").ok().flatten()?;
    // The page is served by this same Worker (static assets): always trusted.
    if req
        .url()
        .is_ok_and(|url| url.origin().ascii_serialization() == origin)
    {
        return Some(origin);
    }
    if let Ok(configured) = env.var("ALLOWED_ORIGINS") {
        let list = configured.to_string();
        if list
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .any(|allowed| allowed == origin)
        {
            return Some(origin);
        }
        return None;
    }
    if DEFAULT_ALLOWED_ORIGINS.contains(&origin.as_str()) {
        Some(origin)
    } else {
        None
    }
}

pub(crate) fn preflight_response(req: &Request, env: &Env) -> Option<worker::Result<Response>> {
    if req.method() != Method::Options {
        return None;
    }
    let headers = Headers::new();
    if let Some(origin) = allowed_origin(req, env) {
        let _ = headers.set("Access-Control-Allow-Origin", &origin);
        let _ = headers.set("Access-Control-Allow-Credentials", "true");
        let _ = headers.set("Vary", "Origin");
    }
    let _ = headers.set(
        "Access-Control-Allow-Methods",
        "GET, POST, PATCH, DELETE, OPTIONS",
    );
    let _ = headers.set(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, X-Share-Grant, X-CSRF-Token",
    );
    let _ = headers.set("Access-Control-Max-Age", "600");
    Some(Response::empty().map(|r| r.with_status(204).with_headers(headers)))
}

pub(crate) fn apply_cors(req: &Request, env: &Env, mut response: Response) -> Response {
    let headers = response.headers_mut();
    if let Some(origin) = allowed_origin(req, env) {
        let _ = headers.set("Access-Control-Allow-Origin", &origin);
        let _ = headers.set("Access-Control-Allow-Credentials", "true");
        let _ = headers.set("Vary", "Origin");
    }
    let _ = headers.set("X-Content-Type-Options", "nosniff");
    response
}
