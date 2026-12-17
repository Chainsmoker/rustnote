use serde::{Deserialize, Serialize};
use worker::{Method, Request, Response, RouteContext};
use workspace_core::{
    Account, AccountId, AccountRecord, AccountRole, ApiKeyDraft, ApiKeyId, ApiKeyInfo, ApiKeyScope,
    AuthRepository, BOOTSTRAP_PER_IP, Email, EntityName, LOGIN_FAILURES_PER_ACCOUNT, LOGIN_PER_IP,
    PasswordInput, SessionId, SessionInfo, Timestamp, Workspace, WorkspaceId,
};
use workspace_storage_d1::D1Store;

use crate::crypto::{
    API_KEY_TOKEN_PREFIX, generate_api_key_token, generate_session_token, hash_password,
    new_uuid_v7, now_utc, sha256_hex, verify_password,
};
use crate::http_err::ApiError;
use crate::limits;
use crate::notes::parse_param_id;
use crate::session;

const DEFAULT_WORKSPACE_NAME: &str = "My workspace";
const DEFAULT_DEVICE_NAME: &str = "Web client";
const SESSION_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1_000;
const LAST_USED_TOUCH_INTERVAL_MS: i64 = 60_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BootstrapBody {
    email: String,
    password: String,
    display_name: String,
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    session_transport: SessionTransport,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangePasswordBody {
    current_password: String,
    new_password: String,
}

#[derive(Serialize)]
struct ChangePasswordResponse {
    /// Other sessions of the account that were signed out (this one stays valid).
    revoked_sessions: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AdminCreateAccountBody {
    email: String,
    password: String,
    display_name: String,
    #[serde(default)]
    role: AccountRole,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoginBody {
    email: String,
    password: String,
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    session_transport: SessionTransport,
}

/// How the new session token is delivered to the client.
#[derive(Debug, Default, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum SessionTransport {
    /// In the JSON body, for native apps, scripts and tests (`Authorization: Bearer`).
    #[default]
    Token,
    /// In an `HttpOnly` cookie, for the browser app (never readable by scripts).
    Cookie,
}

#[derive(Serialize)]
struct AuthResponse {
    account: Account,
    session: SessionInfo,
    workspaces: Vec<Workspace>,
    /// Present only for `session_transport: "token"`.
    token: Option<String>,
    /// Present only for `session_transport: "cookie"`; send it as `X-CSRF-Token`.
    csrf_token: Option<String>,
}

#[derive(Serialize)]
struct MeResponse {
    account: Account,
    session: SessionInfo,
    workspaces: Vec<Workspace>,
    /// Present when the session is carried by the cookie.
    csrf_token: Option<String>,
}

#[derive(Serialize)]
struct AdminAccountsResponse {
    accounts: Vec<Account>,
}

#[derive(Serialize)]
struct AdminCreatedAccountResponse {
    account: Account,
    workspace: Workspace,
}

#[derive(Serialize)]
struct ApiKeysListResponse {
    api_keys: Vec<ApiKeyInfo>,
}

#[derive(Serialize)]
struct CreateApiKeyResponse {
    api_key: ApiKeyInfo,
    token: String,
}

pub(crate) struct AuthenticatedSession {
    pub account: Account,
    pub session: SessionInfo,
}

#[allow(dead_code)]
pub(crate) struct WorkspacePrincipal {
    pub account: Account,
    pub api_key_scope: Option<ApiKeyScope>,
}

pub(crate) async fn require_auth<D>(
    req: &Request,
    ctx: &RouteContext<D>,
) -> Result<AuthenticatedSession, ApiError> {
    let creds = session::authenticate(req, ctx).await?;
    let token = creds.token;
    if token.starts_with(API_KEY_TOKEN_PREFIX) {
        return Err(ApiError::unauthorized("session token required"));
    }

    let token_hash = sha256_hex(&token).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);

    let (session, account) = store
        .find_session_by_token_hash(&token_hash)
        .await?
        .ok_or_else(|| ApiError::unauthorized("invalid or expired session"))?;

    let now = now_utc()?;
    if !session.is_active(now) {
        return Err(ApiError::unauthorized(
            "session has expired or been revoked",
        ));
    }

    Ok(AuthenticatedSession { account, session })
}

pub(crate) async fn require_admin<D>(
    req: &Request,
    ctx: &RouteContext<D>,
) -> Result<AuthenticatedSession, ApiError> {
    let auth = require_auth(req, ctx).await?;
    if !auth.account.is_admin() {
        return Err(ApiError::forbidden("administrator access required"));
    }
    Ok(auth)
}

pub(crate) async fn require_session_workspace_access<D>(
    req: &Request,
    ctx: &RouteContext<D>,
) -> Result<(AuthenticatedSession, WorkspaceId), ApiError> {
    let auth = require_auth(req, ctx).await?;
    let ws_raw = ctx
        .param("workspace_id")
        .ok_or_else(|| ApiError::bad_request("workspace_id", "missing workspace_id"))?;
    let workspace_id: WorkspaceId = ws_raw
        .parse()
        .map_err(|err| ApiError::bad_request("workspace_id", format!("{err}")))?;

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);

    if !store
        .account_owns_workspace(auth.account.id, workspace_id)
        .await?
    {
        return Err(ApiError::forbidden("workspace access denied"));
    }

    Ok((auth, workspace_id))
}

pub(crate) async fn require_workspace_access<D>(
    req: &Request,
    ctx: &RouteContext<D>,
) -> Result<(WorkspacePrincipal, WorkspaceId), ApiError> {
    let token = session::authenticate(req, ctx).await?.token;
    let ws_raw = ctx
        .param("workspace_id")
        .ok_or_else(|| ApiError::bad_request("workspace_id", "missing workspace_id"))?;
    let workspace_id: WorkspaceId = ws_raw
        .parse()
        .map_err(|err| ApiError::bad_request("workspace_id", format!("{err}")))?;

    let token_hash = sha256_hex(&token).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let now = now_utc()?;

    if token.starts_with(API_KEY_TOKEN_PREFIX) {
        let (key, account) = store
            .find_api_key_by_token_hash(&token_hash)
            .await?
            .ok_or_else(|| ApiError::unauthorized("invalid or revoked API key"))?;
        if !key.is_active(now) {
            return Err(ApiError::unauthorized(
                "API key has expired or been revoked",
            ));
        }
        if key.workspace_id != workspace_id {
            return Err(ApiError::forbidden(
                "API key does not have access to this workspace",
            ));
        }
        if method_requires_write(&req.method()) && !key.scope.allows_write() {
            return Err(ApiError::forbidden(
                "read-only API key cannot perform write operations",
            ));
        }
        if !store
            .account_owns_workspace(account.id, workspace_id)
            .await?
        {
            return Err(ApiError::forbidden("workspace access denied"));
        }
        if should_touch_last_used(key.last_used_at, now) {
            let _ = store.touch_api_key_last_used(key.id, now).await;
        }
        return Ok((
            WorkspacePrincipal {
                account,
                api_key_scope: Some(key.scope),
            },
            workspace_id,
        ));
    }

    let (session, account) = store
        .find_session_by_token_hash(&token_hash)
        .await?
        .ok_or_else(|| ApiError::unauthorized("invalid or expired session"))?;
    if !session.is_active(now) {
        return Err(ApiError::unauthorized(
            "session has expired or been revoked",
        ));
    }
    if !store
        .account_owns_workspace(account.id, workspace_id)
        .await?
    {
        return Err(ApiError::forbidden("workspace access denied"));
    }

    Ok((
        WorkspacePrincipal {
            account,
            api_key_scope: None,
        },
        workspace_id,
    ))
}

fn method_requires_write(method: &Method) -> bool {
    !matches!(method, Method::Get | Method::Head | Method::Options)
}

fn should_touch_last_used(last_used_at: Option<Timestamp>, now: Timestamp) -> bool {
    let Some(last) = last_used_at else {
        return true;
    };
    let last_ms = last.as_offset_date_time().unix_timestamp_nanos() / 1_000_000;
    let now_ms = now.as_offset_date_time().unix_timestamp_nanos() / 1_000_000;
    now_ms.saturating_sub(last_ms) >= i128::from(LAST_USED_TOUCH_INTERVAL_MS)
}

/// One-time initial superuser bootstrap. Only succeeds when the database has
/// zero accounts; permanently returns 403 once any account exists.
pub(crate) async fn handle_bootstrap(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match bootstrap_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

/// Header that carries the bootstrap secret.
const BOOTSTRAP_TOKEN_HEADER: &str = "X-Bootstrap-Token";

/// Whether `provided` satisfies the configured bootstrap secret. An unset or empty secret
/// means the first account may be created by anyone (local development).
fn bootstrap_token_matches(expected: Option<&str>, provided: Option<&str>) -> bool {
    match expected {
        None | Some("") => true,
        Some(expected) => workspace_core::constant_time_eq(provided.unwrap_or_default(), expected),
    }
}

/// A public deployment sets the `BOOTSTRAP_TOKEN` secret so only its operator can claim the
/// first (superuser) account before anyone else does.
fn check_bootstrap_token(req: &Request, env: &worker::Env) -> Result<(), ApiError> {
    let expected = env
        .secret("BOOTSTRAP_TOKEN")
        .ok()
        .map(|secret| secret.to_string());
    let provided = req.headers().get(BOOTSTRAP_TOKEN_HEADER).ok().flatten();
    if bootstrap_token_matches(expected.as_deref(), provided.as_deref()) {
        Ok(())
    } else {
        Err(ApiError::forbidden("a valid bootstrap token is required"))
    }
}

async fn bootstrap_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    limits::enforce(ctx, &BOOTSTRAP_PER_IP, &limits::client_address(req)).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    if store.count_accounts().await? > 0 {
        return Err(ApiError::forbidden(
            "registration is closed; ask an administrator to create an account",
        ));
    }

    check_bootstrap_token(req, &ctx.env)?;

    let body: BootstrapBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;

    let email = Email::new(&body.email)?;
    let password = PasswordInput::new(body.password)?;
    let display_name =
        EntityName::new(&body.display_name).map_err(workspace_core::AuthValidationError::from)?;
    let device_name = EntityName::new(body.device_name.as_deref().unwrap_or(DEFAULT_DEVICE_NAME))
        .map_err(workspace_core::AuthValidationError::from)?;

    let now = now_utc()?;
    let expires_at = session_expiry(now)?;
    let account_id = AccountId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated account id"))?;
    let workspace_id = WorkspaceId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated workspace id"))?;
    let session_id = SessionId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated session id"))?;

    let (password_hash, password_salt) = hash_password(password.as_str()).await?;
    let default_ws_name = EntityName::new(DEFAULT_WORKSPACE_NAME)
        .map_err(|_| ApiError::internal("default workspace name invalid"))?;

    let record = AccountRecord {
        account: Account {
            id: account_id,
            email,
            display_name,
            role: AccountRole::Admin,
            created_at: now,
            updated_at: now,
        },
        password_hash,
        password_salt,
    };
    let default_workspace = Workspace::create(workspace_id, default_ws_name, now);
    let (account, workspace) = store
        .create_account_with_workspace(record, default_workspace)
        .await?;

    let token = generate_session_token()?;
    let token_hash = sha256_hex(&token).await?;
    let session = store
        .create_session(
            SessionInfo {
                id: session_id,
                account_id: account.id,
                device_name,
                created_at: now,
                expires_at,
                revoked_at: None,
            },
            &token_hash,
        )
        .await?;

    session_response(
        req,
        ctx,
        body.session_transport,
        token,
        account,
        session,
        vec![workspace],
        201,
    )
    .await
}

pub(crate) async fn handle_admin_list_accounts(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match admin_list_accounts_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn admin_list_accounts_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let _admin = require_admin(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let accounts = D1Store::new(&db).list_accounts().await?;
    Response::from_json(&AdminAccountsResponse { accounts })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_admin_create_account(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match admin_create_account_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn admin_create_account_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let _admin = require_admin(req, ctx).await?;
    let body: AdminCreateAccountBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;

    let email = Email::new(&body.email)?;
    let password = PasswordInput::new(body.password)?;
    let display_name =
        EntityName::new(&body.display_name).map_err(workspace_core::AuthValidationError::from)?;

    let now = now_utc()?;
    let account_id = AccountId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated account id"))?;
    let workspace_id = WorkspaceId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated workspace id"))?;
    let (password_hash, password_salt) = hash_password(password.as_str()).await?;
    let default_ws_name = EntityName::new(DEFAULT_WORKSPACE_NAME)
        .map_err(|_| ApiError::internal("default workspace name invalid"))?;

    let record = AccountRecord {
        account: Account {
            id: account_id,
            email,
            display_name,
            role: body.role,
            created_at: now,
            updated_at: now,
        },
        password_hash,
        password_salt,
    };
    let default_workspace = Workspace::create(workspace_id, default_ws_name, now);

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let (account, workspace) = D1Store::new(&db)
        .create_account_with_workspace(record, default_workspace)
        .await?;

    let resp = Response::from_json(&AdminCreatedAccountResponse { account, workspace })
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_login(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match login_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn login_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let body: LoginBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;

    let email =
        Email::new(&body.email).map_err(|_| ApiError::unauthorized("invalid email or password"))?;
    let device_name = EntityName::new(body.device_name.as_deref().unwrap_or(DEFAULT_DEVICE_NAME))
        .map_err(workspace_core::AuthValidationError::from)?;

    // Throttle by address, and by account once it has failed too often. Only
    // failures count against the account so a successful login never locks it.
    limits::enforce(ctx, &LOGIN_PER_IP, &limits::client_address(req)).await?;
    limits::ensure_not_blocked(ctx, &LOGIN_FAILURES_PER_ACCOUNT, email.as_str()).await?;

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);

    let Some(record) = store.find_account_by_email(&email).await? else {
        limits::record(ctx, &LOGIN_FAILURES_PER_ACCOUNT, email.as_str()).await?;
        return Err(ApiError::unauthorized("invalid email or password"));
    };

    let valid =
        verify_password(&body.password, &record.password_hash, &record.password_salt).await?;
    if !valid {
        limits::record(ctx, &LOGIN_FAILURES_PER_ACCOUNT, email.as_str()).await?;
        return Err(ApiError::unauthorized("invalid email or password"));
    }

    let now = now_utc()?;
    let expires_at = session_expiry(now)?;
    let session_id = SessionId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated session id"))?;
    let token = generate_session_token()?;
    let token_hash = sha256_hex(&token).await?;

    let session = store
        .create_session(
            SessionInfo {
                id: session_id,
                account_id: record.account.id,
                device_name,
                created_at: now,
                expires_at,
                revoked_at: None,
            },
            &token_hash,
        )
        .await?;
    let workspaces = store.list_workspaces_for_account(record.account.id).await?;

    session_response(
        req,
        ctx,
        body.session_transport,
        token,
        record.account,
        session,
        workspaces,
        200,
    )
    .await
}

/// Builds the login/bootstrap response, delivering the token in the body or in
/// an `HttpOnly` cookie (with the CSRF token in the body) as requested.
#[allow(clippy::too_many_arguments)]
async fn session_response(
    req: &Request,
    ctx: &RouteContext<()>,
    transport: SessionTransport,
    token: String,
    account: Account,
    session: SessionInfo,
    workspaces: Vec<Workspace>,
    status: u16,
) -> Result<Response, ApiError> {
    let (body_token, csrf_token) = match transport {
        SessionTransport::Token => (Some(token.clone()), None),
        SessionTransport::Cookie => (None, Some(session::csrf_token_for(&token).await?)),
    };
    let mut response = Response::from_json(&AuthResponse {
        account,
        session,
        workspaces,
        token: body_token,
        csrf_token,
    })
    .map_err(|_| ApiError::internal("response serialization failed"))?
    .with_status(status);
    if transport == SessionTransport::Cookie {
        session::set_session_cookie(&mut response, req, &ctx.env, &token, SESSION_TTL_MS / 1_000)?;
    }
    Ok(response)
}

pub(crate) async fn handle_logout(req: Request, ctx: RouteContext<()>) -> worker::Result<Response> {
    match logout_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn logout_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let auth = require_auth(req, ctx).await?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    store.revoke_session(auth.session.id, now).await?;
    let mut response = Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))?;
    if session::credentials(req)?.via_cookie {
        session::clear_session_cookie(&mut response, req, &ctx.env);
    }
    Ok(response)
}

#[derive(Serialize)]
struct SessionListEntry {
    id: SessionId,
    device_name: String,
    created_at: Timestamp,
    expires_at: Timestamp,
    /// The session making this request.
    current: bool,
}

#[derive(Serialize)]
struct SessionListResponse {
    sessions: Vec<SessionListEntry>,
}

pub(crate) async fn handle_list_sessions(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match list_sessions_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

/// Lists the signed-in account's active sessions (never their tokens).
async fn list_sessions_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let auth = require_auth(req, ctx).await?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let sessions = D1Store::new(&db)
        .list_active_sessions(auth.account.id, now)
        .await?
        .into_iter()
        .map(|session| SessionListEntry {
            current: session.id == auth.session.id,
            id: session.id,
            device_name: session.device_name.to_string(),
            created_at: session.created_at,
            expires_at: session.expires_at,
        })
        .collect();
    Response::from_json(&SessionListResponse { sessions })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_revoke_session(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match revoke_session_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

/// Signs one of the account's sessions out. Revoking the current session also clears the
/// cookie, exactly like logout; sessions of other accounts answer 404.
async fn revoke_session_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let auth = require_auth(req, ctx).await?;
    let session_id: SessionId = ctx
        .param("session_id")
        .ok_or_else(|| ApiError::bad_request("session_id", "missing session_id"))?
        .parse()
        .map_err(|err| ApiError::bad_request("session_id", format!("{err}")))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let revoked = D1Store::new(&db)
        .revoke_account_session(auth.account.id, session_id, now)
        .await?;
    if !revoked {
        return Err(ApiError::not_found("session"));
    }
    let mut response = Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))?;
    if session_id == auth.session.id && session::credentials(req)?.via_cookie {
        session::clear_session_cookie(&mut response, req, &ctx.env);
    }
    Ok(response)
}

pub(crate) async fn handle_change_password(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match change_password_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

/// Changes the signed-in account's password after re-checking the current one.
/// Requires a session (API keys cannot change passwords). Other sessions are
/// revoked; wrong current passwords count toward the per-account login throttle.
async fn change_password_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let auth = require_auth(req, ctx).await?;
    let body: ChangePasswordBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let new_password = PasswordInput::new(body.new_password)?;
    if new_password.as_str() == body.current_password {
        return Err(workspace_core::AuthValidationError::PasswordUnchanged.into());
    }

    let subject = auth.account.email.as_str().to_owned();
    limits::ensure_not_blocked(ctx, &LOGIN_FAILURES_PER_ACCOUNT, &subject).await?;

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let record = store
        .find_account_by_email(&auth.account.email)
        .await?
        .ok_or_else(|| ApiError::unauthorized("invalid or expired session"))?;
    if !verify_password(
        &body.current_password,
        &record.password_hash,
        &record.password_salt,
    )
    .await?
    {
        limits::record(ctx, &LOGIN_FAILURES_PER_ACCOUNT, &subject).await?;
        return Err(ApiError::forbidden("current password is incorrect"));
    }

    let (password_hash, password_salt) = hash_password(new_password.as_str()).await?;
    let revoked_sessions = store
        .change_password(
            auth.account.id,
            &password_hash,
            &password_salt,
            auth.session.id,
            now_utc()?,
        )
        .await?;
    Response::from_json(&ChangePasswordResponse { revoked_sessions })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_me(req: Request, ctx: RouteContext<()>) -> worker::Result<Response> {
    match me_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn me_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let auth = require_auth(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let workspaces = store.list_workspaces_for_account(auth.account.id).await?;
    let creds = session::credentials(req)?;
    let csrf_token = if creds.via_cookie {
        Some(session::csrf_token_for(&creds.token).await?)
    } else {
        None
    };
    Response::from_json(&MeResponse {
        account: auth.account,
        session: auth.session,
        workspaces,
        csrf_token,
    })
    .map_err(|_| ApiError::internal("response serialization failed"))
}

fn session_expiry(now: Timestamp) -> Result<Timestamp, ApiError> {
    let millis = (now.as_offset_date_time().unix_timestamp_nanos() / 1_000_000) as i64;
    Timestamp::from_unix_millis(millis.saturating_add(SESSION_TTL_MS))
        .map_err(|_| ApiError::internal("failed to compute session expiry"))
}

pub(crate) async fn handle_list_api_keys(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match list_api_keys_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn list_api_keys_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (auth, workspace_id) = require_session_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let api_keys = D1Store::new(&db)
        .list_api_keys_for_workspace(auth.account.id, workspace_id)
        .await?;
    Response::from_json(&ApiKeysListResponse { api_keys })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_create_api_key(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_api_key_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_api_key_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (auth, workspace_id) = require_session_workspace_access(req, ctx).await?;
    let draft: ApiKeyDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let name = EntityName::new(&draft.name)
        .map_err(|err| ApiError::bad_request("name", format!("{err}")))?;
    let now = now_utc()?;
    let key_id = ApiKeyId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("generated API key id invalid"))?;
    let (token, key_prefix) = generate_api_key_token()?;
    let token_hash = sha256_hex(&token).await?;

    let key = ApiKeyInfo {
        id: key_id,
        account_id: auth.account.id,
        workspace_id,
        name,
        key_prefix,
        scope: draft.scope,
        last_used_at: None,
        expires_at: None,
        revoked_at: None,
        created_at: now,
    };

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let created = D1Store::new(&db).create_api_key(key, &token_hash).await?;

    let resp = Response::from_json(&CreateApiKeyResponse {
        api_key: created,
        token,
    })
    .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_revoke_api_key(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match revoke_api_key_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn revoke_api_key_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (auth, workspace_id) = require_session_workspace_access(req, ctx).await?;
    let key_id: ApiKeyId = parse_param_id(ctx, "key_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    D1Store::new(&db)
        .revoke_api_key(auth.account.id, workspace_id, key_id, now)
        .await?;
    Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bootstrap_token_is_required_only_when_configured() {
        assert!(bootstrap_token_matches(None, None));
        assert!(bootstrap_token_matches(Some(""), None));
        assert!(bootstrap_token_matches(Some("s3cret"), Some("s3cret")));
        assert!(!bootstrap_token_matches(Some("s3cret"), None));
        assert!(!bootstrap_token_matches(Some("s3cret"), Some("S3cret")));
        assert!(!bootstrap_token_matches(Some("s3cret"), Some("")));
    }

    #[test]
    fn method_write_classification_blocks_mutating_methods() {
        assert!(!method_requires_write(&Method::Get));
        assert!(!method_requires_write(&Method::Head));
        assert!(!method_requires_write(&Method::Options));
        assert!(method_requires_write(&Method::Post));
        assert!(method_requires_write(&Method::Patch));
        assert!(method_requires_write(&Method::Put));
        assert!(method_requires_write(&Method::Delete));
    }

    #[test]
    fn last_used_touch_throttles_frequent_updates() {
        let t0 = "2026-12-17T12:00:00Z".parse::<Timestamp>().unwrap();
        let t30 = "2026-12-17T12:00:30Z".parse::<Timestamp>().unwrap();
        let t60 = "2026-12-17T12:01:00Z".parse::<Timestamp>().unwrap();
        assert!(should_touch_last_used(None, t0));
        assert!(!should_touch_last_used(Some(t0), t30));
        assert!(should_touch_last_used(Some(t0), t60));
    }
}
