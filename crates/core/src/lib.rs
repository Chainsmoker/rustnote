//! Portable domain core for Workspace.
//!
//! This crate holds authoritative domain rules: entity types, validation and
//! state transitions. It must stay free of platform concerns (filesystem,
//! threads, clocks, randomness, SQL, Tauri, browser or Cloudflare APIs) so it
//! compiles unchanged for native targets and `wasm32-unknown-unknown`.
//!
//! Identifiers and timestamps are supplied by the caller (a platform adapter),
//! which keeps the core deterministic and testable. See ADR 0003.

#![forbid(unsafe_code)]

mod archive;
mod auth;
mod board;
mod error;
mod files;
mod folder;
mod ids;
mod limits;
mod note;
mod note_list;
mod ports;
mod project;
mod revision;
mod search;
mod session_cookie;
mod text;
mod timestamp;
mod workspace;

pub use archive::{
    ArchiveError, EXPORT_FORMAT_NAME, EXPORT_FORMAT_VERSION, ExportAttachment, ExportCounts,
    ExportManifest, ExportedFileEntry, ImportMode, ImportSourceFormat, ImportWorkspaceReport,
    MAX_EXPORT_TOTAL_BYTES, MAX_IMPORT_ENTRIES, MAX_IMPORT_UNCOMPRESSED_BYTES,
    MAX_IMPORT_ZIP_BYTES, ParsedImportAttachment, ParsedImportBundle, VaultFolderDraft,
    VaultNoteDraft, WorkspaceExportBundle, WorkspaceStorageStats, build_workspace_export_zip,
    classify_imported_file, parse_workspace_import_zip, validate_zip_entry_path,
};
pub use auth::{
    Account, AccountRecord, AccountRole, ApiKeyDraft, ApiKeyInfo, ApiKeyScope, AuthValidationError,
    Email, PasswordInput, SessionInfo,
};
pub use board::{
    BOARD_RANK_STEP, BoardColumn, BoardColumnDraft, BoardColumnUpdate, DeleteColumnOutcome,
    MoveTaskOutcome, ProjectDetails, ProjectListFilter, ProjectsSnapshot, RankPlacement,
    RankTargetNotFound, StatusCategory, SubtaskDraft, SubtaskUpdate, Task, TaskDraft, TaskSubtask,
    TaskUpdate, ValidatedTaskDraft, compute_task_rank_placement,
};
pub use error::{DomainError, FieldError};
pub use files::{
    FileAsset, FileAttachedNote, FileAttachedNoteDraft, FileFolder, FileFolderDraft, FileKind,
    FileNoteFormat, FileRecord, FileUpdate, FolderShare, FolderShareRecord, MAX_UPLOAD_BYTES,
    NewFileRecord, PublicShareResponse, PublicSharedFile, SharePassword,
    ensure_no_file_folder_cycle, normalize_mime_type, validate_explorer_name,
};
pub use folder::{Folder, FolderDraft, ensure_no_cycle};
pub use ids::{
    AccountId, ApiKeyId, BoardColumnId, DeviceId, FileFolderId, FileId, FileNoteId, FolderId,
    FolderShareId, IdParseError, MilestoneId, NoteId, OperationId, ProjectId, SessionId,
    ShareGrantId, SubtaskId, TaskId, WorkspaceId,
};
pub use limits::{
    BOOTSTRAP_PER_IP, LOGIN_FAILURES_PER_ACCOUNT, LOGIN_PER_IP, MAX_WORKSPACE_FILE_BYTES,
    QuotaExceeded, RateLimitDecision, RateLimitRule, SHARE_UNLOCK_PER_IP, UPLOADS_PER_WORKSPACE,
    check_storage_quota,
};
pub use note::{Note, NoteDraft, NoteUpdate, ValidatedNoteDraft};
pub use note_list::{
    NOTE_LIST_DEFAULT_LIMIT, NOTE_LIST_MAX_LIMIT, NoteList, NoteListLimitError, NoteListQuery,
    NoteSummary,
};
pub use ports::{
    AuthRepository, DeleteFileFolderOutcome, DeleteFolderOutcome, FilesRepository, FilesSnapshot,
    NotesRepository, NotesSnapshot, ProjectsRepository, RateLimitRepository, RepositoryError,
};
pub use project::{
    MilestoneDraft, MilestoneUpdate, Priority, Project, ProjectDraft, ProjectKey, ProjectMilestone,
    ProjectStatus, ProjectUpdate, SummaryText, TagName, ValidatedProjectDraft, normalize_tags,
};
pub use revision::{Revision, RevisionError};
pub use search::{
    NOTE_SEARCH_DEFAULT_LIMIT, NOTE_SEARCH_EXCERPT_CHARS, NOTE_SEARCH_EXCERPT_LEAD_CHARS,
    NOTE_SEARCH_MAX_LIMIT, NOTE_SEARCH_MAX_QUERY_CHARS, NoteSearchError, NoteSearchHit,
    NoteSearchQuery, NoteSearchResults, escape_like, snippet_from_excerpt,
};
pub use session_cookie::{
    CSRF_HEADER, SESSION_COOKIE_NAME, SameSite, cleared_session_cookie, constant_time_eq,
    parse_cookie, session_cookie,
};
pub use text::{EntityName, MarkdownText, NoteBody, TextError};
pub use timestamp::{DateOnly, DateOnlyError, Timestamp, TimestampError};
pub use workspace::Workspace;

/// Version of the serialized domain contract shared with adapters and UI.
///
/// Bump the major component for breaking changes to serialized shapes.
pub const CONTRACT_VERSION: &str = "0.1.0";
