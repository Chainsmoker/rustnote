//! Infrastructure-agnostic repository ports for hexagonal persistence.
//!
//! Implemented by `crates/storage-d1` for the v1 Cloudflare Workers backend and
//! preserved so `crates/storage-sqlite` (future Axum self-hosting and v2
//! local-first offline sync) can plug into the exact same domain contracts.

use std::future::Future;

use serde::{Deserialize, Serialize};

use crate::auth::{Account, AccountRecord, ApiKeyInfo, Email, SessionInfo};
use crate::board::{
    BoardColumn, BoardColumnDraft, BoardColumnUpdate, DeleteColumnOutcome, MoveTaskOutcome,
    ProjectDetails, ProjectListFilter, ProjectsSnapshot, SubtaskDraft, SubtaskUpdate, Task,
    TaskDraft, TaskSubtask, TaskUpdate,
};
use crate::error::DomainError;
use crate::files::{
    FileAsset, FileAttachedNote, FileAttachedNoteDraft, FileFolder, FileFolderDraft, FileRecord,
    FileUpdate, FolderShare, FolderShareRecord, NewFileRecord, PublicSharedFile,
};
use crate::folder::{Folder, FolderDraft};
use crate::ids::{
    AccountId, ApiKeyId, BoardColumnId, FileFolderId, FileId, FileNoteId, FolderId, FolderShareId,
    MilestoneId, NoteId, ProjectId, SessionId, ShareGrantId, SubtaskId, TaskId, WorkspaceId,
};
use crate::note::{Note, NoteDraft, NoteUpdate};
use crate::note_list::{NoteList, NoteListQuery};
use crate::project::{
    MilestoneDraft, MilestoneUpdate, Project, ProjectDraft, ProjectMilestone, ProjectUpdate,
};
use crate::search::{NoteSearchQuery, NoteSearchResults};
use crate::text::EntityName;
use crate::timestamp::Timestamp;
use crate::workspace::Workspace;

/// Point-in-time snapshot of a workspace's folders, active notes, archived notes and trash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NotesSnapshot {
    pub folders: Vec<Folder>,
    pub notes: Vec<Note>,
    #[serde(default)]
    pub archived_notes: Vec<Note>,
    pub trashed_notes: Vec<Note>,
}

/// Summary returned when a folder branch is deleted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeleteFolderOutcome {
    pub deleted_folder_ids: Vec<FolderId>,
    pub trashed_note_ids: Vec<NoteId>,
}

/// Point-in-time snapshot of the Files explorer (folders, active/archived/trashed files and shares).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilesSnapshot {
    pub folders: Vec<FileFolder>,
    pub files: Vec<FileAsset>,
    #[serde(default)]
    pub archived_files: Vec<FileAsset>,
    #[serde(default)]
    pub trashed_files: Vec<FileAsset>,
    pub shares: Vec<FolderShare>,
    pub total_bytes: u64,
}

/// Summary returned when a file-explorer folder branch is deleted (moves contained files to trash).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeleteFileFolderOutcome {
    pub deleted_folder_ids: Vec<FileFolderId>,
    pub trashed_file_ids: Vec<FileId>,
}

/// Provider-agnostic persistence errors returned by repository adapters.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RepositoryError {
    #[error(transparent)]
    Domain(#[from] DomainError),

    #[error("{entity} not found")]
    NotFound { entity: &'static str },

    #[error("referenced {field} does not exist in this workspace")]
    InvalidReference { field: &'static str },

    #[error("{field} is already in use")]
    Conflict { field: &'static str },

    /// An `expected_revision` precondition failed; `current` is the stored revision.
    #[error("the entity changed since it was read (current revision {current})")]
    StaleRevision { current: u64 },

    #[error("stored data violates domain invariants: {0}")]
    CorruptData(String),

    #[error("storage backend error: {0}")]
    Backend(String),
}

/// Fixed-window hit counters backing the rate limits in `limits`.
pub trait RateLimitRepository {
    /// Records one hit for `bucket` in the window starting at `window_start`
    /// and returns the hits now counted in that window.
    fn record_hit(
        &self,
        bucket: &str,
        window_start: i64,
    ) -> impl Future<Output = Result<u32, RepositoryError>>;

    /// Hits already counted, without recording one.
    fn current_hits(
        &self,
        bucket: &str,
        window_start: i64,
    ) -> impl Future<Output = Result<u32, RepositoryError>>;

    /// Drops windows that started before `older_than`.
    fn prune_windows(&self, older_than: i64) -> impl Future<Output = Result<(), RepositoryError>>;
}

/// Persistence contract for accounts, sessions and workspace ownership.
pub trait AuthRepository {
    fn count_accounts(&self) -> impl Future<Output = Result<u64, RepositoryError>>;

    fn list_accounts(&self) -> impl Future<Output = Result<Vec<Account>, RepositoryError>>;

    fn create_account_with_workspace(
        &self,
        record: AccountRecord,
        default_workspace: Workspace,
    ) -> impl Future<Output = Result<(Account, Workspace), RepositoryError>>;

    fn find_account_by_email(
        &self,
        email: &Email,
    ) -> impl Future<Output = Result<Option<AccountRecord>, RepositoryError>>;

    fn find_account_by_id(
        &self,
        account_id: AccountId,
    ) -> impl Future<Output = Result<Option<Account>, RepositoryError>>;

    fn create_session(
        &self,
        session: SessionInfo,
        token_hash: &str,
    ) -> impl Future<Output = Result<SessionInfo, RepositoryError>>;

    fn find_session_by_token_hash(
        &self,
        token_hash: &str,
    ) -> impl Future<Output = Result<Option<(SessionInfo, Account)>, RepositoryError>>;

    fn revoke_session(
        &self,
        session_id: SessionId,
        revoked_at: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    /// Sessions of the account that are neither revoked nor expired, newest first.
    fn list_active_sessions(
        &self,
        account_id: AccountId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Vec<SessionInfo>, RepositoryError>>;

    /// Revokes one session, but only when it belongs to `account_id`. Returns whether an
    /// active session was revoked (false for unknown, foreign or already revoked sessions).
    fn revoke_account_session(
        &self,
        account_id: AccountId,
        session_id: SessionId,
        revoked_at: Timestamp,
    ) -> impl Future<Output = Result<bool, RepositoryError>>;

    /// Stores a new password hash and, atomically, revokes every other active
    /// session of the account (`keep_session` stays signed in). Returns how many
    /// sessions were revoked.
    fn change_password(
        &self,
        account_id: AccountId,
        password_hash: &str,
        password_salt: &str,
        keep_session: SessionId,
        now: Timestamp,
    ) -> impl Future<Output = Result<u64, RepositoryError>>;

    fn list_workspaces_for_account(
        &self,
        account_id: AccountId,
    ) -> impl Future<Output = Result<Vec<Workspace>, RepositoryError>>;

    fn create_workspace_for_account(
        &self,
        account_id: AccountId,
        id: WorkspaceId,
        name: EntityName,
        now: Timestamp,
    ) -> impl Future<Output = Result<Workspace, RepositoryError>>;

    fn account_owns_workspace(
        &self,
        account_id: AccountId,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<bool, RepositoryError>>;

    fn create_api_key(
        &self,
        key: ApiKeyInfo,
        token_hash: &str,
    ) -> impl Future<Output = Result<ApiKeyInfo, RepositoryError>>;

    fn list_api_keys_for_workspace(
        &self,
        account_id: AccountId,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<Vec<ApiKeyInfo>, RepositoryError>>;

    fn find_api_key_by_token_hash(
        &self,
        token_hash: &str,
    ) -> impl Future<Output = Result<Option<(ApiKeyInfo, Account)>, RepositoryError>>;

    fn touch_api_key_last_used(
        &self,
        key_id: ApiKeyId,
        now: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn revoke_api_key(
        &self,
        account_id: AccountId,
        workspace_id: WorkspaceId,
        key_id: ApiKeyId,
        revoked_at: Timestamp,
    ) -> impl Future<Output = Result<ApiKeyInfo, RepositoryError>>;
}

/// Persistence contract for the Notes & Folders module.
pub trait NotesRepository {
    fn notes_snapshot(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<NotesSnapshot, RepositoryError>>;

    /// Finds active (and optionally archived) notes whose title or body contains
    /// the query. Trashed notes never match. Title matches rank first, then the
    /// most recently updated.
    fn search_notes(
        &self,
        workspace_id: WorkspaceId,
        query: &NoteSearchQuery,
    ) -> impl Future<Output = Result<NoteSearchResults, RepositoryError>>;

    /// Metadata-only note listing (no bodies), newest first.
    fn list_notes(
        &self,
        workspace_id: WorkspaceId,
        query: &NoteListQuery,
    ) -> impl Future<Output = Result<NoteList, RepositoryError>>;

    /// Active note folders of the workspace.
    fn list_folders(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<Vec<Folder>, RepositoryError>>;

    fn create_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        draft: FolderDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<Folder, RepositoryError>>;

    fn rename_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        name: &str,
        now: Timestamp,
    ) -> impl Future<Output = Result<Folder, RepositoryError>>;

    fn move_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        new_parent_id: Option<FolderId>,
        now: Timestamp,
    ) -> impl Future<Output = Result<Folder, RepositoryError>>;

    fn delete_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        now: Timestamp,
    ) -> impl Future<Output = Result<DeleteFolderOutcome, RepositoryError>>;

    fn create_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        draft: NoteDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<Note, RepositoryError>>;

    fn get_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
    ) -> impl Future<Output = Result<Option<Note>, RepositoryError>>;

    fn update_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        patch: NoteUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<Note, RepositoryError>>;

    fn trash_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Note, RepositoryError>>;

    fn archive_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Note, RepositoryError>>;

    fn unarchive_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Note, RepositoryError>>;

    fn restore_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Note, RepositoryError>>;

    fn permanently_delete_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn empty_trash(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<usize, RepositoryError>>;
}

/// Persistence contract for the Files explorer, R2 asset metadata, attached
/// notes and folder magic-link shares.
pub trait FilesRepository {
    fn files_snapshot(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<FilesSnapshot, RepositoryError>>;

    fn create_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        draft: FileFolderDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileFolder, RepositoryError>>;

    fn rename_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        name: &str,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileFolder, RepositoryError>>;

    fn move_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        new_parent_id: Option<FileFolderId>,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileFolder, RepositoryError>>;

    fn delete_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        now: Timestamp,
    ) -> impl Future<Output = Result<DeleteFileFolderOutcome, RepositoryError>>;

    fn ensure_file_folder_exists(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn insert_file(
        &self,
        record: NewFileRecord,
    ) -> impl Future<Output = Result<FileAsset, RepositoryError>>;

    fn get_file_record(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
    ) -> impl Future<Output = Result<Option<FileRecord>, RepositoryError>>;

    fn update_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        patch: FileUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileAsset, RepositoryError>>;

    fn archive_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileAsset, RepositoryError>>;

    fn unarchive_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileAsset, RepositoryError>>;

    fn trash_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileAsset, RepositoryError>>;

    fn restore_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileAsset, RepositoryError>>;

    fn permanently_delete_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
    ) -> impl Future<Output = Result<String, RepositoryError>>;

    fn empty_file_trash(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<Vec<String>, RepositoryError>>;

    fn toggle_file_note_link(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
        note_id: NoteId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Vec<NoteId>, RepositoryError>>;

    fn add_file_attached_note(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
        note_id: FileNoteId,
        draft: FileAttachedNoteDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<FileAttachedNote, RepositoryError>>;

    fn delete_file_attached_note(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
        note_id: FileNoteId,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn list_folder_shares(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
    ) -> impl Future<Output = Result<Vec<FolderShare>, RepositoryError>>;

    #[allow(clippy::too_many_arguments)]
    fn create_folder_share(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
        id: FolderShareId,
        token: String,
        password_hash: Option<String>,
        password_salt: Option<String>,
        expires_at: Option<Timestamp>,
        now: Timestamp,
    ) -> impl Future<Output = Result<FolderShare, RepositoryError>>;

    fn update_folder_share(
        &self,
        workspace_id: WorkspaceId,
        share_id: FolderShareId,
        password_update: Option<Option<(String, String)>>,
        expires_at_update: Option<Option<Timestamp>>,
        now: Timestamp,
    ) -> impl Future<Output = Result<FolderShare, RepositoryError>>;

    fn revoke_folder_share(
        &self,
        workspace_id: WorkspaceId,
        share_id: FolderShareId,
        now: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn find_share_by_token(
        &self,
        token: &str,
    ) -> impl Future<Output = Result<Option<FolderShareRecord>, RepositoryError>>;

    fn create_share_grant(
        &self,
        id: ShareGrantId,
        share_id: FolderShareId,
        token_hash: &str,
        now: Timestamp,
        expires_at: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn has_valid_share_grant(
        &self,
        share_id: FolderShareId,
        token_hash: &str,
        now: Timestamp,
    ) -> impl Future<Output = Result<bool, RepositoryError>>;

    fn get_shared_folder_tree(
        &self,
        workspace_id: WorkspaceId,
        root_folder_id: FileFolderId,
    ) -> impl Future<
        Output = Result<(FileFolder, Vec<FileFolder>, Vec<PublicSharedFile>), RepositoryError>,
    >;

    fn get_shared_file_record(
        &self,
        workspace_id: WorkspaceId,
        root_folder_id: FileFolderId,
        file_id: FileId,
    ) -> impl Future<Output = Result<Option<FileRecord>, RepositoryError>>;
}

/// Persistence contract for Projects, Kanban board columns, tasks, subtasks,
/// milestones and project-note/file links.
pub trait ProjectsRepository {
    fn projects_snapshot(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<ProjectsSnapshot, RepositoryError>>;

    fn list_projects(
        &self,
        workspace_id: WorkspaceId,
        filter: ProjectListFilter,
    ) -> impl Future<Output = Result<Vec<ProjectDetails>, RepositoryError>>;

    fn get_project_details(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Option<ProjectDetails>, RepositoryError>>;

    fn create_project(
        &self,
        workspace_id: WorkspaceId,
        id: ProjectId,
        default_column_ids: [BoardColumnId; 3],
        draft: ProjectDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<ProjectDetails, RepositoryError>>;

    fn update_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        patch: ProjectUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<Project, RepositoryError>>;

    fn archive_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Project, RepositoryError>>;

    fn unarchive_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Project, RepositoryError>>;

    fn trash_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Project, RepositoryError>>;

    fn restore_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> impl Future<Output = Result<ProjectDetails, RepositoryError>>;

    fn permanently_delete_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn empty_project_trash(
        &self,
        workspace_id: WorkspaceId,
    ) -> impl Future<Output = Result<usize, RepositoryError>>;

    fn create_board_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        id: BoardColumnId,
        draft: BoardColumnDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<BoardColumn, RepositoryError>>;

    fn update_board_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        column_id: BoardColumnId,
        patch: BoardColumnUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<BoardColumn, RepositoryError>>;

    fn reorder_board_columns(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        ordered_column_ids: Vec<BoardColumnId>,
        now: Timestamp,
    ) -> impl Future<Output = Result<Vec<BoardColumn>, RepositoryError>>;

    fn delete_board_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        column_id: BoardColumnId,
        move_to_column_id: Option<BoardColumnId>,
        now: Timestamp,
    ) -> impl Future<Output = Result<DeleteColumnOutcome, RepositoryError>>;

    fn create_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        id: TaskId,
        draft: TaskDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<Task, RepositoryError>>;

    fn get_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
    ) -> impl Future<Output = Result<Option<Task>, RepositoryError>>;

    fn update_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        patch: TaskUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<Task, RepositoryError>>;

    fn move_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        target_column_id: BoardColumnId,
        before_task_id: Option<TaskId>,
        now: Timestamp,
    ) -> impl Future<Output = Result<MoveTaskOutcome, RepositoryError>>;

    fn delete_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        now: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn create_subtask(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        id: SubtaskId,
        draft: SubtaskDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<TaskSubtask, RepositoryError>>;

    fn update_subtask(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        patch: SubtaskUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<TaskSubtask, RepositoryError>>;

    fn delete_subtask(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        now: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn create_milestone(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        id: MilestoneId,
        draft: MilestoneDraft,
        now: Timestamp,
    ) -> impl Future<Output = Result<ProjectMilestone, RepositoryError>>;

    fn update_milestone(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        milestone_id: MilestoneId,
        patch: MilestoneUpdate,
        now: Timestamp,
    ) -> impl Future<Output = Result<ProjectMilestone, RepositoryError>>;

    fn delete_milestone(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        milestone_id: MilestoneId,
        now: Timestamp,
    ) -> impl Future<Output = Result<(), RepositoryError>>;

    fn toggle_project_note_link(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        note_id: NoteId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Vec<NoteId>, RepositoryError>>;

    fn toggle_project_file_link(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        file_id: FileId,
        now: Timestamp,
    ) -> impl Future<Output = Result<Vec<FileId>, RepositoryError>>;
}
