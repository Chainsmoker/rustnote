use std::str::FromStr;

use serde::Deserialize;
use workspace_core::{
    Account, AccountId, AccountRecord, AccountRole, ApiKeyId, ApiKeyInfo, ApiKeyScope, BoardColumn,
    BoardColumnId, DateOnly, Email, EntityName, FileAsset, FileAttachedNote, FileFolder,
    FileFolderId, FileId, FileKind, FileNoteFormat, FileNoteId, FileRecord, Folder, FolderId,
    FolderShare, FolderShareId, FolderShareRecord, MarkdownText, MilestoneId, Note, NoteBody,
    NoteId, NoteSearchHit, NoteSummary, Priority, Project, ProjectId, ProjectKey, ProjectMilestone,
    ProjectStatus, RepositoryError, Revision, SessionId, SessionInfo, StatusCategory, SubtaskId,
    SummaryText, TagName, Task, TaskId, TaskSubtask, Timestamp, Workspace, WorkspaceId,
    snippet_from_excerpt,
};

fn parse_field<T>(raw: String, field: &str) -> Result<T, RepositoryError>
where
    T: FromStr,
    T::Err: std::fmt::Display,
{
    raw.parse::<T>()
        .map_err(|e| RepositoryError::CorruptData(format!("invalid {field}: {e}")))
}

fn parse_opt_field<T>(raw: Option<String>, field: &str) -> Result<Option<T>, RepositoryError>
where
    T: FromStr,
    T::Err: std::fmt::Display,
{
    raw.map(|value| parse_field(value, field)).transpose()
}

fn parse_revision(raw: f64, field: &str) -> Result<Revision, RepositoryError> {
    if !raw.is_finite() || raw < 1.0 || raw.fract() != 0.0 || raw > (u64::MAX as f64) {
        return Err(RepositoryError::CorruptData(format!(
            "invalid {field}: {raw}"
        )));
    }
    Revision::new(raw as u64)
        .map_err(|e| RepositoryError::CorruptData(format!("invalid {field}: {e}")))
}

fn parse_i64(raw: f64, field: &str) -> Result<i64, RepositoryError> {
    if !raw.is_finite() || raw.fract() != 0.0 {
        return Err(RepositoryError::CorruptData(format!(
            "invalid {field}: {raw}"
        )));
    }
    Ok(raw as i64)
}

#[derive(Debug, Deserialize)]
pub(crate) struct AccountRow {
    pub id: String,
    pub email: String,
    pub password_hash: String,
    pub password_salt: String,
    pub display_name: String,
    pub role: String,
    pub created_at: String,
    pub updated_at: String,
}

impl TryFrom<AccountRow> for AccountRecord {
    type Error = RepositoryError;

    fn try_from(row: AccountRow) -> Result<Self, Self::Error> {
        let role = AccountRole::parse(&row.role).ok_or_else(|| {
            RepositoryError::CorruptData(format!("invalid accounts.role: {}", row.role))
        })?;
        let account = Account {
            id: parse_field::<AccountId>(row.id, "accounts.id")?,
            email: Email::new(row.email).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid accounts.email: {e}"))
            })?,
            display_name: EntityName::new(row.display_name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid accounts.display_name: {e}"))
            })?,
            role,
            created_at: parse_field::<Timestamp>(row.created_at, "accounts.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "accounts.updated_at")?,
        };
        Ok(Self {
            account,
            password_hash: row.password_hash,
            password_salt: row.password_salt,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct SessionAccountRow {
    pub session_id: String,
    pub account_id: String,
    pub device_name: String,
    pub session_created_at: String,
    pub expires_at: String,
    pub revoked_at: Option<String>,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub account_created_at: String,
    pub account_updated_at: String,
}

impl TryFrom<SessionAccountRow> for (SessionInfo, Account) {
    type Error = RepositoryError;

    fn try_from(row: SessionAccountRow) -> Result<Self, Self::Error> {
        let account_id = parse_field::<AccountId>(row.account_id, "sessions.account_id")?;
        let role = AccountRole::parse(&row.role).ok_or_else(|| {
            RepositoryError::CorruptData(format!("invalid accounts.role: {}", row.role))
        })?;
        let session = SessionInfo {
            id: parse_field::<SessionId>(row.session_id, "sessions.id")?,
            account_id,
            device_name: EntityName::new(row.device_name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid sessions.device_name: {e}"))
            })?,
            created_at: parse_field::<Timestamp>(row.session_created_at, "sessions.created_at")?,
            expires_at: parse_field::<Timestamp>(row.expires_at, "sessions.expires_at")?,
            revoked_at: parse_opt_field::<Timestamp>(row.revoked_at, "sessions.revoked_at")?,
        };
        let account = Account {
            id: account_id,
            email: Email::new(row.email).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid accounts.email: {e}"))
            })?,
            display_name: EntityName::new(row.display_name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid accounts.display_name: {e}"))
            })?,
            role,
            created_at: parse_field::<Timestamp>(row.account_created_at, "accounts.created_at")?,
            updated_at: parse_field::<Timestamp>(row.account_updated_at, "accounts.updated_at")?,
        };
        Ok((session, account))
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct SessionRow {
    pub id: String,
    pub account_id: String,
    pub device_name: String,
    pub created_at: String,
    pub expires_at: String,
    pub revoked_at: Option<String>,
}

impl TryFrom<SessionRow> for SessionInfo {
    type Error = RepositoryError;

    fn try_from(row: SessionRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<SessionId>(row.id, "sessions.id")?,
            account_id: parse_field::<AccountId>(row.account_id, "sessions.account_id")?,
            device_name: EntityName::new(row.device_name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid sessions.device_name: {e}"))
            })?,
            created_at: parse_field::<Timestamp>(row.created_at, "sessions.created_at")?,
            expires_at: parse_field::<Timestamp>(row.expires_at, "sessions.expires_at")?,
            revoked_at: parse_opt_field::<Timestamp>(row.revoked_at, "sessions.revoked_at")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct ApiKeyRow {
    pub id: String,
    pub account_id: String,
    pub workspace_id: String,
    pub name: String,
    pub key_prefix: String,
    pub scope: String,
    pub last_used_at: Option<String>,
    pub expires_at: Option<String>,
    pub revoked_at: Option<String>,
    pub created_at: String,
}

impl TryFrom<ApiKeyRow> for ApiKeyInfo {
    type Error = RepositoryError;

    fn try_from(row: ApiKeyRow) -> Result<Self, Self::Error> {
        let scope = ApiKeyScope::parse(&row.scope).ok_or_else(|| {
            RepositoryError::CorruptData(format!("invalid api_keys.scope: {}", row.scope))
        })?;
        Ok(Self {
            id: parse_field::<ApiKeyId>(row.id, "api_keys.id")?,
            account_id: parse_field::<AccountId>(row.account_id, "api_keys.account_id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "api_keys.workspace_id")?,
            name: EntityName::new(row.name)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid api_keys.name: {e}")))?,
            key_prefix: row.key_prefix,
            scope,
            last_used_at: parse_opt_field::<Timestamp>(row.last_used_at, "api_keys.last_used_at")?,
            expires_at: parse_opt_field::<Timestamp>(row.expires_at, "api_keys.expires_at")?,
            revoked_at: parse_opt_field::<Timestamp>(row.revoked_at, "api_keys.revoked_at")?,
            created_at: parse_field::<Timestamp>(row.created_at, "api_keys.created_at")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct ApiKeyAccountRow {
    pub id: String,
    pub account_id: String,
    pub workspace_id: String,
    pub name: String,
    pub key_prefix: String,
    pub scope: String,
    pub last_used_at: Option<String>,
    pub expires_at: Option<String>,
    pub revoked_at: Option<String>,
    pub key_created_at: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub account_created_at: String,
    pub account_updated_at: String,
}

impl TryFrom<ApiKeyAccountRow> for (ApiKeyInfo, Account) {
    type Error = RepositoryError;

    fn try_from(row: ApiKeyAccountRow) -> Result<Self, Self::Error> {
        let account_id = parse_field::<AccountId>(row.account_id, "api_keys.account_id")?;
        let role = AccountRole::parse(&row.role).ok_or_else(|| {
            RepositoryError::CorruptData(format!("invalid accounts.role: {}", row.role))
        })?;
        let key = ApiKeyInfo::try_from(ApiKeyRow {
            id: row.id,
            account_id: account_id.to_string(),
            workspace_id: row.workspace_id,
            name: row.name,
            key_prefix: row.key_prefix,
            scope: row.scope,
            last_used_at: row.last_used_at,
            expires_at: row.expires_at,
            revoked_at: row.revoked_at,
            created_at: row.key_created_at,
        })?;
        let account = Account {
            id: account_id,
            email: Email::new(row.email).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid accounts.email: {e}"))
            })?,
            display_name: EntityName::new(row.display_name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid accounts.display_name: {e}"))
            })?,
            role,
            created_at: parse_field::<Timestamp>(row.account_created_at, "accounts.created_at")?,
            updated_at: parse_field::<Timestamp>(row.account_updated_at, "accounts.updated_at")?,
        };
        Ok((key, account))
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct WorkspaceRow {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<WorkspaceRow> for Workspace {
    type Error = RepositoryError;

    fn try_from(row: WorkspaceRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<WorkspaceId>(row.id, "workspaces.id")?,
            name: EntityName::new(row.name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid workspaces.name: {e}"))
            })?,
            created_at: parse_field::<Timestamp>(row.created_at, "workspaces.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "workspaces.updated_at")?,
            revision: parse_revision(row.revision, "workspaces.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct FolderRow {
    pub id: String,
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub project_id: Option<String>,
    pub name: String,
    pub rank: f64,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<FolderRow> for Folder {
    type Error = RepositoryError;

    fn try_from(row: FolderRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<FolderId>(row.id, "folders.id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "folders.workspace_id")?,
            parent_id: parse_opt_field::<FolderId>(row.parent_id, "folders.parent_id")?,
            project_id: parse_opt_field::<ProjectId>(row.project_id, "folders.project_id")?,
            name: EntityName::new(row.name)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid folders.name: {e}")))?,
            rank: parse_i64(row.rank, "folders.rank")?,
            deleted_at: parse_opt_field::<Timestamp>(row.deleted_at, "folders.deleted_at")?,
            created_at: parse_field::<Timestamp>(row.created_at, "folders.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "folders.updated_at")?,
            revision: parse_revision(row.revision, "folders.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct NoteRow {
    pub id: String,
    pub workspace_id: String,
    pub folder_id: Option<String>,
    pub project_id: Option<String>,
    pub title: String,
    pub body_md: String,
    pub favorite: f64,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

/// Row returned by the note search query: metadata plus a bounded body excerpt.
#[derive(Debug, Deserialize)]
pub(crate) struct NoteSearchRow {
    pub id: String,
    pub folder_id: Option<String>,
    pub project_id: Option<String>,
    pub title: String,
    pub archived_at: Option<String>,
    pub updated_at: String,
    pub excerpt: Option<String>,
}

impl NoteSearchRow {
    pub(crate) fn into_hit(self, query: &str) -> Result<NoteSearchHit, RepositoryError> {
        Ok(NoteSearchHit {
            id: parse_field::<NoteId>(self.id, "notes.id")?,
            title: EntityName::new(self.title)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid notes.title: {e}")))?,
            snippet: self
                .excerpt
                .as_deref()
                .and_then(|excerpt| snippet_from_excerpt(excerpt, query)),
            folder_id: parse_opt_field::<FolderId>(self.folder_id, "notes.folder_id")?,
            project_id: parse_opt_field::<ProjectId>(self.project_id, "notes.project_id")?,
            archived: self.archived_at.is_some(),
            updated_at: parse_field::<Timestamp>(self.updated_at, "notes.updated_at")?,
        })
    }
}

/// Row returned by the lightweight note listing (no body).
#[derive(Debug, Deserialize)]
pub(crate) struct NoteSummaryRow {
    pub id: String,
    pub title: String,
    pub folder_id: Option<String>,
    pub project_id: Option<String>,
    pub favorite: f64,
    pub archived_at: Option<String>,
    pub revision: f64,
    pub updated_at: String,
}

impl TryFrom<NoteSummaryRow> for NoteSummary {
    type Error = RepositoryError;

    fn try_from(row: NoteSummaryRow) -> Result<Self, Self::Error> {
        let revision = u64::try_from(row.revision as i64)
            .ok()
            .and_then(|value| Revision::new(value).ok())
            .ok_or_else(|| {
                RepositoryError::CorruptData(format!("invalid notes.revision: {}", row.revision))
            })?;
        Ok(Self {
            id: parse_field::<NoteId>(row.id, "notes.id")?,
            title: EntityName::new(row.title)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid notes.title: {e}")))?,
            folder_id: parse_opt_field::<FolderId>(row.folder_id, "notes.folder_id")?,
            project_id: parse_opt_field::<ProjectId>(row.project_id, "notes.project_id")?,
            favorite: row.favorite == 1.0,
            archived: row.archived_at.is_some(),
            revision,
            updated_at: parse_field::<Timestamp>(row.updated_at, "notes.updated_at")?,
        })
    }
}

impl TryFrom<NoteRow> for Note {
    type Error = RepositoryError;

    fn try_from(row: NoteRow) -> Result<Self, Self::Error> {
        let favorite = if row.favorite == 0.0 {
            false
        } else if row.favorite == 1.0 {
            true
        } else {
            return Err(RepositoryError::CorruptData(format!(
                "invalid notes.favorite: {}",
                row.favorite
            )));
        };

        Ok(Self {
            id: parse_field::<NoteId>(row.id, "notes.id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "notes.workspace_id")?,
            folder_id: parse_opt_field::<FolderId>(row.folder_id, "notes.folder_id")?,
            project_id: parse_opt_field::<ProjectId>(row.project_id, "notes.project_id")?,
            title: EntityName::new(row.title)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid notes.title: {e}")))?,
            body_md: NoteBody::new(row.body_md)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid notes.body_md: {e}")))?,
            favorite,
            archived_at: parse_opt_field::<Timestamp>(row.archived_at, "notes.archived_at")?,
            deleted_at: parse_opt_field::<Timestamp>(row.deleted_at, "notes.deleted_at")?,
            created_at: parse_field::<Timestamp>(row.created_at, "notes.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "notes.updated_at")?,
            revision: parse_revision(row.revision, "notes.revision")?,
        })
    }
}

fn parse_u64(raw: f64, field: &str) -> Result<u64, RepositoryError> {
    if !raw.is_finite() || raw < 0.0 || raw.fract() != 0.0 || raw > (u64::MAX as f64) {
        return Err(RepositoryError::CorruptData(format!(
            "invalid {field}: {raw}"
        )));
    }
    Ok(raw as u64)
}

#[derive(Debug, Deserialize)]
pub(crate) struct FileFolderRow {
    pub id: String,
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<FileFolderRow> for FileFolder {
    type Error = RepositoryError;

    fn try_from(row: FileFolderRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<FileFolderId>(row.id, "file_folders.id")?,
            workspace_id: parse_field::<WorkspaceId>(
                row.workspace_id,
                "file_folders.workspace_id",
            )?,
            parent_id: parse_opt_field::<FileFolderId>(row.parent_id, "file_folders.parent_id")?,
            name: EntityName::new(row.name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid file_folders.name: {e}"))
            })?,
            created_at: parse_field::<Timestamp>(row.created_at, "file_folders.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "file_folders.updated_at")?,
            revision: parse_revision(row.revision, "file_folders.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct FileRow {
    pub id: String,
    pub workspace_id: String,
    pub folder_id: Option<String>,
    pub name: String,
    pub mime_type: String,
    pub kind: String,
    pub size_bytes: f64,
    pub sha256: String,
    pub r2_key: String,
    pub favorite: f64,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<FileRow> for FileRecord {
    type Error = RepositoryError;

    fn try_from(row: FileRow) -> Result<Self, Self::Error> {
        let file = FileAsset {
            id: parse_field::<FileId>(row.id, "files.id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "files.workspace_id")?,
            folder_id: parse_opt_field::<FileFolderId>(row.folder_id, "files.folder_id")?,
            name: EntityName::new(row.name)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid files.name: {e}")))?,
            mime_type: row.mime_type,
            kind: parse_field::<FileKind>(row.kind, "files.kind")?,
            size_bytes: parse_u64(row.size_bytes, "files.size_bytes")?,
            sha256: row.sha256,
            favorite: parse_bool_flag(row.favorite, "files.favorite")?,
            archived_at: parse_opt_field::<Timestamp>(row.archived_at, "files.archived_at")?,
            deleted_at: parse_opt_field::<Timestamp>(row.deleted_at, "files.deleted_at")?,
            created_at: parse_field::<Timestamp>(row.created_at, "files.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "files.updated_at")?,
            revision: parse_revision(row.revision, "files.revision")?,
            linked_note_ids: Vec::new(),
            attached_notes: Vec::new(),
        };
        Ok(Self {
            file,
            r2_key: row.r2_key,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct FileNoteLinkRow {
    pub file_id: String,
    pub note_id: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct FileAttachedNoteRow {
    pub id: String,
    pub file_id: String,
    pub workspace_id: String,
    pub title: String,
    pub format: String,
    pub body: String,
    pub created_at: String,
}

impl TryFrom<FileAttachedNoteRow> for FileAttachedNote {
    type Error = RepositoryError;

    fn try_from(row: FileAttachedNoteRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<FileNoteId>(row.id, "file_notes.id")?,
            file_id: parse_field::<FileId>(row.file_id, "file_notes.file_id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "file_notes.workspace_id")?,
            title: EntityName::new(row.title).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid file_notes.title: {e}"))
            })?,
            format: parse_field::<FileNoteFormat>(row.format, "file_notes.format")?,
            body: MarkdownText::new(row.body).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid file_notes.body: {e}"))
            })?,
            created_at: parse_field::<Timestamp>(row.created_at, "file_notes.created_at")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct FolderShareRow {
    pub id: String,
    pub workspace_id: String,
    pub folder_id: String,
    pub token: String,
    pub password_hash: Option<String>,
    pub password_salt: Option<String>,
    pub expires_at: Option<String>,
    pub revoked_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl TryFrom<FolderShareRow> for FolderShareRecord {
    type Error = RepositoryError;

    fn try_from(row: FolderShareRow) -> Result<Self, Self::Error> {
        let has_password = row.password_hash.is_some() && row.password_salt.is_some();
        let share = FolderShare {
            id: parse_field::<FolderShareId>(row.id, "folder_shares.id")?,
            workspace_id: parse_field::<WorkspaceId>(
                row.workspace_id,
                "folder_shares.workspace_id",
            )?,
            folder_id: parse_field::<FileFolderId>(row.folder_id, "folder_shares.folder_id")?,
            token: row.token,
            has_password,
            expires_at: parse_opt_field::<Timestamp>(row.expires_at, "folder_shares.expires_at")?,
            revoked_at: parse_opt_field::<Timestamp>(row.revoked_at, "folder_shares.revoked_at")?,
            created_at: parse_field::<Timestamp>(row.created_at, "folder_shares.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "folder_shares.updated_at")?,
        };
        Ok(Self {
            share,
            password_hash: row.password_hash,
            password_salt: row.password_salt,
        })
    }
}

fn parse_bool_flag(raw: f64, field: &str) -> Result<bool, RepositoryError> {
    if raw == 0.0 {
        Ok(false)
    } else if raw == 1.0 {
        Ok(true)
    } else {
        Err(RepositoryError::CorruptData(format!(
            "invalid {field}: {raw}"
        )))
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct ProjectRow {
    pub id: String,
    pub workspace_id: String,
    pub project_key: String,
    pub name: String,
    pub summary: String,
    pub description_md: String,
    pub status: String,
    pub priority: String,
    pub target_date: Option<String>,
    pub favorite: f64,
    pub next_task_seq: f64,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<ProjectRow> for Project {
    type Error = RepositoryError;

    fn try_from(row: ProjectRow) -> Result<Self, Self::Error> {
        let next_task_seq = parse_u64(row.next_task_seq, "projects.next_task_seq")?;
        if next_task_seq < 1 {
            return Err(RepositoryError::CorruptData(
                "invalid projects.next_task_seq: must be >= 1".to_owned(),
            ));
        }
        Ok(Self {
            id: parse_field::<ProjectId>(row.id, "projects.id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "projects.workspace_id")?,
            key: ProjectKey::new(row.project_key).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid projects.project_key: {e}"))
            })?,
            name: EntityName::new(row.name)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid projects.name: {e}")))?,
            summary: SummaryText::new(row.summary).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid projects.summary: {e}"))
            })?,
            description_md: MarkdownText::new(row.description_md).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid projects.description_md: {e}"))
            })?,
            status: parse_field::<ProjectStatus>(row.status, "projects.status")?,
            priority: parse_field::<Priority>(row.priority, "projects.priority")?,
            target_date: parse_opt_field::<DateOnly>(row.target_date, "projects.target_date")?,
            favorite: parse_bool_flag(row.favorite, "projects.favorite")?,
            tags: Vec::new(),
            next_task_seq,
            archived_at: parse_opt_field::<Timestamp>(row.archived_at, "projects.archived_at")?,
            deleted_at: parse_opt_field::<Timestamp>(row.deleted_at, "projects.deleted_at")?,
            created_at: parse_field::<Timestamp>(row.created_at, "projects.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "projects.updated_at")?,
            revision: parse_revision(row.revision, "projects.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct ProjectTagRow {
    pub project_id: String,
    pub tag: String,
}

impl ProjectTagRow {
    pub(crate) fn into_pair(self) -> Result<(String, TagName), RepositoryError> {
        let tag = TagName::new(self.tag)
            .map_err(|e| RepositoryError::CorruptData(format!("invalid project_tags.tag: {e}")))?;
        Ok((self.project_id, tag))
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct BoardColumnRow {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub category: String,
    pub rank: f64,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<BoardColumnRow> for BoardColumn {
    type Error = RepositoryError;

    fn try_from(row: BoardColumnRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<BoardColumnId>(row.id, "project_columns.id")?,
            project_id: parse_field::<ProjectId>(row.project_id, "project_columns.project_id")?,
            name: EntityName::new(row.name).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid project_columns.name: {e}"))
            })?,
            category: parse_field::<StatusCategory>(row.category, "project_columns.category")?,
            rank: parse_i64(row.rank, "project_columns.rank")?,
            created_at: parse_field::<Timestamp>(row.created_at, "project_columns.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "project_columns.updated_at")?,
            revision: parse_revision(row.revision, "project_columns.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct TaskRow {
    pub id: String,
    pub workspace_id: String,
    pub project_id: String,
    pub column_id: String,
    pub identifier: String,
    pub title: String,
    pub description_md: String,
    pub priority: String,
    pub due_date: Option<String>,
    pub rank: f64,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<TaskRow> for Task {
    type Error = RepositoryError;

    fn try_from(row: TaskRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<TaskId>(row.id, "tasks.id")?,
            workspace_id: parse_field::<WorkspaceId>(row.workspace_id, "tasks.workspace_id")?,
            project_id: parse_field::<ProjectId>(row.project_id, "tasks.project_id")?,
            column_id: parse_field::<BoardColumnId>(row.column_id, "tasks.column_id")?,
            identifier: row.identifier,
            title: EntityName::new(row.title)
                .map_err(|e| RepositoryError::CorruptData(format!("invalid tasks.title: {e}")))?,
            description_md: MarkdownText::new(row.description_md).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid tasks.description_md: {e}"))
            })?,
            priority: parse_field::<Priority>(row.priority, "tasks.priority")?,
            due_date: parse_opt_field::<DateOnly>(row.due_date, "tasks.due_date")?,
            rank: parse_i64(row.rank, "tasks.rank")?,
            tags: Vec::new(),
            subtasks: Vec::new(),
            created_at: parse_field::<Timestamp>(row.created_at, "tasks.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "tasks.updated_at")?,
            revision: parse_revision(row.revision, "tasks.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct TaskTagRow {
    pub task_id: String,
    pub tag: String,
}

impl TaskTagRow {
    pub(crate) fn into_pair(self) -> Result<(String, TagName), RepositoryError> {
        let tag = TagName::new(self.tag)
            .map_err(|e| RepositoryError::CorruptData(format!("invalid task_tags.tag: {e}")))?;
        Ok((self.task_id, tag))
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct TaskSubtaskRow {
    pub id: String,
    pub task_id: String,
    pub title: String,
    pub done: f64,
    pub rank: f64,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<TaskSubtaskRow> for TaskSubtask {
    type Error = RepositoryError;

    fn try_from(row: TaskSubtaskRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<SubtaskId>(row.id, "task_subtasks.id")?,
            task_id: parse_field::<TaskId>(row.task_id, "task_subtasks.task_id")?,
            title: EntityName::new(row.title).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid task_subtasks.title: {e}"))
            })?,
            done: parse_bool_flag(row.done, "task_subtasks.done")?,
            rank: parse_i64(row.rank, "task_subtasks.rank")?,
            created_at: parse_field::<Timestamp>(row.created_at, "task_subtasks.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "task_subtasks.updated_at")?,
            revision: parse_revision(row.revision, "task_subtasks.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct MilestoneRow {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub due_date: Option<String>,
    pub done: f64,
    pub rank: f64,
    pub created_at: String,
    pub updated_at: String,
    pub revision: f64,
}

impl TryFrom<MilestoneRow> for ProjectMilestone {
    type Error = RepositoryError;

    fn try_from(row: MilestoneRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: parse_field::<MilestoneId>(row.id, "project_milestones.id")?,
            project_id: parse_field::<ProjectId>(row.project_id, "project_milestones.project_id")?,
            title: EntityName::new(row.title).map_err(|e| {
                RepositoryError::CorruptData(format!("invalid project_milestones.title: {e}"))
            })?,
            due_date: parse_opt_field::<DateOnly>(row.due_date, "project_milestones.due_date")?,
            done: parse_bool_flag(row.done, "project_milestones.done")?,
            rank: parse_i64(row.rank, "project_milestones.rank")?,
            created_at: parse_field::<Timestamp>(row.created_at, "project_milestones.created_at")?,
            updated_at: parse_field::<Timestamp>(row.updated_at, "project_milestones.updated_at")?,
            revision: parse_revision(row.revision, "project_milestones.revision")?,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct ProjectNoteLinkRow {
    pub project_id: String,
    pub note_id: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct ProjectFileLinkRow {
    pub project_id: String,
    pub file_id: String,
}
