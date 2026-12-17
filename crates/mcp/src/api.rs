//! Thin typed client for the subset of `/api/v1` the MCP tools use.
//!
//! The MCP server never touches storage directly: every call goes through the
//! centralized API, which enforces authentication, workspace ownership, API key
//! scope and domain validation (ADR 0007).

use std::future::Future;
use std::time::Duration;

use reqwest::{Method, StatusCode, header};
use serde::Serialize;
use serde::de::DeserializeOwned;
use thiserror::Error;
use workspace_core::{
    FileId, FilesSnapshot, Folder, FolderDraft, Note, NoteDraft, NoteId, NoteList, NoteListQuery,
    NoteSearchQuery, NoteSearchResults, ProjectDetails, ProjectId, SubtaskDraft, SubtaskId,
    SubtaskUpdate, Task, TaskDraft, TaskId, TaskSubtask, WorkspaceId,
};

use crate::config::Config;

/// Upper bound for a single API response body read by the MCP server.
pub const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// Failure talking to the API, already reduced to what a tool may report.
#[derive(Debug, Clone, Error, PartialEq, Eq)]
pub enum ApiError {
    /// The API answered with a structured error (`{"kind": ..., "message": ...}`).
    #[error("API returned {status} {kind}: {message}")]
    Status {
        status: u16,
        kind: String,
        message: String,
    },
    #[error("could not reach the Workspace API: {0}")]
    Transport(String),
    #[error("unexpected API response: {0}")]
    Contract(String),
}

/// Partial task update; only fields that are `Some` are sent.
///
/// `due_date: Some(None)` clears the due date (the API treats an explicit
/// `null` as "clear" and an absent field as "keep").
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct TaskPatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description_md: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_date: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
}

impl TaskPatch {
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }
}

/// Partial note update; only fields that are `Some` are sent.
///
/// `NoteUpdate` from the core must not be serialized directly: it has no
/// `skip_serializing_if`, so absent fields would go out as `null`, which the
/// API reads as "clear the folder/project".
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct NotePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body_md: Option<String>,
    /// `Some(None)` removes the note from its folder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<Option<String>>,
    /// `Some(None)` unlinks the note from its project.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub favorite: Option<bool>,
    /// Precondition checked atomically by the API (409 when the note moved on).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_revision: Option<u64>,
}

impl NotePatch {
    /// True when no field would change (the revision guard alone is not a change).
    pub fn is_empty(&self) -> bool {
        Self {
            expected_revision: None,
            ..self.clone()
        } == Self::default()
    }
}

/// Operations the MCP tools need. Implemented over HTTP in production and by
/// an in-memory fake in tests.
pub trait WorkspaceApi: Send + Sync + 'static {
    fn list_projects(
        &self,
        query: Option<&str>,
        include_archived: bool,
    ) -> impl Future<Output = Result<Vec<ProjectDetails>, ApiError>> + Send;
    fn get_project(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<ProjectDetails, ApiError>> + Send;
    fn search_notes(
        &self,
        query: &NoteSearchQuery,
    ) -> impl Future<Output = Result<NoteSearchResults, ApiError>> + Send;
    fn list_notes(
        &self,
        query: &NoteListQuery,
    ) -> impl Future<Output = Result<NoteList, ApiError>> + Send;
    fn list_folders(&self) -> impl Future<Output = Result<Vec<Folder>, ApiError>> + Send;
    fn create_folder(
        &self,
        draft: &FolderDraft,
    ) -> impl Future<Output = Result<Folder, ApiError>> + Send;
    fn update_note(
        &self,
        note_id: NoteId,
        patch: &NotePatch,
    ) -> impl Future<Output = Result<Note, ApiError>> + Send;
    fn files_snapshot(&self) -> impl Future<Output = Result<FilesSnapshot, ApiError>> + Send;
    /// Raw file bytes, at most `max_bytes` (larger files are an error).
    fn get_file_content(
        &self,
        file_id: FileId,
        max_bytes: usize,
    ) -> impl Future<Output = Result<Vec<u8>, ApiError>> + Send;
    fn create_subtask(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        draft: &SubtaskDraft,
    ) -> impl Future<Output = Result<TaskSubtask, ApiError>> + Send;
    fn update_subtask(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        patch: &SubtaskUpdate,
    ) -> impl Future<Output = Result<TaskSubtask, ApiError>> + Send;
    fn get_note(&self, note_id: NoteId) -> impl Future<Output = Result<Note, ApiError>> + Send;
    fn create_note(&self, draft: &NoteDraft)
    -> impl Future<Output = Result<Note, ApiError>> + Send;
    fn get_task(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
    ) -> impl Future<Output = Result<Task, ApiError>> + Send;
    fn create_task(
        &self,
        project_id: ProjectId,
        draft: &TaskDraft,
    ) -> impl Future<Output = Result<Task, ApiError>> + Send;
    fn update_task(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        patch: &TaskPatch,
    ) -> impl Future<Output = Result<Task, ApiError>> + Send;
}

#[derive(serde::Deserialize)]
struct ProjectsList {
    projects: Vec<ProjectDetails>,
}

/// `/api/v1` client authenticated with a workspace API key.
#[derive(Clone)]
pub struct HttpApi {
    http: reqwest::Client,
    base: String,
    api_key: String,
    workspace_id: WorkspaceId,
}

impl std::fmt::Debug for HttpApi {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpApi")
            .field("base", &self.base)
            .field("workspace_id", &self.workspace_id)
            .finish_non_exhaustive()
    }
}

impl HttpApi {
    pub fn new(config: &Config) -> Result<Self, ApiError> {
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent(concat!("workspace-mcp/", env!("CARGO_PKG_VERSION")))
            // Never follow redirects: they could forward the bearer key elsewhere.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|err| ApiError::Transport(err.to_string()))?;
        Ok(Self {
            http,
            base: config.api_url.clone(),
            api_key: config.api_key.clone(),
            workspace_id: config.workspace_id,
        })
    }

    /// Builds a workspace-scoped URL. Path segments are typed UUIDs, so no
    /// caller-controlled text is ever interpolated into the path.
    fn url(&self, path: &str) -> String {
        format!(
            "{}/api/v1/workspaces/{}/{}",
            self.base, self.workspace_id, path
        )
    }

    async fn send<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&(impl Serialize + Sync)>,
    ) -> Result<T, ApiError> {
        let mut request = self
            .http
            .request(method, self.url(path))
            .bearer_auth(&self.api_key)
            .header(header::ACCEPT, "application/json");
        if !query.is_empty() {
            request = request.query(query);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let mut response = request
            .send()
            .await
            .map_err(|err| ApiError::Transport(err.without_url().to_string()))?;

        let status = response.status();
        let bytes = read_bounded(&mut response, MAX_RESPONSE_BYTES).await?;
        if !status.is_success() {
            return Err(error_from_body(status, &bytes));
        }
        serde_json::from_slice(&bytes).map_err(|err| ApiError::Contract(err.to_string()))
    }
}

async fn read_bounded(
    response: &mut reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, ApiError> {
    if response
        .content_length()
        .is_some_and(|len| len > max_bytes as u64)
    {
        return Err(ApiError::Contract("response body too large".to_owned()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| ApiError::Transport(err.without_url().to_string()))?
    {
        if bytes.len() + chunk.len() > max_bytes {
            return Err(ApiError::Contract("response body too large".to_owned()));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Maps the API's structured error body into [`ApiError::Status`].
pub fn error_from_body(status: StatusCode, bytes: &[u8]) -> ApiError {
    let parsed: Option<serde_json::Value> = serde_json::from_slice(bytes).ok();
    let field = |name: &str| {
        parsed
            .as_ref()
            .and_then(|value| value.get(name))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let kind = field("kind").unwrap_or_else(|| "http_error".to_owned());
    let mut message = field("message")
        .or_else(|| field("entity").map(|entity| format!("{entity} not found")))
        .unwrap_or_else(|| {
            status
                .canonical_reason()
                .unwrap_or("request failed")
                .to_owned()
        });
    if let Some(field_name) = field("field") {
        message = format!("{field_name}: {message}");
    }
    if let Some(current) = parsed
        .as_ref()
        .and_then(|value| value.get("current_revision"))
        .and_then(serde_json::Value::as_u64)
    {
        message = format!("{message} (current revision {current})");
    }
    ApiError::Status {
        status: status.as_u16(),
        kind,
        message,
    }
}

/// Placeholder body type for requests without one.
const NO_BODY: Option<&()> = None;

impl WorkspaceApi for HttpApi {
    async fn list_projects(
        &self,
        query: Option<&str>,
        include_archived: bool,
    ) -> Result<Vec<ProjectDetails>, ApiError> {
        let mut params: Vec<(&str, &str)> = Vec::new();
        if let Some(query) = query {
            params.push(("q", query));
        }
        if include_archived {
            params.push(("include_archived", "true"));
        }
        let list: ProjectsList = self.send(Method::GET, "projects", &params, NO_BODY).await?;
        Ok(list.projects)
    }

    async fn get_project(&self, project_id: ProjectId) -> Result<ProjectDetails, ApiError> {
        self.send(Method::GET, &format!("projects/{project_id}"), &[], NO_BODY)
            .await
    }

    async fn list_notes(&self, query: &NoteListQuery) -> Result<NoteList, ApiError> {
        let limit = query.limit().to_string();
        let folder = query.folder_id.map(|id| id.to_string());
        let project = query.project_id.map(|id| id.to_string());
        let mut params: Vec<(&str, &str)> = vec![("limit", limit.as_str())];
        if let Some(folder) = folder.as_deref() {
            params.push(("folder_id", folder));
        }
        if let Some(project) = project.as_deref() {
            params.push(("project_id", project));
        }
        if query.favorites_only {
            params.push(("favorites_only", "true"));
        }
        if query.include_archived {
            params.push(("include_archived", "true"));
        }
        self.send(Method::GET, "notes", &params, NO_BODY).await
    }

    async fn list_folders(&self) -> Result<Vec<Folder>, ApiError> {
        #[derive(serde::Deserialize)]
        struct Folders {
            folders: Vec<Folder>,
        }
        let list: Folders = self.send(Method::GET, "folders", &[], NO_BODY).await?;
        Ok(list.folders)
    }

    async fn create_folder(&self, draft: &FolderDraft) -> Result<Folder, ApiError> {
        self.send(Method::POST, "folders", &[], Some(draft)).await
    }

    async fn update_note(&self, note_id: NoteId, patch: &NotePatch) -> Result<Note, ApiError> {
        self.send(Method::PATCH, &format!("notes/{note_id}"), &[], Some(patch))
            .await
    }

    async fn files_snapshot(&self) -> Result<FilesSnapshot, ApiError> {
        self.send(Method::GET, "files/snapshot", &[], NO_BODY).await
    }

    async fn get_file_content(
        &self,
        file_id: FileId,
        max_bytes: usize,
    ) -> Result<Vec<u8>, ApiError> {
        let mut response = self
            .http
            .get(self.url(&format!("files/{file_id}/content")))
            .bearer_auth(&self.api_key)
            .send()
            .await
            .map_err(|err| ApiError::Transport(err.without_url().to_string()))?;
        let status = response.status();
        if !status.is_success() {
            let bytes = read_bounded(&mut response, MAX_RESPONSE_BYTES).await?;
            return Err(error_from_body(status, &bytes));
        }
        read_bounded(&mut response, max_bytes).await
    }

    async fn create_subtask(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        draft: &SubtaskDraft,
    ) -> Result<TaskSubtask, ApiError> {
        self.send(
            Method::POST,
            &format!("projects/{project_id}/tasks/{task_id}/subtasks"),
            &[],
            Some(draft),
        )
        .await
    }

    async fn update_subtask(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        patch: &SubtaskUpdate,
    ) -> Result<TaskSubtask, ApiError> {
        self.send(
            Method::PATCH,
            &format!("projects/{project_id}/tasks/{task_id}/subtasks/{subtask_id}"),
            &[],
            Some(patch),
        )
        .await
    }

    async fn search_notes(&self, query: &NoteSearchQuery) -> Result<NoteSearchResults, ApiError> {
        let limit = query.limit().to_string();
        let mut params = vec![("q", query.text()), ("limit", limit.as_str())];
        if query.include_archived() {
            params.push(("include_archived", "true"));
        }
        self.send(Method::GET, "notes/search", &params, NO_BODY)
            .await
    }

    async fn get_note(&self, note_id: NoteId) -> Result<Note, ApiError> {
        self.send(Method::GET, &format!("notes/{note_id}"), &[], NO_BODY)
            .await
    }

    async fn create_note(&self, draft: &NoteDraft) -> Result<Note, ApiError> {
        self.send(Method::POST, "notes", &[], Some(draft)).await
    }

    async fn get_task(&self, project_id: ProjectId, task_id: TaskId) -> Result<Task, ApiError> {
        self.send(
            Method::GET,
            &format!("projects/{project_id}/tasks/{task_id}"),
            &[],
            NO_BODY,
        )
        .await
    }

    async fn create_task(
        &self,
        project_id: ProjectId,
        draft: &TaskDraft,
    ) -> Result<Task, ApiError> {
        self.send(
            Method::POST,
            &format!("projects/{project_id}/tasks"),
            &[],
            Some(draft),
        )
        .await
    }

    async fn update_task(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        patch: &TaskPatch,
    ) -> Result<Task, ApiError> {
        self.send(
            Method::PATCH,
            &format!("projects/{project_id}/tasks/{task_id}"),
            &[],
            Some(patch),
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use workspace_core::TaskUpdate;

    #[test]
    fn maps_structured_api_errors() {
        let err = error_from_body(
            StatusCode::BAD_REQUEST,
            br#"{"kind":"invalid_input","field":"title","message":"must not be empty"}"#,
        );
        assert_eq!(
            err,
            ApiError::Status {
                status: 400,
                kind: "invalid_input".to_owned(),
                message: "title: must not be empty".to_owned(),
            }
        );

        let err = error_from_body(
            StatusCode::NOT_FOUND,
            br#"{"kind":"not_found","entity":"task"}"#,
        );
        assert_eq!(
            err,
            ApiError::Status {
                status: 404,
                kind: "not_found".to_owned(),
                message: "task not found".to_owned(),
            }
        );

        let err = error_from_body(StatusCode::BAD_GATEWAY, b"<html>oops</html>");
        assert!(
            matches!(err, ApiError::Status { status: 502, ref kind, .. } if kind == "http_error")
        );
    }

    /// Contract check: the PATCH body must be accepted by the API's
    /// `deny_unknown_fields` `TaskUpdate`, and omitted fields must stay "keep".
    /// `NotePatch` must keep absent fields absent and express clears as `null`.
    #[test]
    fn note_patch_body_matches_core_note_update_semantics() {
        use workspace_core::NoteUpdate;

        let rename = NotePatch {
            title: Some("Renamed".to_owned()),
            ..NotePatch::default()
        };
        let body = serde_json::to_value(&rename).unwrap();
        assert_eq!(body, serde_json::json!({ "title": "Renamed" }));
        let parsed: NoteUpdate = serde_json::from_value(body).unwrap();
        assert_eq!(
            parsed.folder_id, None,
            "absent folder_id must keep the folder"
        );
        assert_eq!(parsed.project_id, None);

        let guarded = NotePatch {
            expected_revision: Some(3),
            title: Some("T".to_owned()),
            ..NotePatch::default()
        };
        let parsed: NoteUpdate =
            serde_json::from_value(serde_json::to_value(&guarded).unwrap()).unwrap();
        assert_eq!(parsed.expected_revision.map(|r| r.get()), Some(3));
        assert!(
            NotePatch {
                expected_revision: Some(1),
                ..NotePatch::default()
            }
            .is_empty()
        );

        let clear = NotePatch {
            folder_id: Some(None),
            project_id: Some(Some("0193b6a2-58f1-7c3e-9a51-2f0d6c1b7e40".to_owned())),
            favorite: Some(true),
            ..NotePatch::default()
        };
        let parsed: NoteUpdate =
            serde_json::from_value(serde_json::to_value(&clear).unwrap()).unwrap();
        assert_eq!(
            parsed.folder_id,
            Some(None),
            "explicit null clears the folder"
        );
        assert!(matches!(parsed.project_id, Some(Some(_))));
        assert_eq!(parsed.favorite, Some(true));
        assert!(NotePatch::default().is_empty());
    }

    #[test]
    fn task_patch_body_matches_core_task_update_semantics() {
        let keep_due = TaskPatch {
            title: Some("Ship MCP".to_owned()),
            ..TaskPatch::default()
        };
        let body = serde_json::to_value(&keep_due).unwrap();
        assert_eq!(body, serde_json::json!({ "title": "Ship MCP" }));
        let parsed: TaskUpdate = serde_json::from_value(body).unwrap();
        assert_eq!(parsed.due_date, None, "absent due_date must keep the value");

        let clear_due = TaskPatch {
            due_date: Some(None),
            priority: Some("high".to_owned()),
            ..TaskPatch::default()
        };
        let parsed: TaskUpdate =
            serde_json::from_value(serde_json::to_value(&clear_due).unwrap()).unwrap();
        assert_eq!(
            parsed.due_date,
            Some(None),
            "explicit null clears the due date"
        );

        let set_due = TaskPatch {
            due_date: Some(Some("2027-01-31".to_owned())),
            tags: Some(vec!["agents".to_owned()]),
            ..TaskPatch::default()
        };
        let parsed: TaskUpdate =
            serde_json::from_value(serde_json::to_value(&set_due).unwrap()).unwrap();
        assert_eq!(
            parsed.due_date.flatten().map(|d| d.to_string()),
            Some("2027-01-31".to_owned())
        );
        assert!(TaskPatch::default().is_empty());
    }
}
