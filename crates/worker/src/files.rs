use serde::{Deserialize, Serialize};
use worker::{FormEntry, Headers, HttpMetadata, Request, Response, RouteContext};
use workspace_core::{
    FileAttachedNoteDraft, FileFolderDraft, FileFolderId, FileId, FileNoteId, FileRecord,
    FileUpdate, FilesRepository, MAX_UPLOAD_BYTES, NewFileRecord, NoteId, UPLOADS_PER_WORKSPACE,
};
use workspace_storage_d1::D1Store;

use crate::auth::require_workspace_access;
use crate::crypto::{new_uuid_v7, now_utc, sha256_bytes_hex};
use crate::http_err::ApiError;
use crate::limits;
use crate::notes::{deserialize_double_option, parse_param_id};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileFolderPatchBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    parent_id: Option<Option<FileFolderId>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ToggleFileNoteLinkBody {
    note_id: NoteId,
}

#[derive(Serialize)]
struct LinkedNotesResponse {
    linked_note_ids: Vec<NoteId>,
}

#[derive(Serialize)]
struct EmptyFileTrashResponse {
    deleted: usize,
}

fn sanitize_filename_for_header(name: &str) -> String {
    name.chars()
        .map(|c| match c {
            '"' | '\\' | '\r' | '\n' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect()
}

pub(crate) async fn stream_r2_file(
    req: &Request,
    ctx: &RouteContext<()>,
    record: FileRecord,
) -> Result<Response, ApiError> {
    let bucket = ctx
        .env
        .bucket("FILES")
        .map_err(|_| ApiError::internal("R2 bucket binding missing"))?;
    let object = bucket
        .get(&record.r2_key)
        .execute()
        .await
        .map_err(|e| ApiError::internal("R2 read failed").with_detail(e.to_string()))?
        .ok_or_else(|| ApiError::not_found("file_content"))?;

    let body = object
        .body()
        .ok_or_else(|| ApiError::internal("R2 object has no body"))?
        .response_body()
        .map_err(|_| ApiError::internal("failed to stream R2 body"))?;

    let force_download = req
        .url()
        .ok()
        .and_then(|u| {
            u.query_pairs()
                .find(|(k, _)| k == "download")
                .map(|(_, v)| v == "1" || v == "true")
        })
        .unwrap_or(false);

    // Never serve active HTML/SVG documents with un-sandboxed inline scripts.
    let safe_name = sanitize_filename_for_header(record.file.name.as_str());
    let disposition = if force_download
        || record.file.mime_type == "text/html"
        || record.file.mime_type == "application/xhtml+xml"
    {
        format!("attachment; filename=\"{safe_name}\"")
    } else {
        format!("inline; filename=\"{safe_name}\"")
    };

    let headers = Headers::new();
    let _ = headers.set("Content-Type", &record.file.mime_type);
    let _ = headers.set("Content-Disposition", &disposition);
    let _ = headers.set("Content-Length", &record.file.size_bytes.to_string());
    let _ = headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
    let _ = headers.set("Cache-Control", "private, max-age=60");

    Response::from_body(body)
        .map(|r| r.with_headers(headers))
        .map_err(|_| ApiError::internal("response creation failed"))
}

trait ApiErrorExt {
    fn with_detail(self, detail: String) -> Self;
}

impl ApiErrorExt for ApiError {
    fn with_detail(mut self, detail: String) -> Self {
        if let Some(obj) = self.body.as_object_mut() {
            obj.insert("message".into(), serde_json::Value::String(detail));
        }
        self
    }
}

pub(crate) async fn handle_files_snapshot(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match files_snapshot_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn files_snapshot_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let snapshot = D1Store::new(&db).files_snapshot(workspace_id).await?;
    Response::from_json(&snapshot).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_create_file_folder(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_file_folder_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_file_folder_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let draft: FileFolderDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id = FileFolderId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated folder id"))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let folder = D1Store::new(&db)
        .create_file_folder(workspace_id, id, draft, now)
        .await?;
    let resp = Response::from_json(&folder)
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_patch_file_folder(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_file_folder_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_file_folder_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let folder_id: FileFolderId = parse_param_id(ctx, "folder_id")?;
    let body: FileFolderPatchBody = req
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
                .rename_file_folder(workspace_id, folder_id, &name, now)
                .await?,
        );
    }
    if let Some(parent_id) = body.parent_id {
        folder = Some(
            store
                .move_file_folder(workspace_id, folder_id, parent_id, now)
                .await?,
        );
    }

    let folder = folder.ok_or_else(|| ApiError::not_found("file_folder"))?;
    Response::from_json(&folder).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_delete_file_folder(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_file_folder_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_file_folder_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let folder_id: FileFolderId = parse_param_id(ctx, "folder_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let outcome = D1Store::new(&db)
        .delete_file_folder(workspace_id, folder_id, now)
        .await?;

    Response::from_json(&outcome).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_upload_file(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match upload_file_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn upload_file_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let form = req
        .form_data()
        .await
        .map_err(|err| ApiError::bad_request("body", format!("invalid multipart form: {err}")))?;

    let uploaded = match form.get("file") {
        Some(FormEntry::File(file)) => file,
        _ => return Err(ApiError::bad_request("file", "missing uploaded file")),
    };

    let folder_id: Option<FileFolderId> = match form.get_field("folder_id") {
        Some(raw) if !raw.trim().is_empty() => Some(
            raw.trim()
                .parse()
                .map_err(|e| ApiError::bad_request("folder_id", format!("{e}")))?,
        ),
        _ => None,
    };

    let bytes = uploaded
        .bytes()
        .await
        .map_err(|err| ApiError::bad_request("file", format!("failed to read upload: {err}")))?;
    let size_bytes = bytes.len() as u64;
    if size_bytes > MAX_UPLOAD_BYTES {
        return Err(ApiError::bad_request(
            "file",
            format!("file exceeds maximum upload limit ({MAX_UPLOAD_BYTES} bytes)"),
        ));
    }

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);

    limits::enforce(ctx, &UPLOADS_PER_WORKSPACE, &workspace_id.to_string()).await?;
    limits::ensure_file_quota(&store, workspace_id, size_bytes).await?;

    if let Some(fid) = folder_id {
        store.ensure_file_folder_exists(workspace_id, fid).await?;
    }

    let file_id =
        FileId::new(new_uuid_v7()?).map_err(|_| ApiError::internal("invalid generated file id"))?;
    let now = now_utc()?;
    let sha256 = sha256_bytes_hex(&bytes).await?;
    let r2_key = format!("workspaces/{workspace_id}/files/{file_id}");
    let raw_name = uploaded.name();
    let raw_mime = uploaded.type_();

    let new_record = NewFileRecord::build(
        file_id,
        workspace_id,
        folder_id,
        &raw_name,
        &raw_mime,
        size_bytes,
        sha256,
        r2_key.clone(),
        now,
    )?;

    let bucket = ctx
        .env
        .bucket("FILES")
        .map_err(|_| ApiError::internal("R2 bucket binding missing"))?;
    bucket
        .put(&r2_key, bytes)
        .http_metadata(HttpMetadata {
            content_type: Some(new_record.mime_type.clone()),
            ..Default::default()
        })
        .execute()
        .await
        .map_err(|e| ApiError::internal("R2 upload failed").with_detail(e.to_string()))?;

    let asset = match store.insert_file(new_record).await {
        Ok(asset) => asset,
        Err(err) => {
            let _ = bucket.delete(&r2_key).await;
            return Err(err.into());
        }
    };

    let resp = Response::from_json(&asset)
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_patch_file(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_file_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_file_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let patch: FileUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    if patch.name.is_none() && patch.folder_id.is_none() && patch.favorite.is_none() {
        return Err(ApiError::bad_request(
            "body",
            "provide at least one of name, folder_id, or favorite",
        ));
    }
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let updated = D1Store::new(&db)
        .update_file(workspace_id, file_id, patch, now)
        .await?;
    Response::from_json(&updated).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_archive_file(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match archive_file_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn archive_file_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let file = D1Store::new(&db)
        .archive_file(workspace_id, file_id, now)
        .await?;
    Response::from_json(&file).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_unarchive_file(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match unarchive_file_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn unarchive_file_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let file = D1Store::new(&db)
        .unarchive_file(workspace_id, file_id, now)
        .await?;
    Response::from_json(&file).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_trash_file(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match trash_file_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn trash_file_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let file = D1Store::new(&db)
        .trash_file(workspace_id, file_id, now)
        .await?;
    Response::from_json(&file).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_restore_file(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match restore_file_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn restore_file_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let file = D1Store::new(&db)
        .restore_file(workspace_id, file_id, now)
        .await?;
    Response::from_json(&file).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_delete_file_permanent(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_file_permanent_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_file_permanent_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let r2_key = D1Store::new(&db)
        .permanently_delete_file(workspace_id, file_id)
        .await?;
    if let Ok(bucket) = ctx.env.bucket("FILES") {
        let _ = bucket.delete(&r2_key).await;
    }
    Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))
}

pub(crate) async fn handle_empty_file_trash(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match empty_file_trash_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn empty_file_trash_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let r2_keys = D1Store::new(&db).empty_file_trash(workspace_id).await?;
    let deleted = r2_keys.len();
    if !r2_keys.is_empty()
        && let Ok(bucket) = ctx.env.bucket("FILES")
    {
        for chunk in r2_keys.chunks(1000) {
            let keys: Vec<&str> = chunk.iter().map(String::as_str).collect();
            let _ = bucket.delete_multiple(keys).await;
        }
    }
    Response::from_json(&EmptyFileTrashResponse { deleted })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_get_file_content(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match get_file_content_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn get_file_content_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let record = D1Store::new(&db)
        .get_file_record(workspace_id, file_id)
        .await?
        .ok_or_else(|| ApiError::not_found("file"))?;

    stream_r2_file(req, ctx, record).await
}

pub(crate) async fn handle_toggle_file_note_link(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match toggle_file_note_link_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn toggle_file_note_link_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let body: ToggleFileNoteLinkBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let linked_note_ids = D1Store::new(&db)
        .toggle_file_note_link(workspace_id, file_id, body.note_id, now)
        .await?;
    Response::from_json(&LinkedNotesResponse { linked_note_ids })
        .map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_add_file_note(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match add_file_note_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn add_file_note_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let draft: FileAttachedNoteDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let note_id = FileNoteId::new(new_uuid_v7()?)
        .map_err(|_| ApiError::internal("invalid generated note id"))?;
    let now = now_utc()?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let note = D1Store::new(&db)
        .add_file_attached_note(workspace_id, file_id, note_id, draft, now)
        .await?;
    let resp = Response::from_json(&note)
        .map_err(|_| ApiError::internal("response serialization failed"))?;
    Ok(resp.with_status(201))
}

pub(crate) async fn handle_delete_file_note(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_file_note_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_file_note_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let file_id: FileId = parse_param_id(ctx, "file_id")?;
    let note_id: FileNoteId = parse_param_id(ctx, "note_id")?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    D1Store::new(&db)
        .delete_file_attached_note(workspace_id, file_id, note_id)
        .await?;
    Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))
}
