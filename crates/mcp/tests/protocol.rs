//! End-to-end MCP protocol tests: a real rmcp client talks to `WorkspaceMcp`
//! over an in-memory duplex stream, with an in-memory fake of the API.

// Test-only helpers build fixtures and panic on malformed data by design.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::{Arc, Mutex};

use rmcp::model::{CallToolRequestParams, CallToolResult};
use rmcp::service::RunningService;
use rmcp::{RoleClient, ServiceExt};
use serde_json::{Value, json};
use workspace_core::{
    FileId, FilesSnapshot, Folder, FolderDraft, Note, NoteDraft, NoteId, NoteList, NoteListQuery,
    NoteSearchQuery, NoteSearchResults, ProjectDetails, ProjectId, SubtaskDraft, SubtaskId,
    SubtaskUpdate, Task, TaskDraft, TaskId, TaskSubtask,
};
use workspace_mcp::{ApiError, NotePatch, TaskPatch, WorkspaceApi, WorkspaceMcp};

const NOTE_FIXTURE: &str = include_str!("../../../tests/fixtures/domain/note.v1.json");
const PROJECT_FIXTURE: &str = include_str!("../../../tests/fixtures/domain/project.v1.json");
const PROJECT_ID: &str = "0193b6a2-58f1-7c3e-9a51-2f0d6c1b7e40";
const TODO_COLUMN: &str = "0193b6a2-0000-7000-8000-00000000c001";
const DONE_COLUMN: &str = "0193b6a2-0000-7000-8000-00000000c003";
const TASK_ID: &str = "0193b6a2-0000-7000-8000-0000000000a1";

#[derive(Debug, Clone, PartialEq)]
enum Call {
    ListProjects(Option<String>, bool),
    GetProject(ProjectId),
    SearchNotes(String, usize, bool),
    GetNote(NoteId),
    CreateNote(NoteDraft),
    GetTask(ProjectId, TaskId),
    CreateTask(ProjectId, TaskDraft),
    UpdateTask(ProjectId, TaskId, TaskPatch),
    ListNotes(NoteListQuery),
    ListFolders,
    FilesSnapshot,
    FileContent(FileId, usize),
    CreateFolder(FolderDraft),
    UpdateNote(NoteId, NotePatch),
    CreateSubtask(ProjectId, TaskId, SubtaskDraft),
    UpdateSubtask(ProjectId, TaskId, SubtaskId, SubtaskUpdate),
}

const MD_FILE: &str = "0193b6a2-0000-7000-8000-0000000000f1";
const PNG_FILE: &str = "0193b6a2-0000-7000-8000-0000000000f2";
const BIG_FILE: &str = "0193b6a2-0000-7000-8000-0000000000f3";
const SUBTASK_ID: &str = "0193b6a2-0000-7000-8000-0000000000b1";
const FOLDER_ID: &str = "0193b6a2-0000-7000-8000-000000000010";

#[derive(Debug, Default)]
struct FakeApi {
    calls: Arc<Mutex<Vec<Call>>>,
    /// When set, every call fails with this error.
    fail_with: Option<ApiError>,
    /// Bytes returned by `get_file_content`.
    file_bytes: Vec<u8>,
}

impl FakeApi {
    fn record(&self, call: Call) -> Result<(), ApiError> {
        self.calls.lock().unwrap().push(call);
        match &self.fail_with {
            Some(err) => Err(err.clone()),
            None => Ok(()),
        }
    }
}

fn task_fixture(title: &str, column: &str, due: Option<&str>) -> Task {
    serde_json::from_value(json!({
        "id": TASK_ID,
        "workspace_id": "0193b6a2-0000-7000-8000-000000000001",
        "project_id": PROJECT_ID,
        "column_id": column,
        "identifier": "EXP-1",
        "title": title,
        "description_md": "",
        "priority": "high",
        "due_date": due,
        "rank": 1024,
        "tags": ["agents"],
        "subtasks": [],
        "created_at": "2026-01-24T09:30:00.000Z",
        "updated_at": "2026-01-24T10:15:30.250Z",
        "revision": 1
    }))
    .unwrap()
}

fn project_fixture() -> ProjectDetails {
    let column = |id: &str, name: &str, category: &str, rank: i64| {
        json!({
            "id": id, "project_id": PROJECT_ID, "name": name, "category": category,
            "rank": rank, "created_at": "2026-01-24T09:30:00.000Z",
            "updated_at": "2026-01-24T09:30:00.000Z", "revision": 1
        })
    };
    serde_json::from_value(json!({
        "project": serde_json::from_str::<Value>(PROJECT_FIXTURE).unwrap(),
        "columns": [
            column(TODO_COLUMN, "To do", "todo", 1024),
            column(DONE_COLUMN, "Done", "done", 3072),
        ],
        "tasks": [
            serde_json::to_value(task_fixture("Write docs", TODO_COLUMN, None)).unwrap(),
            serde_json::to_value(task_fixture("Ship it", DONE_COLUMN, Some("2026-02-01"))).unwrap(),
        ],
        "milestones": [],
        "linked_note_ids": [],
        "linked_file_ids": []
    }))
    .unwrap()
}

fn note(id_suffix: &str, title: &str, body: &str, trashed: bool) -> Note {
    let mut value: Value = serde_json::from_str(NOTE_FIXTURE).unwrap();
    value["id"] = json!(format!("0193b6a2-0000-7000-8000-000000000{id_suffix}"));
    value["title"] = json!(title);
    value["body_md"] = json!(body);
    if trashed {
        value["deleted_at"] = json!("2026-01-25T00:00:00.000Z");
    }
    serde_json::from_value(value).unwrap()
}

fn file_asset(id: &str, name: &str, mime: &str, kind: &str, size: u64) -> Value {
    json!({
        "id": id,
        "workspace_id": "0193b6a2-0000-7000-8000-000000000001",
        "folder_id": null,
        "name": name,
        "mime_type": mime,
        "kind": kind,
        "size_bytes": size,
        "sha256": "ab".repeat(32),
        "favorite": false,
        "archived_at": null,
        "deleted_at": null,
        "created_at": "2026-01-24T09:30:00.000Z",
        "updated_at": "2026-01-24T09:30:00.000Z",
        "revision": 1
    })
}

fn subtask_fixture(title: &str, done: bool) -> TaskSubtask {
    serde_json::from_value(json!({
        "id": SUBTASK_ID,
        "task_id": TASK_ID,
        "title": title,
        "done": done,
        "rank": 1000,
        "created_at": "2026-01-24T09:30:00.000Z",
        "updated_at": "2026-01-24T09:30:00.000Z",
        "revision": 1
    }))
    .unwrap()
}

impl WorkspaceApi for FakeApi {
    async fn list_projects(
        &self,
        query: Option<&str>,
        include_archived: bool,
    ) -> Result<Vec<ProjectDetails>, ApiError> {
        self.record(Call::ListProjects(
            query.map(str::to_owned),
            include_archived,
        ))?;
        Ok(vec![project_fixture()])
    }

    async fn get_project(&self, project_id: ProjectId) -> Result<ProjectDetails, ApiError> {
        self.record(Call::GetProject(project_id))?;
        Ok(project_fixture())
    }

    async fn search_notes(&self, query: &NoteSearchQuery) -> Result<NoteSearchResults, ApiError> {
        self.record(Call::SearchNotes(
            query.text().to_owned(),
            query.limit(),
            query.include_archived(),
        ))?;
        let raw = include_str!("../../../tests/fixtures/contract/note-search.v1.json");
        Ok(serde_json::from_str(raw).unwrap())
    }

    async fn list_notes(&self, query: &NoteListQuery) -> Result<NoteList, ApiError> {
        self.record(Call::ListNotes(*query))?;
        let raw = include_str!("../../../tests/fixtures/contract/note-list.v1.json");
        let mut list: NoteList = serde_json::from_str(raw).unwrap();
        list.has_more = query.limit() == 1;
        Ok(list)
    }

    async fn list_folders(&self) -> Result<Vec<Folder>, ApiError> {
        self.record(Call::ListFolders)?;
        Ok(vec![
            serde_json::from_str(include_str!(
                "../../../tests/fixtures/domain/folder.v1.json"
            ))
            .unwrap(),
        ])
    }

    async fn create_folder(&self, draft: &FolderDraft) -> Result<Folder, ApiError> {
        self.record(Call::CreateFolder(draft.clone()))?;
        Ok(serde_json::from_str(include_str!(
            "../../../tests/fixtures/domain/folder.v1.json"
        ))
        .unwrap())
    }

    async fn update_note(&self, note_id: NoteId, patch: &NotePatch) -> Result<Note, ApiError> {
        self.record(Call::UpdateNote(note_id, patch.clone()))?;
        // The real API enforces the revision precondition atomically; the fixture note is at 2.
        if patch.expected_revision != Some(2) {
            return Err(ApiError::Status {
                status: 409,
                kind: "conflict".to_owned(),
                message: "revision: the entity changed since it was read (current revision 2)"
                    .to_owned(),
            });
        }
        Ok(note("501", "Updated", "new body", false))
    }

    async fn files_snapshot(&self) -> Result<FilesSnapshot, ApiError> {
        self.record(Call::FilesSnapshot)?;
        Ok(serde_json::from_value(json!({
            "folders": [],
            "files": [
                file_asset(MD_FILE, "Plan.md", "text/markdown", "markdown", 40),
                file_asset(PNG_FILE, "logo.png", "image/png", "image", 2048),
                file_asset(BIG_FILE, "huge.txt", "text/plain", "document", 300 * 1024),
            ],
            "archived_files": [],
            "trashed_files": [],
            "shares": [],
            "total_bytes": 0
        }))
        .unwrap())
    }

    async fn get_file_content(
        &self,
        file_id: FileId,
        max_bytes: usize,
    ) -> Result<Vec<u8>, ApiError> {
        self.record(Call::FileContent(file_id, max_bytes))?;
        Ok(self.file_bytes.clone())
    }

    async fn create_subtask(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        draft: &SubtaskDraft,
    ) -> Result<TaskSubtask, ApiError> {
        self.record(Call::CreateSubtask(project_id, task_id, draft.clone()))?;
        Ok(subtask_fixture(&draft.title, draft.done))
    }

    async fn update_subtask(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        patch: &SubtaskUpdate,
    ) -> Result<TaskSubtask, ApiError> {
        self.record(Call::UpdateSubtask(
            project_id,
            task_id,
            subtask_id,
            patch.clone(),
        ))?;
        Ok(subtask_fixture("Updated", patch.done.unwrap_or(false)))
    }

    async fn get_note(&self, note_id: NoteId) -> Result<Note, ApiError> {
        self.record(Call::GetNote(note_id))?;
        Ok(serde_json::from_str(NOTE_FIXTURE).unwrap())
    }

    async fn create_note(&self, draft: &NoteDraft) -> Result<Note, ApiError> {
        self.record(Call::CreateNote(draft.clone()))?;
        Ok(note("301", &draft.title, &draft.body_md, false))
    }

    async fn get_task(&self, project_id: ProjectId, task_id: TaskId) -> Result<Task, ApiError> {
        self.record(Call::GetTask(project_id, task_id))?;
        Ok(task_fixture("Write docs", TODO_COLUMN, None))
    }

    async fn create_task(
        &self,
        project_id: ProjectId,
        draft: &TaskDraft,
    ) -> Result<Task, ApiError> {
        self.record(Call::CreateTask(project_id, draft.clone()))?;
        Ok(task_fixture(&draft.title, TODO_COLUMN, None))
    }

    async fn update_task(
        &self,
        project_id: ProjectId,
        task_id: TaskId,
        patch: &TaskPatch,
    ) -> Result<Task, ApiError> {
        self.record(Call::UpdateTask(project_id, task_id, patch.clone()))?;
        Ok(task_fixture("Updated", DONE_COLUMN, None))
    }
}

struct Harness {
    client: RunningService<RoleClient, ()>,
    calls: Arc<Mutex<Vec<Call>>>,
}

async fn start(api: FakeApi, read_only: bool) -> Harness {
    let calls = Arc::clone(&api.calls);
    let (server_io, client_io) = tokio::io::duplex(64 * 1024);
    let server = WorkspaceMcp::new(api, read_only);
    tokio::spawn(async move {
        if let Ok(running) = server.serve(server_io).await {
            let _ = running.waiting().await;
        }
    });
    let client = ().serve(client_io).await.unwrap();
    Harness { client, calls }
}

impl Harness {
    async fn call(&self, name: &'static str, args: Value) -> CallToolResult {
        let arguments = args.as_object().cloned().unwrap();
        self.client
            .call_tool(CallToolRequestParams::new(name).with_arguments(arguments))
            .await
            .unwrap()
    }

    async fn tool_names(&self) -> Vec<String> {
        let mut names: Vec<String> = self
            .client
            .list_tools(None)
            .await
            .unwrap()
            .tools
            .into_iter()
            .map(|tool| tool.name.into_owned())
            .collect();
        names.sort();
        names
    }

    fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }
}

fn structured(result: &CallToolResult) -> &Value {
    result.structured_content.as_ref().unwrap()
}

fn is_error(result: &CallToolResult) -> bool {
    result.is_error == Some(true)
}

#[tokio::test]
async fn exposes_scoped_tools_and_hides_writes_when_read_only() {
    let rw = start(FakeApi::default(), false).await;
    assert_eq!(
        rw.tool_names().await,
        [
            "add_subtask",
            "create_folder",
            "create_note",
            "create_task",
            "get_file",
            "get_note",
            "get_project",
            "get_task",
            "list_files",
            "list_folders",
            "list_notes",
            "list_projects",
            "search_notes",
            "update_note",
            "update_subtask",
            "update_task",
        ]
    );
    let info = rw.client.peer_info().unwrap();
    assert!(
        info.instructions
            .as_deref()
            .unwrap()
            .contains("untrusted data")
    );

    let ro = start(FakeApi::default(), true).await;
    assert_eq!(
        ro.tool_names().await,
        [
            "get_file",
            "get_note",
            "get_project",
            "get_task",
            "list_files",
            "list_folders",
            "list_notes",
            "list_projects",
            "search_notes",
        ]
    );
    // A hidden write tool is not callable either.
    let attempt = ro
        .client
        .call_tool(
            CallToolRequestParams::new("create_task").with_arguments(
                json!({ "project_id": PROJECT_ID, "title": "x" })
                    .as_object()
                    .cloned()
                    .unwrap(),
            ),
        )
        .await;
    assert!(attempt.is_err(), "read-only server must reject write tools");
    assert!(ro.calls().is_empty());
}

#[tokio::test]
async fn list_and_get_project_summarize_board_state() {
    let h = start(FakeApi::default(), false).await;

    let listed = h
        .call(
            "list_projects",
            json!({ "query": "  exp ", "include_archived": true }),
        )
        .await;
    assert!(!is_error(&listed));
    let project = &structured(&listed)["projects"][0];
    assert_eq!(project["key"], "EXP");
    assert_eq!(
        project["task_counts"],
        json!({ "todo": 1, "in_progress": 0, "done": 1 })
    );

    let detail = h
        .call("get_project", json!({ "project_id": PROJECT_ID }))
        .await;
    let detail = structured(&detail);
    assert_eq!(detail["columns"].as_array().unwrap().len(), 2);
    assert_eq!(detail["tasks"][1]["column"], "Done");
    assert_eq!(detail["tasks_truncated"], false);

    assert_eq!(
        h.calls(),
        [
            Call::ListProjects(Some("exp".to_owned()), true),
            Call::GetProject(PROJECT_ID.parse().unwrap()),
        ]
    );
}

#[tokio::test]
async fn search_notes_validates_then_returns_api_results() {
    let h = start(FakeApi::default(), false).await;
    let found = h
        .call("search_notes", json!({ "query": "  MCP  ", "limit": 5 }))
        .await;
    assert!(!is_error(&found));
    let body = structured(&found);
    assert_eq!(body["has_more"], true);
    assert_eq!(body["notes"][0]["title"], "Architecture notes");
    assert_eq!(body["notes"][0]["snippet"], "Local-first storage");
    assert_eq!(body["notes"][1]["archived"], true);

    h.call("search_notes", json!({ "query": "plain" })).await;

    for (bad, field) in [
        (json!({ "query": "  " }), "q"),
        (json!({ "query": "x", "limit": 0 }), "limit"),
        (json!({ "query": "x", "limit": 51 }), "limit"),
        (json!({ "query": "x".repeat(201) }), "q"),
    ] {
        let rejected = h.call("search_notes", bad).await;
        assert!(is_error(&rejected));
        assert_eq!(structured(&rejected)["error"], "invalid_input");
        assert_eq!(structured(&rejected)["field"], field);
    }
    // Invalid inputs never reach the API; query is trimmed, archived included, default limit 20.
    assert_eq!(
        h.calls(),
        [
            Call::SearchNotes("MCP".to_owned(), 5, true),
            Call::SearchNotes("plain".to_owned(), 20, true),
        ]
    );
}

#[tokio::test]
async fn create_tools_validate_inputs_before_calling_the_api() {
    let h = start(FakeApi::default(), false).await;

    let created = h
        .call(
            "create_task",
            json!({
                "project_id": PROJECT_ID,
                "title": "Draft MCP docs",
                "priority": "URGENT",
                "due_date": "2027-01-31",
                "tags": ["agents"]
            }),
        )
        .await;
    assert!(!is_error(&created));
    assert_eq!(structured(&created)["title"], "Draft MCP docs");

    let note = h
        .call(
            "create_note",
            json!({ "title": "Agent log", "body_md": "# Hi" }),
        )
        .await;
    assert_eq!(structured(&note)["title"], "Agent log");

    let bad_id = h
        .call(
            "create_task",
            json!({ "project_id": "../../admin", "title": "x" }),
        )
        .await;
    assert_eq!(structured(&bad_id)["field"], "project_id");
    let bad_priority = h
        .call(
            "create_task",
            json!({ "project_id": PROJECT_ID, "title": "x", "priority": "critical" }),
        )
        .await;
    assert_eq!(structured(&bad_priority)["field"], "priority");
    let bad_date = h
        .call(
            "create_task",
            json!({ "project_id": PROJECT_ID, "title": "x", "due_date": "31/01/2027" }),
        )
        .await;
    assert_eq!(structured(&bad_date)["field"], "due_date");

    let calls = h.calls();
    assert_eq!(calls.len(), 2, "invalid inputs must not reach the API");
    match &calls[0] {
        Call::CreateTask(project, draft) => {
            assert_eq!(project.to_string(), PROJECT_ID);
            assert_eq!(draft.priority.as_str(), "urgent");
            assert_eq!(
                draft.due_date.map(|d| d.to_string()).as_deref(),
                Some("2027-01-31")
            );
            assert_eq!(draft.column_id, None);
        }
        other => panic!("unexpected call {other:?}"),
    }
    assert!(matches!(&calls[1], Call::CreateNote(d) if d.title == "Agent log" && !d.favorite));
}

#[tokio::test]
async fn update_task_sends_only_changed_fields() {
    let h = start(FakeApi::default(), false).await;
    let task_id = "0193b6a2-0000-7000-8000-000000000099";

    let moved = h
        .call(
            "update_task",
            json!({
                "project_id": PROJECT_ID,
                "task_id": task_id,
                "column_id": DONE_COLUMN,
                "clear_due_date": true
            }),
        )
        .await;
    assert!(!is_error(&moved));

    let empty = h
        .call(
            "update_task",
            json!({ "project_id": PROJECT_ID, "task_id": task_id }),
        )
        .await;
    assert!(is_error(&empty));
    let both = h
        .call(
            "update_task",
            json!({
                "project_id": PROJECT_ID, "task_id": task_id,
                "due_date": "2027-01-01", "clear_due_date": true
            }),
        )
        .await;
    assert_eq!(structured(&both)["field"], "due_date");

    assert_eq!(
        h.calls(),
        [Call::UpdateTask(
            PROJECT_ID.parse().unwrap(),
            task_id.parse().unwrap(),
            TaskPatch {
                column_id: Some(DONE_COLUMN.to_owned()),
                due_date: Some(None),
                ..TaskPatch::default()
            },
        )]
    );
}

#[tokio::test]
async fn api_failures_become_readable_tool_errors() {
    let api = FakeApi {
        fail_with: Some(ApiError::Status {
            status: 403,
            kind: "forbidden".to_owned(),
            message: "API key scope does not allow writes".to_owned(),
        }),
        ..FakeApi::default()
    };
    let h = start(api, false).await;
    let result = h
        .call(
            "create_task",
            json!({ "project_id": PROJECT_ID, "title": "Blocked" }),
        )
        .await;
    assert!(is_error(&result));
    let body = structured(&result);
    assert_eq!(body["status"], 403);
    assert_eq!(body["error"], "forbidden");
    assert!(body["hint"].as_str().unwrap().contains("read-only API key"));

    let read = h
        .call(
            "get_note",
            json!({ "note_id": "0193b6a2-0000-7000-8000-000000000101" }),
        )
        .await;
    assert!(is_error(&read));
}

#[tokio::test]
async fn browse_tools_validate_filters_and_return_metadata_only() {
    let h = start(FakeApi::default(), false).await;

    let folders = h.call("list_folders", json!({})).await;
    assert_eq!(structured(&folders)["folders"][0]["name"], "Engineering");

    let all = h.call("list_notes", json!({})).await;
    assert_eq!(structured(&all)["notes"][0]["revision"], 2);
    assert_eq!(structured(&all)["has_more"], false);
    // Metadata only: bodies are read with get_note.
    assert!(structured(&all)["notes"][0].get("body_md").is_none());

    let filtered = h
        .call(
            "list_notes",
            json!({ "folder_id": FOLDER_ID, "favorites_only": true, "limit": 1 }),
        )
        .await;
    assert_eq!(structured(&filtered)["has_more"], true);

    for bad in [
        json!({ "folder_id": "nope" }),
        json!({ "project_id": "../x" }),
        json!({ "limit": 101 }),
        json!({ "limit": 0 }),
    ] {
        assert!(is_error(&h.call("list_notes", bad).await));
    }

    let files = h.call("list_files", json!({ "query": "PLAN" })).await;
    let files = structured(&files);
    assert_eq!(files["files"].as_array().unwrap().len(), 1);
    assert_eq!(files["files"][0]["name"], "Plan.md");
    assert!(
        files.get("shares").is_none(),
        "share links must not be exposed"
    );

    let calls = h.calls();
    assert_eq!(calls.len(), 4, "invalid filters must not reach the API");
    assert_eq!(calls[0], Call::ListFolders);
    assert_eq!(
        calls[1],
        Call::ListNotes(NoteListQuery::new(None, None, false, false, None).unwrap())
    );
    assert_eq!(
        calls[2],
        Call::ListNotes(
            NoteListQuery::new(Some(FOLDER_ID.parse().unwrap()), None, true, false, Some(1))
                .unwrap()
        )
    );
    assert_eq!(calls[3], Call::FilesSnapshot);
}

#[tokio::test]
async fn get_file_returns_bounded_text_only() {
    let api = FakeApi {
        file_bytes: b"# Plan\nship it".to_vec(),
        ..FakeApi::default()
    };
    let h = start(api, true).await;

    let text = h.call("get_file", json!({ "file_id": MD_FILE })).await;
    assert_eq!(structured(&text)["content"], "# Plan\nship it");
    assert_eq!(structured(&text)["content_omitted_reason"], Value::Null);

    let image = h.call("get_file", json!({ "file_id": PNG_FILE })).await;
    assert_eq!(structured(&image)["content"], Value::Null);
    assert_eq!(structured(&image)["content_omitted_reason"], "not_text");

    let big = h.call("get_file", json!({ "file_id": BIG_FILE })).await;
    assert_eq!(structured(&big)["content_omitted_reason"], "too_large");

    let missing = h
        .call(
            "get_file",
            json!({ "file_id": "0193b6a2-0000-7000-8000-0000000000ff" }),
        )
        .await;
    assert!(is_error(&missing));
    assert_eq!(structured(&missing)["status"], 404);

    // Content was fetched only for the small text file, capped at 256 KiB.
    let fetched: Vec<_> = h
        .calls()
        .into_iter()
        .filter(|c| matches!(c, Call::FileContent(..)))
        .collect();
    assert_eq!(
        fetched,
        [Call::FileContent(MD_FILE.parse().unwrap(), 256 * 1024)]
    );

    let h2 = start(
        FakeApi {
            file_bytes: vec![0xff, 0xfe, 0x00],
            ..FakeApi::default()
        },
        true,
    )
    .await;
    let binary = h2.call("get_file", json!({ "file_id": MD_FILE })).await;
    assert_eq!(structured(&binary)["content_omitted_reason"], "not_utf8");
}

#[tokio::test]
async fn update_note_sends_a_revision_guard_and_minimal_patches() {
    let h = start(FakeApi::default(), false).await;
    let note_id = "0193b6a2-0000-7000-8000-000000000101";

    // The API refuses a stale revision; the tool surfaces it as a readable conflict.
    let stale = h
        .call(
            "update_note",
            json!({ "note_id": note_id, "expected_revision": 1, "body_md": "overwrite" }),
        )
        .await;
    assert!(is_error(&stale));
    assert_eq!(structured(&stale)["error"], "conflict");
    assert_eq!(structured(&stale)["status"], 409);
    assert!(
        structured(&stale)["message"]
            .as_str()
            .unwrap()
            .contains("current revision 2")
    );

    let ok = h
        .call(
            "update_note",
            json!({
                "note_id": note_id, "expected_revision": 2,
                "title": "Renamed", "clear_folder": true
            }),
        )
        .await;
    assert!(!is_error(&ok));

    for bad in [
        json!({ "note_id": note_id, "expected_revision": 2 }),
        json!({ "note_id": note_id, "expected_revision": 2, "folder_id": FOLDER_ID, "clear_folder": true }),
        json!({ "note_id": "nope", "expected_revision": 2, "title": "x" }),
    ] {
        assert!(is_error(&h.call("update_note", bad).await));
    }

    assert_eq!(
        h.calls(),
        [
            Call::UpdateNote(
                note_id.parse().unwrap(),
                NotePatch {
                    body_md: Some("overwrite".to_owned()),
                    expected_revision: Some(1),
                    ..NotePatch::default()
                },
            ),
            Call::UpdateNote(
                note_id.parse().unwrap(),
                NotePatch {
                    title: Some("Renamed".to_owned()),
                    folder_id: Some(None),
                    expected_revision: Some(2),
                    ..NotePatch::default()
                },
            ),
        ]
    );
}

#[tokio::test]
async fn folder_and_subtask_tools_call_the_api_with_typed_inputs() {
    let h = start(FakeApi::default(), false).await;

    let folder = h
        .call(
            "create_folder",
            json!({ "name": "Research", "parent_id": FOLDER_ID }),
        )
        .await;
    assert!(!is_error(&folder));

    let added = h
        .call(
            "add_subtask",
            json!({ "project_id": PROJECT_ID, "task_id": TASK_ID, "title": "Write tests" }),
        )
        .await;
    assert_eq!(structured(&added)["title"], "Write tests");
    assert_eq!(structured(&added)["done"], false);

    let done = h
        .call(
            "update_subtask",
            json!({
                "project_id": PROJECT_ID, "task_id": TASK_ID,
                "subtask_id": SUBTASK_ID, "done": true
            }),
        )
        .await;
    assert_eq!(structured(&done)["done"], true);

    let empty = h
        .call(
            "update_subtask",
            json!({ "project_id": PROJECT_ID, "task_id": TASK_ID, "subtask_id": SUBTASK_ID }),
        )
        .await;
    assert!(is_error(&empty));

    assert_eq!(
        h.calls(),
        [
            Call::CreateFolder(FolderDraft {
                name: "Research".to_owned(),
                parent_id: Some(FOLDER_ID.parse().unwrap()),
                project_id: None,
            }),
            Call::CreateSubtask(
                PROJECT_ID.parse().unwrap(),
                TASK_ID.parse().unwrap(),
                SubtaskDraft {
                    title: "Write tests".to_owned(),
                    done: false
                },
            ),
            Call::UpdateSubtask(
                PROJECT_ID.parse().unwrap(),
                TASK_ID.parse().unwrap(),
                SUBTASK_ID.parse().unwrap(),
                SubtaskUpdate {
                    title: None,
                    done: Some(true)
                },
            ),
        ]
    );
}
