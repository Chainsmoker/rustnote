//! Centralized `/api/v1` REST backend running on Cloudflare Workers (`workers-rs`).
//!
//! Enforces authentication, workspace authorization and domain rules in Rust
//! over Cloudflare D1 (`crates/storage-d1`). See ADR 0007.

#![forbid(unsafe_code)]

mod auth;
mod cors;
mod crypto;
mod files;
mod http_err;
mod limits;
mod notes;
mod projects;
mod session;
mod shares;
mod storage;

use serde::Serialize;
use worker::{Context, Env, Request, Response, Router, event};
use workspace_core::CONTRACT_VERSION;

use crate::cors::{apply_cors, preflight_response};
use crate::http_err::ApiError;

#[derive(Serialize)]
struct HealthResponse<'a> {
    status: &'a str,
    contract_version: &'a str,
}

#[event(fetch)]
async fn fetch(req: Request, env: Env, _ctx: Context) -> worker::Result<Response> {
    if let Some(preflight) = preflight_response(&req, &env) {
        return preflight;
    }

    let req_for_cors = req.clone()?;
    let router = Router::new();

    let response = router
        .get("/api/v1/health", |_, _| {
            Response::from_json(&HealthResponse {
                status: "ok",
                contract_version: CONTRACT_VERSION,
            })
        })
        // Auth & sessions (registration is closed; bootstrap runs once on an empty DB)
        .post_async("/api/v1/auth/bootstrap", auth::handle_bootstrap)
        .post_async("/api/v1/auth/login", auth::handle_login)
        .post_async("/api/v1/auth/logout", auth::handle_logout)
        .get_async("/api/v1/auth/me", auth::handle_me)
        .post_async("/api/v1/auth/password", auth::handle_change_password)
        .get_async("/api/v1/auth/sessions", auth::handle_list_sessions)
        .delete_async("/api/v1/auth/sessions/:session_id", auth::handle_revoke_session)
        // Superuser account provisioning
        .get_async("/api/v1/admin/accounts", auth::handle_admin_list_accounts)
        .post_async("/api/v1/admin/accounts", auth::handle_admin_create_account)
        // Workspace API keys (session-only management; keys authenticate workspace API & MCP)
        .get_async(
            "/api/v1/workspaces/:workspace_id/api-keys",
            auth::handle_list_api_keys,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/api-keys",
            auth::handle_create_api_key,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/api-keys/:key_id",
            auth::handle_revoke_api_key,
        )
        // Workspace storage stats, portable ZIP export & import
        .get_async(
            "/api/v1/workspaces/:workspace_id/storage/stats",
            storage::handle_storage_stats,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/export",
            storage::handle_export_workspace,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/import",
            storage::handle_import_workspace,
        )
        // Notes & folders
        .get_async(
            "/api/v1/workspaces/:workspace_id/notes/snapshot",
            notes::handle_notes_snapshot,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/notes",
            notes::handle_list_notes,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/folders",
            notes::handle_list_folders,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/notes/search",
            notes::handle_search_notes,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/notes/trash",
            notes::handle_empty_trash,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/folders",
            notes::handle_create_folder,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/folders/:folder_id",
            notes::handle_patch_folder,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/folders/:folder_id",
            notes::handle_delete_folder,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/notes",
            notes::handle_create_note,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id",
            notes::handle_get_note,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id",
            notes::handle_patch_note,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id",
            notes::handle_delete_note_permanent,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id/archive",
            notes::handle_archive_note,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id/unarchive",
            notes::handle_unarchive_note,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id/trash",
            notes::handle_trash_note,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/notes/:note_id/restore",
            notes::handle_restore_note,
        )
        // Projects, Kanban columns, tasks, subtasks, milestones and links
        .get_async(
            "/api/v1/workspaces/:workspace_id/projects/snapshot",
            projects::handle_projects_snapshot,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/projects/trash",
            projects::handle_empty_project_trash,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/projects",
            projects::handle_list_projects,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects",
            projects::handle_create_project,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id",
            projects::handle_get_project,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id",
            projects::handle_patch_project,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id",
            projects::handle_delete_project_permanent,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/archive",
            projects::handle_archive_project,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/unarchive",
            projects::handle_unarchive_project,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/trash",
            projects::handle_trash_project,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/restore",
            projects::handle_restore_project,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/columns",
            projects::handle_create_column,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/columns/reorder",
            projects::handle_reorder_columns,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/columns/:column_id",
            projects::handle_patch_column,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/columns/:column_id",
            projects::handle_delete_column,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks",
            projects::handle_create_task,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id",
            projects::handle_get_task,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id",
            projects::handle_patch_task,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id",
            projects::handle_delete_task,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id/move",
            projects::handle_move_task,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id/subtasks",
            projects::handle_create_subtask,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id/subtasks/:subtask_id",
            projects::handle_patch_subtask,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/tasks/:task_id/subtasks/:subtask_id",
            projects::handle_delete_subtask,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/milestones",
            projects::handle_create_milestone,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/milestones/:milestone_id",
            projects::handle_patch_milestone,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/milestones/:milestone_id",
            projects::handle_delete_milestone,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/notes/link",
            projects::handle_toggle_project_note_link,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/projects/:project_id/files/link",
            projects::handle_toggle_project_file_link,
        )
        // Files & folders (D1 metadata + private R2 object storage)
        .get_async(
            "/api/v1/workspaces/:workspace_id/files/snapshot",
            files::handle_files_snapshot,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/files/trash",
            files::handle_empty_file_trash,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/file-folders",
            files::handle_create_file_folder,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/file-folders/:folder_id",
            files::handle_patch_file_folder,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/file-folders/:folder_id",
            files::handle_delete_file_folder,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files",
            files::handle_upload_file,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id",
            files::handle_patch_file,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id",
            files::handle_delete_file_permanent,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/archive",
            files::handle_archive_file,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/unarchive",
            files::handle_unarchive_file,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/trash",
            files::handle_trash_file,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/restore",
            files::handle_restore_file,
        )
        .get_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/content",
            files::handle_get_file_content,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/notes/link",
            files::handle_toggle_file_note_link,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/notes",
            files::handle_add_file_note,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/files/:file_id/notes/:note_id",
            files::handle_delete_file_note,
        )
        // Folder magic-link shares (owner management + public/password-protected access)
        .get_async(
            "/api/v1/workspaces/:workspace_id/file-folders/:folder_id/shares",
            shares::handle_list_folder_shares,
        )
        .post_async(
            "/api/v1/workspaces/:workspace_id/file-folders/:folder_id/shares",
            shares::handle_create_folder_share,
        )
        .patch_async(
            "/api/v1/workspaces/:workspace_id/file-shares/:share_id",
            shares::handle_patch_folder_share,
        )
        .delete_async(
            "/api/v1/workspaces/:workspace_id/file-shares/:share_id",
            shares::handle_delete_folder_share,
        )
        .get_async("/api/v1/shares/:token", shares::handle_get_public_share)
        .post_async(
            "/api/v1/shares/:token/unlock",
            shares::handle_unlock_public_share,
        )
        .get_async(
            "/api/v1/shares/:token/files/:file_id/content",
            shares::handle_get_shared_file_content,
        )
        // Never return HTML for unknown API routes.
        .or_else_any_method("/api/*rest", |_, _| {
            ApiError::not_found("route").into_response()
        })
        .run(req, env.clone())
        .await?;

    Ok(apply_cors(&req_for_cors, &env, response))
}
