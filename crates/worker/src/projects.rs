use serde::{Deserialize, Serialize};
use worker::{D1Database, Request, Response, RouteContext};
use workspace_core::{
    BoardColumn, BoardColumnDraft, BoardColumnId, BoardColumnUpdate, FileId, MilestoneDraft,
    MilestoneId, MilestoneUpdate, NoteId, ProjectDetails, ProjectDraft, ProjectId,
    ProjectListFilter, ProjectStatus, ProjectUpdate, ProjectsRepository, SubtaskDraft, SubtaskId,
    SubtaskUpdate, TaskDraft, TaskId,
};
use workspace_storage_d1::D1Store;

use crate::auth::require_workspace_access;
use crate::crypto::{new_uuid_v7, now_utc};
use crate::http_err::ApiError;
use crate::notes::parse_param_id;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReorderColumnsBody {
    column_ids: Vec<BoardColumnId>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MoveTaskBody {
    column_id: BoardColumnId,
    #[serde(default)]
    before_task_id: Option<TaskId>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ToggleProjectNoteLinkBody {
    note_id: NoteId,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ToggleProjectFileLinkBody {
    file_id: FileId,
}

#[derive(Serialize)]
struct ProjectsListResponse {
    projects: Vec<ProjectDetails>,
}

#[derive(Serialize)]
struct ReorderColumnsResponse {
    columns: Vec<BoardColumn>,
}

#[derive(Serialize)]
struct EmptyProjectTrashResponse {
    deleted: usize,
}

#[derive(Serialize)]
struct LinkedNotesResponse {
    linked_note_ids: Vec<NoteId>,
}

#[derive(Serialize)]
struct LinkedFilesResponse {
    linked_file_ids: Vec<FileId>,
}

fn d1_db(ctx: &RouteContext<()>) -> Result<D1Database, ApiError> {
    ctx.env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))
}

fn json_ok<T: Serialize>(value: &T) -> Result<Response, ApiError> {
    Response::from_json(value).map_err(|_| ApiError::internal("response serialization failed"))
}

fn json_created<T: Serialize>(value: &T) -> Result<Response, ApiError> {
    Ok(json_ok(value)?.with_status(201))
}

fn empty_no_content() -> Result<Response, ApiError> {
    Response::empty()
        .map(|r| r.with_status(204))
        .map_err(|_| ApiError::internal("response creation failed"))
}

fn new_typed_id<T>(label: &'static str) -> Result<T, ApiError>
where
    T: TryFrom<uuid::Uuid>,
{
    T::try_from(new_uuid_v7()?).map_err(|_| ApiError::internal(label))
}

fn parse_project_list_filter(req: &Request) -> Result<ProjectListFilter, ApiError> {
    let url = req
        .url()
        .map_err(|_| ApiError::bad_request("url", "invalid request url"))?;
    let mut filter = ProjectListFilter::default();

    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "include_archived" => {
                filter.include_archived = matches!(value.as_ref(), "1" | "true");
            }
            "status" if !value.trim().is_empty() => {
                let status = value.trim().parse::<ProjectStatus>().map_err(|_| {
                    ApiError::bad_request(
                        "status",
                        "status must be one of: active, planned, paused, completed",
                    )
                })?;
                filter.status = Some(status);
            }
            "q" if !value.trim().is_empty() => {
                filter.query = Some(value.into_owned());
            }
            _ => {}
        }
    }

    Ok(filter)
}

fn parse_move_to_column_param(req: &Request) -> Result<Option<BoardColumnId>, ApiError> {
    let url = req
        .url()
        .map_err(|_| ApiError::bad_request("url", "invalid request url"))?;
    for (key, value) in url.query_pairs() {
        if key == "move_to_column_id" && !value.trim().is_empty() {
            let parsed = value
                .trim()
                .parse::<BoardColumnId>()
                .map_err(|err| ApiError::bad_request("move_to_column_id", err.to_string()))?;
            return Ok(Some(parsed));
        }
    }
    Ok(None)
}

pub(crate) async fn handle_projects_snapshot(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match projects_snapshot_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn projects_snapshot_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = d1_db(ctx)?;
    let snapshot = D1Store::new(&db).projects_snapshot(workspace_id).await?;
    json_ok(&snapshot)
}

pub(crate) async fn handle_list_projects(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match list_projects_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn list_projects_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let filter = parse_project_list_filter(req)?;
    let db = d1_db(ctx)?;
    let projects = D1Store::new(&db)
        .list_projects(workspace_id, filter)
        .await?;
    json_ok(&ProjectsListResponse { projects })
}

pub(crate) async fn handle_create_project(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_project_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_project_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let draft: ProjectDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id: ProjectId = new_typed_id("invalid generated project id")?;
    let col_ids = [
        new_typed_id("invalid generated column id")?,
        new_typed_id("invalid generated column id")?,
        new_typed_id("invalid generated column id")?,
    ];
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let created = D1Store::new(&db)
        .create_project(workspace_id, id, col_ids, draft, now)
        .await?;
    json_created(&created)
}

pub(crate) async fn handle_get_project(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match get_project_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn get_project_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let db = d1_db(ctx)?;
    let details = D1Store::new(&db)
        .get_project_details(workspace_id, project_id)
        .await?
        .ok_or_else(|| ApiError::not_found("project"))?;
    json_ok(&details)
}

pub(crate) async fn handle_patch_project(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_project_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_project_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let patch: ProjectUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let project = D1Store::new(&db)
        .update_project(workspace_id, project_id, patch, now)
        .await?;
    json_ok(&project)
}

pub(crate) async fn handle_archive_project(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match archive_project_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn archive_project_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let project = D1Store::new(&db)
        .archive_project(workspace_id, project_id, now)
        .await?;
    json_ok(&project)
}

pub(crate) async fn handle_unarchive_project(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match unarchive_project_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn unarchive_project_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let project = D1Store::new(&db)
        .unarchive_project(workspace_id, project_id, now)
        .await?;
    json_ok(&project)
}

pub(crate) async fn handle_trash_project(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match trash_project_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn trash_project_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let project = D1Store::new(&db)
        .trash_project(workspace_id, project_id, now)
        .await?;
    json_ok(&project)
}

pub(crate) async fn handle_restore_project(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match restore_project_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn restore_project_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let details = D1Store::new(&db)
        .restore_project(workspace_id, project_id, now)
        .await?;
    json_ok(&details)
}

pub(crate) async fn handle_delete_project_permanent(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_project_permanent_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_project_permanent_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let db = d1_db(ctx)?;
    D1Store::new(&db)
        .permanently_delete_project(workspace_id, project_id)
        .await?;
    empty_no_content()
}

pub(crate) async fn handle_empty_project_trash(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match empty_project_trash_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn empty_project_trash_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = d1_db(ctx)?;
    let deleted = D1Store::new(&db).empty_project_trash(workspace_id).await?;
    json_ok(&EmptyProjectTrashResponse { deleted })
}

pub(crate) async fn handle_create_column(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_column_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_column_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let draft: BoardColumnDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id: BoardColumnId = new_typed_id("invalid generated column id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let col = D1Store::new(&db)
        .create_board_column(workspace_id, project_id, id, draft, now)
        .await?;
    json_created(&col)
}

pub(crate) async fn handle_patch_column(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_column_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_column_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let column_id: BoardColumnId = parse_param_id(ctx, "column_id")?;
    let patch: BoardColumnUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let col = D1Store::new(&db)
        .update_board_column(workspace_id, project_id, column_id, patch, now)
        .await?;
    json_ok(&col)
}

pub(crate) async fn handle_reorder_columns(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match reorder_columns_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn reorder_columns_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let body: ReorderColumnsBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let columns = D1Store::new(&db)
        .reorder_board_columns(workspace_id, project_id, body.column_ids, now)
        .await?;
    json_ok(&ReorderColumnsResponse { columns })
}

pub(crate) async fn handle_delete_column(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_column_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_column_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let column_id: BoardColumnId = parse_param_id(ctx, "column_id")?;
    let move_to_column_id = parse_move_to_column_param(req)?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let outcome = D1Store::new(&db)
        .delete_board_column(workspace_id, project_id, column_id, move_to_column_id, now)
        .await?;
    json_ok(&outcome)
}

pub(crate) async fn handle_create_task(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_task_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_task_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let draft: TaskDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id: TaskId = new_typed_id("invalid generated task id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let task = D1Store::new(&db)
        .create_task(workspace_id, project_id, id, draft, now)
        .await?;
    json_created(&task)
}

pub(crate) async fn handle_get_task(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match get_task_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn get_task_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let db = d1_db(ctx)?;
    let task = D1Store::new(&db)
        .get_task(workspace_id, project_id, task_id)
        .await?
        .ok_or_else(|| ApiError::not_found("task"))?;
    json_ok(&task)
}

pub(crate) async fn handle_patch_task(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_task_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_task_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let patch: workspace_core::TaskUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let task = D1Store::new(&db)
        .update_task(workspace_id, project_id, task_id, patch, now)
        .await?;
    json_ok(&task)
}

pub(crate) async fn handle_move_task(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match move_task_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn move_task_impl(req: &mut Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let body: MoveTaskBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let outcome = D1Store::new(&db)
        .move_task(
            workspace_id,
            project_id,
            task_id,
            body.column_id,
            body.before_task_id,
            now,
        )
        .await?;
    json_ok(&outcome)
}

pub(crate) async fn handle_delete_task(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_task_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_task_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    D1Store::new(&db)
        .delete_task(workspace_id, project_id, task_id, now)
        .await?;
    empty_no_content()
}

pub(crate) async fn handle_create_subtask(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_subtask_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_subtask_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let draft: SubtaskDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id: SubtaskId = new_typed_id("invalid generated subtask id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let subtask = D1Store::new(&db)
        .create_subtask(workspace_id, project_id, task_id, id, draft, now)
        .await?;
    json_created(&subtask)
}

pub(crate) async fn handle_patch_subtask(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_subtask_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_subtask_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let subtask_id: SubtaskId = parse_param_id(ctx, "subtask_id")?;
    let patch: SubtaskUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let subtask = D1Store::new(&db)
        .update_subtask(workspace_id, project_id, task_id, subtask_id, patch, now)
        .await?;
    json_ok(&subtask)
}

pub(crate) async fn handle_delete_subtask(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_subtask_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_subtask_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let task_id: TaskId = parse_param_id(ctx, "task_id")?;
    let subtask_id: SubtaskId = parse_param_id(ctx, "subtask_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    D1Store::new(&db)
        .delete_subtask(workspace_id, project_id, task_id, subtask_id, now)
        .await?;
    empty_no_content()
}

pub(crate) async fn handle_create_milestone(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match create_milestone_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn create_milestone_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let draft: MilestoneDraft = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let id: MilestoneId = new_typed_id("invalid generated milestone id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let ms = D1Store::new(&db)
        .create_milestone(workspace_id, project_id, id, draft, now)
        .await?;
    json_created(&ms)
}

pub(crate) async fn handle_patch_milestone(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match patch_milestone_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn patch_milestone_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let milestone_id: MilestoneId = parse_param_id(ctx, "milestone_id")?;
    let patch: MilestoneUpdate = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let ms = D1Store::new(&db)
        .update_milestone(workspace_id, project_id, milestone_id, patch, now)
        .await?;
    json_ok(&ms)
}

pub(crate) async fn handle_delete_milestone(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match delete_milestone_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn delete_milestone_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let milestone_id: MilestoneId = parse_param_id(ctx, "milestone_id")?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    D1Store::new(&db)
        .delete_milestone(workspace_id, project_id, milestone_id, now)
        .await?;
    empty_no_content()
}

pub(crate) async fn handle_toggle_project_note_link(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match toggle_project_note_link_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn toggle_project_note_link_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let body: ToggleProjectNoteLinkBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let linked_note_ids = D1Store::new(&db)
        .toggle_project_note_link(workspace_id, project_id, body.note_id, now)
        .await?;
    json_ok(&LinkedNotesResponse { linked_note_ids })
}

pub(crate) async fn handle_toggle_project_file_link(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match toggle_project_file_link_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn toggle_project_file_link_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let project_id: ProjectId = parse_param_id(ctx, "project_id")?;
    let body: ToggleProjectFileLinkBody = req
        .json()
        .await
        .map_err(|err| ApiError::malformed_json(err.to_string()))?;
    let now = now_utc()?;
    let db = d1_db(ctx)?;
    let linked_file_ids = D1Store::new(&db)
        .toggle_project_file_link(workspace_id, project_id, body.file_id, now)
        .await?;
    json_ok(&LinkedFilesResponse { linked_file_ids })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_task_body_rejects_unknown_fields() {
        let valid: MoveTaskBody = serde_json::from_str(
            r#"{"column_id":"0193b6a2-0000-7000-8000-000000000201","before_task_id":null}"#,
        )
        .unwrap();
        assert_eq!(valid.before_task_id, None);

        let unknown: Result<MoveTaskBody, _> = serde_json::from_str(
            r#"{"column_id":"0193b6a2-0000-7000-8000-000000000201","rank":999}"#,
        );
        assert!(unknown.is_err());
    }

    #[test]
    fn reorder_columns_body_deserializes() {
        let body: ReorderColumnsBody = serde_json::from_str(
            r#"{"column_ids":["0193b6a2-0000-7000-8000-000000000201","0193b6a2-0000-7000-8000-000000000202"]}"#,
        )
        .unwrap();
        assert_eq!(body.column_ids.len(), 2);
    }

    #[test]
    fn link_bodies_reject_unknown_fields() {
        assert!(
            serde_json::from_str::<ToggleProjectNoteLinkBody>(
                r#"{"note_id":"0193b6a2-0000-7000-8000-000000000101"}"#
            )
            .is_ok()
        );
        assert!(
            serde_json::from_str::<ToggleProjectFileLinkBody>(
                r#"{"file_id":"0193b6a2-0000-7000-8000-000000000201","extra":1}"#
            )
            .is_err()
        );
    }
}
