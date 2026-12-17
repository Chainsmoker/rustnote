use serde::{Deserialize, Deserializer, Serialize};
use worker::{Request, Response, RouteContext};
use workspace_core::{
    FolderDraft, FolderId, NoteDraft, NoteId, NoteListQuery, NoteSearchQuery, NoteUpdate,
    NotesRepository, ProjectId,
};
use workspace_storage_d1::D1Store;

use crate::auth::require_workspace_access;
use crate::crypto::{new_uuid_v7, now_utc};
use crate::http_err::ApiError;

pub(crate) fn deserialize_double_option<'de, T, D>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FolderPatchBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    parent_id: Option<Option<FolderId>>,
}

#[derive(Serialize)]
struct EmptyTrashResponse {
    deleted: usize,
}

pub(crate) fn parse_param_id<T>(ctx: &RouteContext<()>, key: &'static str) -> Result<T, ApiError>
where
    T: std::str::FromStr,
    T::Err: std::fmt::Display,
{
    let raw = ctx
        .param(key)
        .ok_or_else(|| ApiError::bad_request(key, format!("missing {key}")))?;
    raw.parse::<T>()
        .map_err(|err| ApiError::bad_request(key, err.to_string()))
}

pub(crate) async fn handle_notes_snapshot(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match snapshot_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn snapshot_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let snapshot = D1Store::new(&db).notes_snapshot(workspace_id).await?;
    Response::from_json(&snapshot).map_err(|_| ApiError::internal("response serialization failed"))
}

/// Reads `q`, `limit` and `include_archived` from the query string.
fn parse_note_search_query(req: &Request) -> Result<NoteSearchQuery, ApiError> {
    let url = req
        .url()
        .map_err(|_| ApiError::bad_request("url", "invalid request url"))?;
    let mut text = None;
    let mut limit = None;
    let mut include_archived = false;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "q" => text = Some(value.into_owned()),
            "limit" => {
                limit = Some(
                    value
                        .trim()
                        .parse::<usize>()
                        .map_err(|_| ApiError::bad_request("limit", "limit must be a number"))?,
                );
            }
            "include_archived" => {
                include_archived = matches!(value.as_ref(), "1" | "true");
            }
            _ => {}
        }
    }
    NoteSearchQuery::new(text.as_deref().unwrap_or(""), limit, include_archived)
        .map_err(|err| ApiError::bad_request(err.field(), err.to_string()))
}

pub(crate) async fn handle_search_notes(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match search_notes_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn search_notes_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let query = parse_note_search_query(req)?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let results = D1Store::new(&db).search_notes(workspace_id, &query).await?;
    Response::from_json(&results).map_err(|_| ApiError::internal("response serialization failed"))
}

/// Reads `folder_id`, `project_id`, `favorites_only`, `include_archived`, `limit`.
fn parse_note_list_query(req: &Request) -> Result<NoteListQuery, ApiError> {
    let url = req
        .url()
        .map_err(|_| ApiError::bad_request("url", "invalid request url"))?;
    let mut folder_id = None;
    let mut project_id = None;
    let mut favorites_only = false;
    let mut include_archived = false;
    let mut limit = None;
    for (key, value) in url.query_pairs() {
        let value = value.trim();
        match key.as_ref() {
            "folder_id" if !value.is_empty() => {
                folder_id = Some(
                    value
                        .parse::<FolderId>()
                        .map_err(|err| ApiError::bad_request("folder_id", err.to_string()))?,
                );
            }
            "project_id" if !value.is_empty() => {
                project_id = Some(
                    value
                        .parse::<ProjectId>()
                        .map_err(|err| ApiError::bad_request("project_id", err.to_string()))?,
                );
            }
            "favorites_only" => favorites_only = matches!(value, "1" | "true"),
            "include_archived" => include_archived = matches!(value, "1" | "true"),
            "limit" => {
                limit = Some(
                    value
                        .parse::<usize>()
                        .map_err(|_| ApiError::bad_request("limit", "limit must be a number"))?,
                );
            }
            _ => {}
        }
    }
    NoteListQuery::new(
        folder_id,
        project_id,
        favorites_only,
        include_archived,
        limit,
    )
    .map_err(|err| ApiError::bad_request("limit", err.to_string()))
}

pub(crate) async fn handle_list_notes(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match list_notes_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn list_notes_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let query = parse_note_list_query(req)?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let list = D1Store::new(&db).list_notes(workspace_id, &query).await?;
    Response::from_json(&list).map_err(|_| ApiError::internal("response serialization failed"))
}

#[derive(Serialize)]
struct FoldersResponse {
    folders: Vec<workspace_core::Folder>,
}

pub(crate) async fn handle_list_folders(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match list_folders_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn list_folders_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let folders = D1Store::new(&db).list_folders(workspace_id).await?;
    Response::from_json(&FoldersResponse { folders })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_create_folder(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_folder_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_folder_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let draft: FolderDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id = FolderId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated folder id"))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let folder = D1Store::new(&db)
        .create_folder(workspace_id, id, draft, now)
        .await?;
    let resp = Response::from_json(&folder)
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_patch_folder(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_folder_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_folder_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let folder_id: FolderId = parse_param_id(ctx, "folder_id")?;
    let body: FolderPatchBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    if body.name.is_none() && body.parent_id.is_none() {
        return Err(ApiError::bad_request(
            "body",
            "provide at least one of name or parent_id",
        ));
    }
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);

    let mut folder = None;
    if let Some(name) = body.name {
        folder = Some(
            store
                .rename_folder(workspace_id, folder_id, &name, now)
                .await?,
        );
    }
    if let Some(parent_id) = body.parent_id {
        folder = Some(
            store
                .move_folder(workspace_id, folder_id, parent_id, now)
                .await?,
        );
    }

    let folder = folder.ok_or_else(|| ApiError::not_found("folder"))?;
    Response::from_json(&folder).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_delete_folder(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_folder_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_folder_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let folder_id: FolderId = parse_param_id(ctx, "folder_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let outcome = D1Store::new(&db)
        .delete_folder(workspace_id, folder_id, now)
        .await?;
    Response::from_json(&outcome).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_create_note(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_note_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_note_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let draft: NoteDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id =
        NoteId::new(new_uuid_v7()?).map_err(|_| ApiError::internal("invalid generated note id"))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .create_note(workspace_id, id, draft, now)
        .await?;
    let resp = Response::from_json(&note)
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_get_note(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match get_note_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn get_note_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .get_note(workspace_id, note_id)
        .await?
        .ok_or_else(|| ApiError::not_found("note"))?;
    Response::from_json(&note).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_patch_note(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_note_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_note_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let patch: NoteUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .update_note(workspace_id, note_id, patch, now)
        .await?;
    Response::from_json(&note).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_archive_note(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match archive_note_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn archive_note_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .archive_note(workspace_id, note_id, now)
        .await?;
    Response::from_json(&note).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_unarchive_note(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match unarchive_note_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn unarchive_note_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .unarchive_note(workspace_id, note_id, now)
        .await?;
    Response::from_json(&note).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_trash_note(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match trash_note_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn trash_note_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .trash_note(workspace_id, note_id, now)
        .await?;
    Response::from_json(&note).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_restore_note(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match restore_note_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn restore_note_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .restore_note(workspace_id, note_id, now)
        .await?;
    Response::from_json(&note).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_delete_note_permanent(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_note_permanent_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_note_permanent_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let note_id: NoteId = parse_param_id(ctx, "note_id")?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    D1Store::new(&db)
        .permanently_delete_note(workspace_id, note_id)
        .await?;
    Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))
}

pub(crate) async fn handle_empty_trash(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match empty_trash_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn empty_trash_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let deleted = D1Store::new(&db).empty_trash(workspace_id).await?;
    Response::from_json(&EmptyTrashResponse { deleted })
        .map_err(|_| ApiError::internal("response serialization failed"))
}
