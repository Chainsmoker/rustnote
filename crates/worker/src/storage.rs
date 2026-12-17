use std::collections::{HashMap, HashSet};

use worker::{FormEntry, Headers, Request, Response, RouteContext};
use workspace_core::{
    ArchiveError, BoardColumnDraft, BoardColumnId, BoardColumnUpdate, ExportAttachment, FileFolder,
    FileFolderDraft, FileFolderId, FileId, FileUpdate, FilesRepository, Folder, FolderDraft,
    FolderId, ImportMode, ImportSourceFormat, ImportWorkspaceReport, MAX_EXPORT_TOTAL_BYTES,
    MAX_IMPORT_ZIP_BYTES, MilestoneDraft, MilestoneId, NewFileRecord, NoteDraft, NoteId,
    NoteUpdate, NotesRepository, ParsedImportBundle, ProjectDetails, ProjectDraft, ProjectId,
    ProjectKey, ProjectsRepository, RepositoryError, SubtaskDraft, SubtaskId, TaskDraft, TaskId,
    Timestamp, UPLOADS_PER_WORKSPACE, WorkspaceId, build_workspace_export_zip,
    parse_workspace_import_zip,
};
use workspace_storage_d1::D1Store;

use crate::auth::require_workspace_access;
use crate::crypto::{new_uuid_v7, now_utc, sha256_bytes_hex};
use crate::http_err::ApiError;
use crate::limits;

fn map_archive_err(err: ArchiveError) -> ApiError {
    match err {
        ArchiveError::Serialization(msg) => ApiError::bad_request("file", msg),
        other => ApiError::bad_request("file", other.to_string()),
    }
}

pub(crate) async fn handle_storage_stats(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match storage_stats_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn storage_stats_impl(req: &Request, ctx: &RouteContext<()>) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let stats = D1Store::new(&db)
        .workspace_storage_stats(workspace_id)
        .await?;
    Response::from_json(&stats).map_err(|_| ApiError::internal("response serialization failed"))
}

pub(crate) async fn handle_export_workspace(
    req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match export_workspace_impl(&req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn export_workspace_impl(
    req: &Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;
    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);

    let workspace = store
        .get_workspace(workspace_id)
        .await?
        .ok_or_else(|| ApiError::not_found("workspace"))?;
    let notes_snap = store.notes_snapshot(workspace_id).await?;
    let projects_snap = store.projects_snapshot(workspace_id).await?;
    let files_snap = store.files_snapshot(workspace_id).await?;
    let file_records = store.list_non_trashed_file_records(workspace_id).await?;

    let mut attachments = Vec::with_capacity(file_records.len());
    if !file_records.is_empty()
        && let Ok(bucket) = ctx.env.bucket("FILES")
    {
        let mut total_bytes = 0_usize;
        for rec in file_records {
            if let Ok(Some(object)) = bucket.get(&rec.r2_key).execute().await
                && let Some(body) = object.body()
                && let Ok(bytes) = body.bytes().await
            {
                total_bytes = total_bytes.saturating_add(bytes.len());
                if total_bytes > MAX_EXPORT_TOTAL_BYTES {
                    return Err(ApiError::bad_request(
                        "export",
                        "workspace attachments exceed single-archive export limit",
                    ));
                }
                attachments.push(ExportAttachment {
                    file_id: rec.file.id,
                    bytes,
                });
            }
        }
    }

    let now = now_utc()?;
    let zip_bytes = build_workspace_export_zip(
        &workspace,
        &notes_snap,
        &projects_snap,
        &files_snap,
        &attachments,
        now,
    )
    .map_err(map_archive_err)?;

    let headers = Headers::new();
    let _ = headers.set("Content-Type", "application/zip");
    let _ = headers.set(
        "Content-Disposition",
        "attachment; filename=\"workspace-export.zip\"",
    );
    let _ = headers.set("X-Content-Type-Options", "nosniff");

    Response::from_bytes(zip_bytes)
        .map(|r| r.with_headers(headers))
        .map_err(|_| ApiError::internal("response creation failed"))
}

pub(crate) async fn handle_import_workspace(
    mut req: Request,
    ctx: RouteContext<()>,
) -> worker::Result<Response> {
    match import_workspace_impl(&mut req, &ctx).await {
        Ok(res) => Ok(res),
        Err(err) => err.into_response(),
    }
}

async fn import_workspace_impl(
    req: &mut Request,
    ctx: &RouteContext<()>,
) -> Result<Response, ApiError> {
    let (_, workspace_id) = require_workspace_access(req, ctx).await?;

    let mode = req
        .url()
        .ok()
        .and_then(|u| {
            u.query_pairs()
                .find(|(k, _)| k == "mode")
                .map(|(_, v)| v.into_owned())
        })
        .map(|raw| match raw.as_str() {
            "preview" => Ok(ImportMode::Preview),
            "apply" => Ok(ImportMode::Apply),
            _ => Err(ApiError::bad_request(
                "mode",
                "mode must be preview or apply",
            )),
        })
        .transpose()?
        .unwrap_or(ImportMode::Apply);

    let is_multipart = req
        .headers()
        .get("Content-Type")
        .ok()
        .flatten()
        .is_some_and(|ct| ct.to_ascii_lowercase().contains("multipart/form-data"));

    let bytes = if is_multipart {
        let form = req.form_data().await.map_err(|err| {
            ApiError::bad_request("body", format!("invalid multipart form: {err}"))
        })?;
        let uploaded = match form.get("file") {
            Some(FormEntry::File(file)) => file,
            _ => return Err(ApiError::bad_request("file", "missing ZIP archive")),
        };
        uploaded.bytes().await.map_err(|err| {
            ApiError::bad_request("file", format!("failed to read archive: {err}"))
        })?
    } else {
        req.bytes()
            .await
            .map_err(|err| ApiError::bad_request("body", format!("failed to read body: {err}")))?
    };

    if bytes.is_empty() {
        return Err(ApiError::bad_request("file", "ZIP archive is empty"));
    }
    if bytes.len() > MAX_IMPORT_ZIP_BYTES {
        return Err(ApiError::bad_request(
            "file",
            format!("ZIP archive exceeds {MAX_IMPORT_ZIP_BYTES} bytes limit"),
        ));
    }

    let parsed = parse_workspace_import_zip(&bytes).map_err(map_archive_err)?;
    if mode == ImportMode::Preview {
        let folders_imported = match parsed.source_format {
            ImportSourceFormat::WorkspaceExport => parsed.folders.len() + parsed.file_folders.len(),
            ImportSourceFormat::MarkdownBundle => parsed.vault_folders.len(),
        };
        let notes_imported = match parsed.source_format {
            ImportSourceFormat::WorkspaceExport => parsed.notes.len(),
            ImportSourceFormat::MarkdownBundle => parsed.vault_notes.len(),
        };
        return Response::from_json(&ImportWorkspaceReport {
            mode,
            source_format: parsed.source_format,
            folders_imported,
            notes_imported,
            projects_imported: parsed.projects.len(),
            files_imported: parsed.files.len(),
            skipped_entries: parsed.skipped_entries,
            warnings: parsed.warnings,
        })
        .map_err(|_| ApiError::internal("response serialization failed"));
    }

    let db = ctx
        .env
        .d1("DB")
        .map_err(|_| ApiError::internal("D1 binding missing"))?;
    let store = D1Store::new(&db);
    let now = now_utc()?;

    let incoming: u64 = parsed.files.iter().map(|f| f.bytes.len() as u64).sum();
    if incoming > 0 {
        limits::enforce(ctx, &UPLOADS_PER_WORKSPACE, &workspace_id.to_string()).await?;
        limits::ensure_file_quota(&store, workspace_id, incoming).await?;
    }

    let report = match parsed.source_format {
        ImportSourceFormat::MarkdownBundle => {
            apply_markdown_bundle_import(&store, workspace_id, parsed, now).await?
        }
        ImportSourceFormat::WorkspaceExport => {
            let bucket = ctx
                .env
                .bucket("FILES")
                .map_err(|_| ApiError::internal("R2 bucket binding missing"))?;
            apply_workspace_export_import(&store, &bucket, workspace_id, parsed, now).await?
        }
    };

    Response::from_json(&report).map_err(|_| ApiError::internal("response serialization failed"))
}

async fn apply_markdown_bundle_import(
    store: &D1Store<'_>,
    workspace_id: WorkspaceId,
    parsed: ParsedImportBundle,
    now: Timestamp,
) -> Result<ImportWorkspaceReport, ApiError> {
    let mut folder_by_path: HashMap<String, FolderId> = HashMap::new();
    let mut sorted_folders = parsed.vault_folders;
    sorted_folders.sort_by_key(|f| (f.path.matches('/').count(), f.path.clone()));

    let mut folders_imported = 0_usize;
    for folder in sorted_folders {
        let parent_id = folder
            .parent_path
            .as_ref()
            .and_then(|p| folder_by_path.get(p).copied());
        let fid = FolderId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated folder id invalid"))?;
        let created = store
            .create_folder(
                workspace_id,
                fid,
                FolderDraft {
                    name: folder.name,
                    parent_id,
                    project_id: None,
                },
                now,
            )
            .await?;
        folder_by_path.insert(folder.path, created.id);
        folders_imported += 1;
    }

    let mut notes_imported = 0_usize;
    for draft in parsed.vault_notes {
        let nid = NoteId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated note id invalid"))?;
        let folder_id = draft
            .folder_path
            .as_ref()
            .and_then(|p| folder_by_path.get(p).copied());
        store
            .create_note(
                workspace_id,
                nid,
                NoteDraft {
                    title: draft.title,
                    body_md: draft.body_md,
                    folder_id,
                    project_id: None,
                    favorite: draft.favorite,
                },
                now,
            )
            .await?;
        notes_imported += 1;
    }

    Ok(ImportWorkspaceReport {
        mode: ImportMode::Apply,
        source_format: ImportSourceFormat::MarkdownBundle,
        folders_imported,
        notes_imported,
        projects_imported: 0,
        files_imported: 0,
        skipped_entries: parsed.skipped_entries,
        warnings: parsed.warnings,
    })
}

fn order_note_folders(folders: &[Folder]) -> Vec<&Folder> {
    let mut remaining: Vec<&Folder> = folders.iter().collect();
    let known: HashSet<FolderId> = folders.iter().map(|f| f.id).collect();
    let mut placed: HashSet<FolderId> = HashSet::new();
    let mut ordered = Vec::with_capacity(folders.len());
    while !remaining.is_empty() {
        let before = ordered.len();
        remaining.retain(|f| {
            let ready = match f.parent_id {
                Some(pid) if known.contains(&pid) => placed.contains(&pid),
                _ => true,
            };
            if ready {
                placed.insert(f.id);
                ordered.push(*f);
                false
            } else {
                true
            }
        });
        if ordered.len() == before {
            ordered.extend(remaining);
            break;
        }
    }
    ordered
}

fn order_file_folders(folders: &[FileFolder]) -> Vec<&FileFolder> {
    let mut remaining: Vec<&FileFolder> = folders.iter().collect();
    let known: HashSet<FileFolderId> = folders.iter().map(|f| f.id).collect();
    let mut placed: HashSet<FileFolderId> = HashSet::new();
    let mut ordered = Vec::with_capacity(folders.len());
    while !remaining.is_empty() {
        let before = ordered.len();
        remaining.retain(|f| {
            let ready = match f.parent_id {
                Some(pid) if known.contains(&pid) => placed.contains(&pid),
                _ => true,
            };
            if ready {
                placed.insert(f.id);
                ordered.push(*f);
                false
            } else {
                true
            }
        });
        if ordered.len() == before {
            ordered.extend(remaining);
            break;
        }
    }
    ordered
}

async fn create_unique_file_folder(
    store: &D1Store<'_>,
    workspace_id: WorkspaceId,
    base_name: &str,
    parent_id: Option<FileFolderId>,
    now: Timestamp,
) -> Result<FileFolder, ApiError> {
    let mut candidate = base_name.to_owned();
    for attempt in 0..50 {
        let id = FileFolderId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated file folder id invalid"))?;
        match store
            .create_file_folder(
                workspace_id,
                id,
                FileFolderDraft {
                    name: candidate.clone(),
                    parent_id,
                },
                now,
            )
            .await
        {
            Ok(created) => return Ok(created),
            Err(RepositoryError::Conflict { .. }) => {
                candidate = if attempt == 0 {
                    format!("{base_name} (imported)")
                } else {
                    format!("{base_name} (imported {})", attempt + 1)
                };
            }
            Err(other) => return Err(other.into()),
        }
    }
    Err(ApiError::conflict(
        "name",
        "could not resolve unique folder name",
    ))
}

fn pick_unique_project_key(requested: &str, used_keys: &mut HashSet<String>) -> String {
    let base: String = requested
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(ProjectKey::MAX_CHARS)
        .collect::<String>()
        .to_ascii_uppercase();
    let root = if base.is_empty() {
        "PRJ".to_owned()
    } else {
        base
    };
    if used_keys.insert(root.clone()) {
        return root;
    }
    for n in 2..1000 {
        let suffix = n.to_string();
        let max_prefix = ProjectKey::MAX_CHARS.saturating_sub(suffix.len());
        let prefix: String = root.chars().take(max_prefix).collect();
        let candidate = format!("{prefix}{suffix}");
        if used_keys.insert(candidate.clone()) {
            return candidate;
        }
    }
    root
}

async fn apply_workspace_export_import(
    store: &D1Store<'_>,
    bucket: &worker::Bucket,
    workspace_id: WorkspaceId,
    parsed: ParsedImportBundle,
    now: Timestamp,
) -> Result<ImportWorkspaceReport, ApiError> {
    let mut warnings = parsed.warnings;
    let skipped_entries = parsed.skipped_entries;

    // 1. Remap and create note folders.
    let mut note_folder_map: HashMap<FolderId, FolderId> = HashMap::new();
    for old_folder in order_note_folders(&parsed.folders) {
        let new_id = FolderId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated folder id invalid"))?;
        let parent_id = old_folder
            .parent_id
            .and_then(|pid| note_folder_map.get(&pid).copied());
        store
            .create_folder(
                workspace_id,
                new_id,
                FolderDraft {
                    name: old_folder.name.as_str().to_owned(),
                    parent_id,
                    project_id: None,
                },
                now,
            )
            .await?;
        note_folder_map.insert(old_folder.id, new_id);
    }

    // 2. Remap and create file folders.
    let mut file_folder_map: HashMap<FileFolderId, FileFolderId> = HashMap::new();
    for old_ff in order_file_folders(&parsed.file_folders) {
        let parent_id = old_ff
            .parent_id
            .and_then(|pid| file_folder_map.get(&pid).copied());
        let created =
            create_unique_file_folder(store, workspace_id, old_ff.name.as_str(), parent_id, now)
                .await?;
        file_folder_map.insert(old_ff.id, created.id);
    }

    // 3. Import notes (active + archived).
    let mut note_map: HashMap<NoteId, NoteId> = HashMap::new();
    for old_note in &parsed.notes {
        let new_id = NoteId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated note id invalid"))?;
        let folder_id = old_note
            .folder_id
            .and_then(|fid| note_folder_map.get(&fid).copied());
        store
            .create_note(
                workspace_id,
                new_id,
                NoteDraft {
                    title: old_note.title.as_str().to_owned(),
                    body_md: old_note.body_md.as_str().to_owned(),
                    folder_id,
                    project_id: None,
                    favorite: old_note.favorite,
                },
                now,
            )
            .await?;
        if old_note.archived_at.is_some() {
            let _ = store.archive_note(workspace_id, new_id, now).await?;
        }
        note_map.insert(old_note.id, new_id);
    }

    // 4. Import files + upload blobs to R2.
    let mut file_map: HashMap<FileId, FileId> = HashMap::new();
    for attachment in &parsed.files {
        let new_file_id = FileId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated file id invalid"))?;
        let folder_id = attachment
            .folder_id
            .and_then(|fid| file_folder_map.get(&fid).copied());
        let sha256 = sha256_bytes_hex(&attachment.bytes).await?;
        let r2_key = format!("workspaces/{workspace_id}/files/{new_file_id}");
        let record = NewFileRecord::build(
            new_file_id,
            workspace_id,
            folder_id,
            &attachment.name,
            &attachment.mime_type,
            attachment.bytes.len() as u64,
            sha256,
            r2_key.clone(),
            now,
        )?;
        bucket
            .put(&r2_key, attachment.bytes.clone())
            .execute()
            .await
            .map_err(|_| ApiError::internal("R2 upload failed"))?;
        if let Err(err) = store.insert_file(record).await {
            let _ = bucket.delete(&r2_key).await;
            return Err(err.into());
        }
        if attachment.favorite {
            let _ = store
                .update_file(
                    workspace_id,
                    new_file_id,
                    FileUpdate {
                        favorite: Some(true),
                        ..Default::default()
                    },
                    now,
                )
                .await?;
        }
        for old_note_id in &attachment.linked_note_ids {
            if let Some(&new_note_id) = note_map.get(old_note_id) {
                let _ = store
                    .toggle_file_note_link(workspace_id, new_file_id, new_note_id, now)
                    .await;
            }
        }
        if attachment.archived {
            let _ = store.archive_file(workspace_id, new_file_id, now).await?;
        }
        file_map.insert(attachment.old_file_id, new_file_id);
    }

    // 5. Import projects (columns, tasks, subtasks, milestones, links).
    let existing_projects = store.projects_snapshot(workspace_id).await?;
    let mut used_keys: HashSet<String> = existing_projects
        .projects
        .iter()
        .map(|p| p.project.key.as_str().to_owned())
        .chain(
            existing_projects
                .trashed_projects
                .iter()
                .map(|p| p.key.as_str().to_owned()),
        )
        .collect();

    let mut project_map: HashMap<ProjectId, ProjectId> = HashMap::new();
    for old_details in &parsed.projects {
        let new_project_id = ProjectId::new(new_uuid_v7()?)
            .map_err(|_| ApiError::internal("generated project id invalid"))?;
        let def_cols = [
            BoardColumnId::new(new_uuid_v7()?)
                .map_err(|_| ApiError::internal("generated column id invalid"))?,
            BoardColumnId::new(new_uuid_v7()?)
                .map_err(|_| ApiError::internal("generated column id invalid"))?,
            BoardColumnId::new(new_uuid_v7()?)
                .map_err(|_| ApiError::internal("generated column id invalid"))?,
        ];
        let key = pick_unique_project_key(old_details.project.key.as_str(), &mut used_keys);
        if key != old_details.project.key.as_str() {
            warnings.push(format!(
                "Project {} key {} collided; imported as {}",
                old_details.project.name.as_str(),
                old_details.project.key.as_str(),
                key
            ));
        }

        let created_details = store
            .create_project(
                workspace_id,
                new_project_id,
                def_cols,
                ProjectDraft {
                    name: old_details.project.name.as_str().to_owned(),
                    key: Some(key),
                    summary: old_details.project.summary.as_str().to_owned(),
                    description_md: old_details.project.description_md.as_str().to_owned(),
                    status: old_details.project.status,
                    priority: old_details.project.priority,
                    target_date: old_details.project.target_date,
                    tags: old_details
                        .project
                        .tags
                        .iter()
                        .map(|t| t.as_str().to_owned())
                        .collect(),
                    favorite: old_details.project.favorite,
                },
                now,
            )
            .await?;

        let col_map = import_project_columns(
            store,
            workspace_id,
            new_project_id,
            &created_details.columns,
            old_details,
            now,
        )
        .await?;

        for old_task in &old_details.tasks {
            let Some(&new_col_id) = col_map.get(&old_task.column_id) else {
                continue;
            };
            let new_task_id = TaskId::new(new_uuid_v7()?)
                .map_err(|_| ApiError::internal("generated task id invalid"))?;
            store
                .create_task(
                    workspace_id,
                    new_project_id,
                    new_task_id,
                    TaskDraft {
                        column_id: Some(new_col_id),
                        title: old_task.title.as_str().to_owned(),
                        description_md: old_task.description_md.as_str().to_owned(),
                        priority: old_task.priority,
                        due_date: old_task.due_date,
                        tags: old_task
                            .tags
                            .iter()
                            .map(|t| t.as_str().to_owned())
                            .collect(),
                    },
                    now,
                )
                .await?;
            for old_sub in &old_task.subtasks {
                let new_sub_id = SubtaskId::new(new_uuid_v7()?)
                    .map_err(|_| ApiError::internal("generated subtask id invalid"))?;
                store
                    .create_subtask(
                        workspace_id,
                        new_project_id,
                        new_task_id,
                        new_sub_id,
                        SubtaskDraft {
                            title: old_sub.title.as_str().to_owned(),
                            done: old_sub.done,
                        },
                        now,
                    )
                    .await?;
            }
        }

        for old_mile in &old_details.milestones {
            let new_mile_id = MilestoneId::new(new_uuid_v7()?)
                .map_err(|_| ApiError::internal("generated milestone id invalid"))?;
            store
                .create_milestone(
                    workspace_id,
                    new_project_id,
                    new_mile_id,
                    MilestoneDraft {
                        title: old_mile.title.as_str().to_owned(),
                        due_date: old_mile.due_date,
                        done: old_mile.done,
                    },
                    now,
                )
                .await?;
        }

        for old_note_id in &old_details.linked_note_ids {
            if let Some(&new_note_id) = note_map.get(old_note_id) {
                let _ = store
                    .toggle_project_note_link(workspace_id, new_project_id, new_note_id, now)
                    .await;
            }
        }
        for old_file_id in &old_details.linked_file_ids {
            if let Some(&new_file_id) = file_map.get(old_file_id) {
                let _ = store
                    .toggle_project_file_link(workspace_id, new_project_id, new_file_id, now)
                    .await;
            }
        }

        if old_details.project.archived_at.is_some() {
            let _ = store
                .archive_project(workspace_id, new_project_id, now)
                .await?;
        }
        project_map.insert(old_details.project.id, new_project_id);
    }

    // Re-link notes whose `project_id` pointed to an imported project.
    for old_note in &parsed.notes {
        if let Some(old_pid) = old_note.project_id
            && let Some(&new_nid) = note_map.get(&old_note.id)
            && let Some(&new_pid) = project_map.get(&old_pid)
            && old_note.archived_at.is_none()
        {
            let _ = store
                .update_note(
                    workspace_id,
                    new_nid,
                    NoteUpdate {
                        project_id: Some(Some(new_pid)),
                        ..Default::default()
                    },
                    now,
                )
                .await;
        }
    }

    Ok(ImportWorkspaceReport {
        mode: ImportMode::Apply,
        source_format: ImportSourceFormat::WorkspaceExport,
        folders_imported: note_folder_map.len() + file_folder_map.len(),
        notes_imported: note_map.len(),
        projects_imported: project_map.len(),
        files_imported: file_map.len(),
        skipped_entries,
        warnings,
    })
}

async fn import_project_columns(
    store: &D1Store<'_>,
    workspace_id: WorkspaceId,
    project_id: ProjectId,
    default_cols: &[workspace_core::BoardColumn],
    old_details: &ProjectDetails,
    now: Timestamp,
) -> Result<HashMap<BoardColumnId, BoardColumnId>, ApiError> {
    let mut map: HashMap<BoardColumnId, BoardColumnId> = HashMap::new();
    let mut used_defaults: HashSet<BoardColumnId> = HashSet::new();
    let mut ordered_ids: Vec<BoardColumnId> = Vec::with_capacity(old_details.columns.len());

    for old_col in &old_details.columns {
        if let Some(matched) = default_cols
            .iter()
            .find(|dc| !used_defaults.contains(&dc.id) && dc.category == old_col.category)
        {
            used_defaults.insert(matched.id);
            if matched.name != old_col.name {
                let _ = store
                    .update_board_column(
                        workspace_id,
                        project_id,
                        matched.id,
                        BoardColumnUpdate {
                            name: Some(old_col.name.as_str().to_owned()),
                            category: None,
                        },
                        now,
                    )
                    .await?;
            }
            map.insert(old_col.id, matched.id);
            ordered_ids.push(matched.id);
        } else {
            let new_col_id = BoardColumnId::new(new_uuid_v7()?)
                .map_err(|_| ApiError::internal("generated column id invalid"))?;
            store
                .create_board_column(
                    workspace_id,
                    project_id,
                    new_col_id,
                    BoardColumnDraft {
                        name: old_col.name.as_str().to_owned(),
                        category: old_col.category,
                    },
                    now,
                )
                .await?;
            map.insert(old_col.id, new_col_id);
            ordered_ids.push(new_col_id);
        }
    }

    for unused in default_cols
        .iter()
        .filter(|dc| !used_defaults.contains(&dc.id))
    {
        ordered_ids.push(unused.id);
    }
    if ordered_ids.len() > 1 {
        let _ = store
            .reorder_board_columns(workspace_id, project_id, ordered_ids, now)
            .await;
    }

    Ok(map)
}
