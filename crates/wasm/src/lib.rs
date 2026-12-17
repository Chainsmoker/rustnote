//! Browser bindings for the portable domain core.
//!
//! All domain validation and state transitions run in Rust (`workspace-core`)
//! and cross the boundary as versioned JSON envelopes. Persistence (IndexedDB)
//! stays in TypeScript (`packages/platform`). See ADR 0003 and ADR 0004.

#![forbid(unsafe_code)]

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::json;
use wasm_bindgen::prelude::wasm_bindgen;
use workspace_core::{
    CONTRACT_VERSION, DomainError, EntityName, Folder, FolderDraft, FolderId, Note, NoteDraft,
    NoteId, NoteUpdate, ProjectDraft, Timestamp, Workspace, WorkspaceId,
};

fn ok_json<T: Serialize>(value: &T) -> String {
    json!({ "ok": true, "value": value }).to_string()
}

fn domain_err_json(error: &DomainError) -> String {
    json!({ "ok": false, "error": error }).to_string()
}

fn malformed_err_json(err: &serde_json::Error) -> String {
    json!({
        "ok": false,
        "error": { "kind": "malformed_input", "message": err.to_string() },
    })
    .to_string()
}

fn run_json<Req, Res, F>(req_json: &str, handler: F) -> String
where
    Req: for<'de> Deserialize<'de>,
    Res: Serialize,
    F: FnOnce(Req) -> Result<Res, DomainError>,
{
    match serde_json::from_str::<Req>(req_json) {
        Err(err) => malformed_err_json(&err),
        Ok(req) => match handler(req) {
            Ok(res) => ok_json(&res),
            Err(err) => domain_err_json(&err),
        },
    }
}

/// Returns the domain contract version compiled into this module.
#[wasm_bindgen(js_name = contractVersion)]
pub fn contract_version() -> String {
    CONTRACT_VERSION.to_owned()
}

/// Validates a project draft given as JSON.
///
/// Always returns a JSON string, never throws for invalid user input:
/// `{"ok":true,"value":{"name":..,"description_md":..}}` or
/// `{"ok":false,"error":<DomainError>}`. Malformed JSON yields
/// `{"ok":false,"error":{"kind":"malformed_input","message":..}}`.
#[wasm_bindgen(js_name = validateProjectDraft)]
pub fn validate_project_draft(draft_json: &str) -> String {
    #[derive(Serialize)]
    struct ValidatedProject {
        name: EntityName,
        description_md: workspace_core::MarkdownText,
    }

    run_json(draft_json, |draft: ProjectDraft| {
        let validated = draft.validate()?;
        Ok(ValidatedProject {
            name: validated.name,
            description_md: validated.description_md,
        })
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateWorkspaceRequest {
    id: WorkspaceId,
    name: String,
    now: Timestamp,
}

#[wasm_bindgen(js_name = createWorkspace)]
pub fn create_workspace(req_json: &str) -> String {
    run_json(req_json, |req: CreateWorkspaceRequest| {
        let name = EntityName::new(&req.name).map_err(|error| DomainError::Validation {
            errors: vec![workspace_core::FieldError {
                field: "name",
                error,
            }],
        })?;
        Ok(Workspace::create(req.id, name, req.now))
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateFolderRequest {
    id: FolderId,
    workspace_id: WorkspaceId,
    draft: FolderDraft,
    rank: i64,
    now: Timestamp,
}

#[wasm_bindgen(js_name = createFolder)]
pub fn create_folder(req_json: &str) -> String {
    run_json(req_json, |req: CreateFolderRequest| {
        Folder::create(req.id, req.workspace_id, req.draft, req.rank, req.now)
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RenameFolderRequest {
    folder: Folder,
    name: String,
    now: Timestamp,
}

#[derive(Serialize)]
struct FolderTransition {
    changed: bool,
    folder: Folder,
}

#[wasm_bindgen(js_name = renameFolder)]
pub fn rename_folder(req_json: &str) -> String {
    run_json(req_json, |mut req: RenameFolderRequest| {
        let changed = req.folder.rename(&req.name, req.now)?;
        Ok(FolderTransition {
            changed,
            folder: req.folder,
        })
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MoveFolderRequest {
    folder: Folder,
    parent_id: Option<FolderId>,
    parents: Vec<(FolderId, Option<FolderId>)>,
    next_rank: i64,
    now: Timestamp,
}

#[wasm_bindgen(js_name = moveFolder)]
pub fn move_folder(req_json: &str) -> String {
    run_json(req_json, |mut req: MoveFolderRequest| {
        let map: HashMap<FolderId, Option<FolderId>> = req.parents.into_iter().collect();
        let changed =
            req.folder
                .move_to(req.parent_id, |id| map.get(&id).copied().flatten(), req.now)?;
        if changed {
            req.folder.rank = req.next_rank;
        }
        Ok(FolderTransition {
            changed,
            folder: req.folder,
        })
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateNoteRequest {
    id: NoteId,
    workspace_id: WorkspaceId,
    draft: NoteDraft,
    now: Timestamp,
}

#[wasm_bindgen(js_name = createNote)]
pub fn create_note(req_json: &str) -> String {
    run_json(req_json, |req: CreateNoteRequest| {
        Note::create(req.id, req.workspace_id, req.draft, req.now)
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateNoteRequest {
    note: Note,
    patch: NoteUpdate,
    now: Timestamp,
}

#[derive(Serialize)]
struct NoteTransition {
    changed: bool,
    note: Note,
}

#[wasm_bindgen(js_name = updateNote)]
pub fn update_note(req_json: &str) -> String {
    run_json(req_json, |mut req: UpdateNoteRequest| {
        let changed = req.note.apply_update(req.patch, req.now)?;
        Ok(NoteTransition {
            changed,
            note: req.note,
        })
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TrashNoteRequest {
    note: Note,
    now: Timestamp,
}

#[wasm_bindgen(js_name = trashNote)]
pub fn trash_note(req_json: &str) -> String {
    run_json(req_json, |mut req: TrashNoteRequest| {
        req.note.trash(req.now)?;
        Ok(req.note)
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RestoreNoteRequest {
    note: Note,
    target_folder_id: Option<FolderId>,
    now: Timestamp,
}

#[wasm_bindgen(js_name = restoreNote)]
pub fn restore_note(req_json: &str) -> String {
    run_json(req_json, |mut req: RestoreNoteRequest| {
        req.note.restore(req.target_folder_id, req.now)?;
        Ok(req.note)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_draft_is_normalized() {
        let out = validate_project_draft(r#"{"name":"  Roadmap  "}"#);
        assert_eq!(
            out,
            r#"{"ok":true,"value":{"description_md":"","name":"Roadmap"}}"#
        );
    }

    #[test]
    fn invalid_draft_reports_field_errors() {
        let out = validate_project_draft(r#"{"name":""}"#);
        assert_eq!(
            out,
            r#"{"error":{"errors":[{"error":{"code":"empty"},"field":"name"}],"kind":"validation"},"ok":false}"#
        );
    }

    #[test]
    fn malformed_json_does_not_panic() {
        let out = validate_project_draft("{");
        assert!(out.starts_with(r#"{"error":{"kind":"malformed_input""#));
    }

    #[test]
    fn folder_and_note_transitions_round_trip() {
        let ws_id = "0193b6a2-0000-7000-8000-000000000001";
        let f1_id = "0193b6a2-0000-7000-8000-000000000010";
        let f2_id = "0193b6a2-0000-7000-8000-000000000011";
        let n1_id = "0193b6a2-0000-7000-8000-000000000101";
        let t0 = "2026-01-01T00:00:00.000Z";
        let t1 = "2026-01-02T00:00:00.000Z";

        let f1_res: serde_json::Value = serde_json::from_str(&create_folder(
            &json!({
                "id": f1_id,
                "workspace_id": ws_id,
                "draft": { "name": "  Root " },
                "rank": 1000,
                "now": t0,
            })
            .to_string(),
        ))
        .unwrap();
        assert_eq!(f1_res["ok"], true);
        assert_eq!(f1_res["value"]["name"], "Root");

        // Moving root into child fails with folder_cycle.
        let cycle_res: serde_json::Value = serde_json::from_str(&move_folder(
            &json!({
                "folder": f1_res["value"],
                "parent_id": f2_id,
                "parents": [[f1_id, null], [f2_id, f1_id]],
                "next_rank": 1000,
                "now": t1,
            })
            .to_string(),
        ))
        .unwrap();
        assert_eq!(cycle_res["ok"], false);
        assert_eq!(cycle_res["error"]["kind"], "folder_cycle");

        // Create, update, trash and restore note.
        let note_res: serde_json::Value = serde_json::from_str(&create_note(
            &json!({
                "id": n1_id,
                "workspace_id": ws_id,
                "draft": { "title": "Spec", "folder_id": f1_id },
                "now": t0,
            })
            .to_string(),
        ))
        .unwrap();
        assert_eq!(note_res["ok"], true);

        let upd_res: serde_json::Value = serde_json::from_str(&update_note(
            &json!({
                "note": note_res["value"],
                "patch": { "body_md": "# Spec", "folder_id": null, "favorite": true },
                "now": t1,
            })
            .to_string(),
        ))
        .unwrap();
        assert_eq!(upd_res["ok"], true);
        assert_eq!(upd_res["value"]["changed"], true);
        assert_eq!(
            upd_res["value"]["note"]["folder_id"],
            serde_json::Value::Null
        );
        assert_eq!(upd_res["value"]["note"]["favorite"], true);

        let trashed: serde_json::Value = serde_json::from_str(&trash_note(
            &json!({ "note": upd_res["value"]["note"], "now": t1 }).to_string(),
        ))
        .unwrap();
        assert_eq!(trashed["ok"], true);
        assert_eq!(trashed["value"]["deleted_at"], t1);

        let restored: serde_json::Value = serde_json::from_str(&restore_note(
            &json!({ "note": trashed["value"], "target_folder_id": null, "now": t1 }).to_string(),
        ))
        .unwrap();
        assert_eq!(restored["ok"], true);
        assert_eq!(restored["value"]["deleted_at"], serde_json::Value::Null);
    }
}
