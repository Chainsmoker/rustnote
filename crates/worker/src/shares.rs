use serde::{Deserialize, Serialize};
use worker::{Request, Response, RouteContext};
use workspace_core::{
    FileFolderId, FileId, FilesRepository, FolderShare, FolderShareId, FolderShareRecord,
    PublicShareResponse, SHARE_UNLOCK_PER_IP, ShareGrantId, SharePassword, Timestamp,
};
use workspace_storage_d1::D1Store;

use crate::auth::require_workspace_access;
use crate::crypto::{
    generate_session_token, generate_share_token, hash_password, new_uuid_v7, now_utc, sha256_hex,
    verify_password,
};
use crate::files::stream_r2_file;
use crate::http_err::ApiError;
use crate::limits;
use crate::notes::{deserialize_double_option, parse_param_id};

const SHARE_GRANT_TTL_MS: i64 = 2 * 60 * 60 * 1_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateShareBody {
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    expires_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateShareBody {
    #[serde(default, deserialize_with = "deserialize_double_option")]
    password: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    expires_at: Option<Option<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UnlockShareBody {
    password: String,
}

#[derive(Serialize)]
struct FolderSharesResponse {
    shares: Vec<FolderShare>,
}

fn parse_optional_expiry(raw: Option<&str>, now: Timestamp) -> Result<Option<Timestamp>, ApiError> {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let ts: Timestamp = s
        .parse()
        .map_err(|e| ApiError::bad_request("expires_at", format!("{e}")))?;
    if ts <= now {
        return Err(ApiError::bad_request(
            "expires_at",
            "expiration must be in the future",
        ));
    }
    Ok(Some(ts))
}

fn extract_share_grant(req: &Request) -> Option<String> {
    if let Ok(Some(header)) = req.headers().get("X-Share-Grant") {
        let trimmed = header.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_owned());
        }
    }
    req.url().ok().and_then(|url| {
        url.query_pairs()
            .find(|(k, _)| k == "grant")
            .map(|(_, v)| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    })
}

async fn resolve_active_share(
    store: &D1Store<'_>,
    ctx: &RouteContext<()>,
    now: Timestamp,
) -> Result<FolderShareRecord, ApiError> {
    let token = ctx
        .param("token")
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .ok_or_else(|| ApiError::not_found("share"))?;

    let record = store
        .find_share_by_token(token)
        .await?
        .ok_or_else(|| ApiError::not_found("share"))?;

    if !record.share.is_active(now) {
        return Err(ApiError::not_found("share"));
    }

    Ok(record)
}

async fn authorize_share_access(
    req: &Request,
    store: &D1Store<'_>,
    record: &FolderShareRecord,
    now: Timestamp,
) -> Result<bool, ApiError> {
    if !record.share.has_password {
        return Ok(true);
    }
    let Some(grant) = extract_share_grant(req) else {
        return Ok(false);
    };
    let grant_hash = sha256_hex(&grant).await?;
    Ok(store
        .has_valid_share_grant(record.share.id, &grant_hash, now)
        .await?)
}

pub(crate) async fn handle_list_folder_shares(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match list_folder_shares_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn list_folder_shares_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let folder_id: FileFolderId = parse_param_id(ctx, "folder_id")?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let shares = D1Store::new(&db)
        .list_folder_shares(workspace_id, folder_id)
        .await?;
    Response::from_json(&FolderSharesResponse { shares })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_create_folder_share(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_folder_share_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_folder_share_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let folder_id: FileFolderId = parse_param_id(ctx, "folder_id")?;
    let body: CreateShareBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;

    let now = now_utc()?;
    let expires_at = parse_optional_expiry(body.expires_at.as_deref(), now)?;

    let (password_hash, password_salt) = match body.password {
        Some(raw) if !raw.is_empty() => {
            let pwd = SharePassword::new(raw)?;
            let (hash, salt) = hash_password(pwd.as_str()).await?;
            (Some(hash), Some(salt))
        }
        _ => (None, None),
    };

    let share_id = FolderShareId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated share id"))?;
    let token = generate_share_token()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let share = D1Store::new(&db)
        .create_folder_share(
            workspace_id,
            folder_id,
            share_id,
            token,
            password_hash,
            password_salt,
            expires_at,
            now,
        )
        .await?;

    let resp = Response::from_json(&share)
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_patch_folder_share(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_folder_share_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_folder_share_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let share_id: FolderShareId = parse_param_id(ctx, "share_id")?;
    let body: UpdateShareBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;

    if body.password.is_none() && body.expires_at.is_none() {
        return Err(ApiError::bad_request(
            "body",
            "provide at least one of password or expires_at",
        ));
    }

    let now = now_utc()?;
    let password_update = match body.password {
        None => None,
        Some(None) => Some(None),
        Some(Some(raw)) if raw.is_empty() => Some(None),
        Some(Some(raw)) => {
            let pwd = SharePassword::new(raw)?;
            Some(Some(hash_password(pwd.as_str()).await?))
        }
    };

    let expires_update = match body.expires_at {
        None => None,
        Some(opt_str) => Some(parse_optional_expiry(opt_str.as_deref(), now)?),
    };

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let share = D1Store::new(&db)
        .update_folder_share(workspace_id, share_id, password_update, expires_update, now)
        .await?;

    Response::from_json(&share).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_delete_folder_share(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_folder_share_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_folder_share_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let share_id: FolderShareId = parse_param_id(ctx, "share_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    D1Store::new(&db)
        .revoke_folder_share(workspace_id, share_id, now)
        .await?;
    Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))
}

pub(crate) async fn handle_get_public_share(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match get_public_share_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn get_public_share_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let record = resolve_active_share(&store, ctx, now).await?;
    let (root_folder, folders, files) = store
        .get_shared_folder_tree(record.share.workspace_id, record.share.folder_id)
        .await?;

    let authorized = authorize_share_access(req, &store, &record, now).await?;
    let payload = if authorized {
        PublicShareResponse::Unlocked {
            root_folder,
            folders,
            files,
            expires_at: record.share.expires_at,
            grant_token: None,
        }
    } else {
        PublicShareResponse::PasswordRequired {
            folder_name: root_folder.name,
            expires_at: record.share.expires_at,
        }
    };

    Response::from_json(&payload).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_unlock_public_share(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match unlock_public_share_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn unlock_public_share_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let record = resolve_active_share(&store, ctx, now).await?;

    let body: UnlockShareBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;

    let grant_token = if record.share.has_password {
        // Password guesses are throttled per client address and share link.
        let token = ctx.param("token").map_or("", |t| t.trim());
        let subject = format!("{}|{token}", limits::client_address(req));
        limits::enforce(ctx, &SHARE_UNLOCK_PER_IP, &subject).await?;
        let (Some(hash), Some(salt)) = (
            record.password_hash.as_deref(),
            record.password_salt.as_deref(),
        ) else {
            return Err(ApiError::internal("corrupt password credentials on share"));
        };
        let valid = verify_password(&body.password, hash, salt).await?;
        if !valid {
            return Err(ApiError::unauthorized("incorrect share password"));
        }

        let grant_id = ShareGrantId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("invalid generated grant id"))?;
        let token = generate_session_token()?;
        let token_hash = sha256_hex(&token).await?;
        let millis = (now.as_offset_date_time().unix_timestamp_nanos() / 1_000_000) as i64;
        let grant_expiry =
            Timestamp::from_unix_millis(millis.saturating_add(SHARE_GRANT_TTL_MS))
                .map_err(|_| ApiError::internal("failed to compute share grant expiry"))?;
        store
            .create_share_grant(grant_id, record.share.id, &token_hash, now, grant_expiry)
            .await?;
        Some(token)
    } else {
        None
    };

    let (root_folder, folders, files) = store
        .get_shared_folder_tree(record.share.workspace_id, record.share.folder_id)
        .await?;

    Response::from_json(&PublicShareResponse::Unlocked {
        root_folder,
        folders,
        files,
        expires_at: record.share.expires_at,
        grant_token,
    })
    .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_get_shared_file_content(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match get_shared_file_content_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn get_shared_file_content_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let record = resolve_active_share(&store, ctx, now).await?;
    if !authorize_share_access(req, &store, &record, now).await? {
        return Err(ApiError::unauthorized("share password required"));
    }

    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let file_record = store
        .get_shared_file_record(record.share.workspace_id, record.share.folder_id, file_id)
        .await?
        .ok_or_else(|| ApiError::not_found("file"))?;

    stream_r2_file(req, ctx, file_record).await
}
