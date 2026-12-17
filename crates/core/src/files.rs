use std::collections::HashSet;
use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::error::DomainError;
use crate::ids::{FileFolderId, FileId, FileNoteId, FolderShareId, NoteId, WorkspaceId};
use crate::revision::Revision;
use crate::text::{EntityName, MarkdownText, TextError};
use crate::timestamp::Timestamp;

/// Maximum per-file upload size enforced by the centralized API (25 MiB).
pub const MAX_UPLOAD_BYTES: u64 = 25 * 1024 * 1024;

/// Coarse file classification used for explorer filtering and rendering.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    Image,
    Document,
    Markdown,
    Spreadsheet,
    Archive,
}

impl FileKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Image => "image",
            Self::Document => "document",
            Self::Markdown => "markdown",
            Self::Spreadsheet => "spreadsheet",
            Self::Archive => "archive",
        }
    }

    /// Classifies a file deterministically from its filename and MIME type.
    pub fn detect(name: &str, mime_type: &str) -> Self {
        let lower_name = name.trim().to_ascii_lowercase();
        let lower_mime = mime_type.trim().to_ascii_lowercase();

        if lower_mime.starts_with("image/")
            || lower_name.ends_with(".png")
            || lower_name.ends_with(".jpg")
            || lower_name.ends_with(".jpeg")
            || lower_name.ends_with(".webp")
            || lower_name.ends_with(".gif")
            || lower_name.ends_with(".svg")
            || lower_name.ends_with(".avif")
        {
            return Self::Image;
        }

        if lower_mime == "text/markdown"
            || lower_name.ends_with(".md")
            || lower_name.ends_with(".markdown")
        {
            return Self::Markdown;
        }

        if lower_mime == "text/csv"
            || lower_mime == "text/tab-separated-values"
            || lower_name.ends_with(".csv")
            || lower_name.ends_with(".tsv")
        {
            return Self::Spreadsheet;
        }

        if lower_mime == "application/zip"
            || lower_mime == "application/x-tar"
            || lower_mime == "application/gzip"
            || lower_mime == "application/x-7z-compressed"
            || lower_mime == "application/vnd.rar"
            || lower_name.ends_with(".zip")
            || lower_name.ends_with(".tar")
            || lower_name.ends_with(".gz")
            || lower_name.ends_with(".tgz")
            || lower_name.ends_with(".7z")
            || lower_name.ends_with(".rar")
        {
            return Self::Archive;
        }

        Self::Document
    }
}

impl FromStr for FileKind {
    type Err = TextError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "image" => Ok(Self::Image),
            "document" => Ok(Self::Document),
            "markdown" => Ok(Self::Markdown),
            "spreadsheet" => Ok(Self::Spreadsheet),
            "archive" => Ok(Self::Archive),
            _ => Err(TextError::ControlCharacters),
        }
    }
}

/// Validates a folder or file display name so it never contains path separators
/// or relative directory segments.
pub fn validate_explorer_name(field: &'static str, raw: &str) -> Result<EntityName, DomainError> {
    let entity = EntityName::new(raw).map_err(|e| DomainError::field(field, e))?;
    let s = entity.as_str();
    if s == "." || s == ".." || s.contains('/') || s.contains('\\') {
        return Err(DomainError::field(field, TextError::ControlCharacters));
    }
    Ok(entity)
}

/// Sanitizes an uploaded MIME type string. Falls back to `application/octet-stream`
/// when missing or containing invalid characters.
pub fn normalize_mime_type(raw: &str) -> String {
    let trimmed = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if trimmed.is_empty()
        || trimmed.len() > 127
        || !trimmed.contains('/')
        || trimmed
            .bytes()
            .any(|b| !(b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'+' | b'.')))
    {
        "application/octet-stream".to_owned()
    } else {
        trimmed
    }
}

/// Unvalidated input for creating a folder in the file explorer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileFolderDraft {
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<FileFolderId>,
}

impl FileFolderDraft {
    pub fn validate(self) -> Result<(EntityName, Option<FileFolderId>), DomainError> {
        let name = validate_explorer_name("name", &self.name)?;
        Ok((name, self.parent_id))
    }
}

/// Hierarchical folder in the Files explorer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileFolder {
    pub id: FileFolderId,
    pub workspace_id: WorkspaceId,
    pub parent_id: Option<FileFolderId>,
    pub name: EntityName,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl FileFolder {
    pub fn create(
        id: FileFolderId,
        workspace_id: WorkspaceId,
        draft: FileFolderDraft,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let (name, parent_id) = draft.validate()?;
        if parent_id == Some(id) {
            return Err(DomainError::FolderCycle);
        }
        Ok(Self {
            id,
            workspace_id,
            parent_id,
            name,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        })
    }

    pub fn rename(&mut self, name: &str, now: Timestamp) -> Result<bool, DomainError> {
        let name = validate_explorer_name("name", name)?;
        if self.name == name {
            return Ok(false);
        }
        self.touch(now)?;
        self.name = name;
        Ok(true)
    }

    pub fn move_to(
        &mut self,
        new_parent_id: Option<FileFolderId>,
        mut parent_of: impl FnMut(FileFolderId) -> Option<FileFolderId>,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        if let Some(target) = new_parent_id {
            ensure_no_file_folder_cycle(self.id, target, &mut parent_of)?;
        }
        if self.parent_id == new_parent_id {
            return Ok(false);
        }
        self.touch(now)?;
        self.parent_id = new_parent_id;
        Ok(true)
    }

    fn touch(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        Ok(())
    }
}

/// Verifies placing `folder_id` under `target_parent_id` introduces no cycle.
pub fn ensure_no_file_folder_cycle(
    folder_id: FileFolderId,
    target_parent_id: FileFolderId,
    parent_of: &mut impl FnMut(FileFolderId) -> Option<FileFolderId>,
) -> Result<(), DomainError> {
    let mut visited = HashSet::new();
    let mut cursor = Some(target_parent_id);
    while let Some(current) = cursor {
        if current == folder_id {
            return Err(DomainError::FolderCycle);
        }
        if !visited.insert(current) {
            return Err(DomainError::FolderCycle);
        }
        cursor = parent_of(current);
    }
    Ok(())
}

/// Format of an inline quick note attached directly to a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileNoteFormat {
    Md,
    Txt,
}

impl FileNoteFormat {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Md => "md",
            Self::Txt => "txt",
        }
    }
}

impl FromStr for FileNoteFormat {
    type Err = TextError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "md" => Ok(Self::Md),
            "txt" => Ok(Self::Txt),
            _ => Err(TextError::ControlCharacters),
        }
    }
}

/// Inline note attached directly to a file asset.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileAttachedNote {
    pub id: FileNoteId,
    pub file_id: FileId,
    pub workspace_id: WorkspaceId,
    pub title: EntityName,
    pub format: FileNoteFormat,
    pub body: MarkdownText,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileAttachedNoteDraft {
    pub title: String,
    pub format: FileNoteFormat,
    pub body: String,
}

impl FileAttachedNote {
    pub fn create(
        id: FileNoteId,
        file_id: FileId,
        workspace_id: WorkspaceId,
        draft: FileAttachedNoteDraft,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let title = EntityName::new(&draft.title).map_err(|e| DomainError::field("title", e))?;
        let trimmed_body = draft.body.trim();
        if trimmed_body.is_empty() {
            return Err(DomainError::field("body", TextError::Empty));
        }
        let body = MarkdownText::new(trimmed_body).map_err(|e| DomainError::field("body", e))?;
        Ok(Self {
            id,
            file_id,
            workspace_id,
            title,
            format: draft.format,
            body,
            created_at: now,
        })
    }
}

/// Public file metadata returned over `/api/v1` (without exposing internal R2 keys).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileAsset {
    pub id: FileId,
    pub workspace_id: WorkspaceId,
    pub folder_id: Option<FileFolderId>,
    pub name: EntityName,
    pub mime_type: String,
    pub kind: FileKind,
    pub size_bytes: u64,
    pub sha256: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub archived_at: Option<Timestamp>,
    #[serde(default)]
    pub deleted_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
    #[serde(default)]
    pub linked_note_ids: Vec<NoteId>,
    #[serde(default)]
    pub attached_notes: Vec<FileAttachedNote>,
}

/// Full persistence record including private R2 object key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileRecord {
    pub file: FileAsset,
    pub r2_key: String,
}

/// Validated metadata for persisting a newly uploaded file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewFileRecord {
    pub id: FileId,
    pub workspace_id: WorkspaceId,
    pub folder_id: Option<FileFolderId>,
    pub name: EntityName,
    pub mime_type: String,
    pub kind: FileKind,
    pub size_bytes: u64,
    pub sha256: String,
    pub r2_key: String,
    pub now: Timestamp,
}

impl NewFileRecord {
    #[allow(clippy::too_many_arguments)]
    pub fn build(
        id: FileId,
        workspace_id: WorkspaceId,
        folder_id: Option<FileFolderId>,
        raw_name: &str,
        raw_mime: &str,
        size_bytes: u64,
        sha256: String,
        r2_key: String,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let name = validate_explorer_name("name", raw_name)?;
        if size_bytes > MAX_UPLOAD_BYTES {
            return Err(DomainError::field(
                "file",
                TextError::TooLong {
                    max: MAX_UPLOAD_BYTES as usize,
                },
            ));
        }
        let mime_type = normalize_mime_type(raw_mime);
        let kind = FileKind::detect(name.as_str(), &mime_type);
        Ok(Self {
            id,
            workspace_id,
            folder_id,
            name,
            mime_type,
            kind,
            size_bytes,
            sha256,
            r2_key,
            now,
        })
    }
}

/// Partial update for renaming or moving an existing file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileUpdate {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default, deserialize_with = "crate::note::deserialize_double_option")]
    pub folder_id: Option<Option<FileFolderId>>,
    #[serde(default)]
    pub favorite: Option<bool>,
}

impl FileAsset {
    pub fn is_archived(&self) -> bool {
        self.archived_at.is_some()
    }

    pub fn is_trashed(&self) -> bool {
        self.deleted_at.is_some()
    }

    pub fn ensure_editable(&self) -> Result<(), DomainError> {
        if self.is_trashed() {
            Err(DomainError::FileTrashed)
        } else if self.is_archived() {
            Err(DomainError::FileArchived)
        } else {
            Ok(())
        }
    }

    pub fn apply_update(&mut self, patch: FileUpdate, now: Timestamp) -> Result<bool, DomainError> {
        self.ensure_editable()?;
        let next_name = match patch.name {
            Some(ref raw) => Some(validate_explorer_name("name", raw)?),
            None => None,
        };

        let mut changed = false;
        if let Some(name) = next_name
            && self.name != name
        {
            self.name = name;
            self.kind = FileKind::detect(self.name.as_str(), &self.mime_type);
            changed = true;
        }
        if let Some(folder_id) = patch.folder_id
            && self.folder_id != folder_id
        {
            self.folder_id = folder_id;
            changed = true;
        }
        if let Some(favorite) = patch.favorite
            && self.favorite != favorite
        {
            self.favorite = favorite;
            changed = true;
        }

        if changed {
            self.touch(now)?;
        }
        Ok(changed)
    }

    pub fn archive(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.ensure_editable()?;
        self.touch(now)?;
        self.archived_at = Some(self.updated_at);
        Ok(())
    }

    pub fn unarchive(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::FileTrashed);
        }
        if !self.is_archived() {
            return Err(DomainError::FileNotArchived);
        }
        self.touch(now)?;
        self.archived_at = None;
        Ok(())
    }

    pub fn trash(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::FileTrashed);
        }
        self.touch(now)?;
        self.deleted_at = Some(self.updated_at);
        Ok(())
    }

    pub fn restore(
        &mut self,
        target_folder_id: Option<FileFolderId>,
        now: Timestamp,
    ) -> Result<(), DomainError> {
        if !self.is_trashed() {
            return Err(DomainError::FileNotTrashed);
        }
        self.touch(now)?;
        self.deleted_at = None;
        self.archived_at = None;
        self.folder_id = target_folder_id;
        Ok(())
    }

    fn touch(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        Ok(())
    }
}

/// Passphrase protecting a shared folder magic link (min 4 chars, max 128 chars).
#[derive(Clone, PartialEq, Eq)]
pub struct SharePassword(String);

impl SharePassword {
    pub const MIN_CHARS: usize = 4;
    pub const MAX_CHARS: usize = 128;

    pub fn new(raw: impl Into<String>) -> Result<Self, DomainError> {
        let value = raw.into();
        let count = value.chars().count();
        if value.trim().is_empty() || count < Self::MIN_CHARS {
            return Err(DomainError::field("password", TextError::Empty));
        }
        if count > Self::MAX_CHARS {
            return Err(DomainError::field(
                "password",
                TextError::TooLong {
                    max: Self::MAX_CHARS,
                },
            ));
        }
        if value.chars().any(char::is_control) {
            return Err(DomainError::field("password", TextError::ControlCharacters));
        }
        Ok(Self(value))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SharePassword {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SharePassword([REDACTED])")
    }
}

/// Magic link metadata returned to the authenticated workspace owner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FolderShare {
    pub id: FolderShareId,
    pub workspace_id: WorkspaceId,
    pub folder_id: FileFolderId,
    pub token: String,
    pub has_password: bool,
    pub expires_at: Option<Timestamp>,
    pub revoked_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl FolderShare {
    pub fn is_active(&self, now: Timestamp) -> bool {
        if self.revoked_at.is_some() {
            return false;
        }
        match self.expires_at {
            Some(exp) => now < exp,
            None => true,
        }
    }
}

/// Full share record stored in D1 including optional PBKDF2 password credentials.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderShareRecord {
    pub share: FolderShare,
    pub password_hash: Option<String>,
    pub password_salt: Option<String>,
}

/// Public summary of a shared folder returned when no login is required.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicSharedFile {
    pub id: FileId,
    pub folder_id: Option<FileFolderId>,
    pub name: EntityName,
    pub mime_type: String,
    pub kind: FileKind,
    pub size_bytes: u64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl From<&FileAsset> for PublicSharedFile {
    fn from(file: &FileAsset) -> Self {
        Self {
            id: file.id,
            folder_id: file.folder_id,
            name: file.name.clone(),
            mime_type: file.mime_type.clone(),
            kind: file.kind,
            size_bytes: file.size_bytes,
            created_at: file.created_at,
            updated_at: file.updated_at,
        }
    }
}

/// Public response for `GET /api/v1/shares/:token` and `POST /api/v1/shares/:token/unlock`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum PublicShareResponse {
    PasswordRequired {
        folder_name: EntityName,
        expires_at: Option<Timestamp>,
    },
    Unlocked {
        root_folder: FileFolder,
        folders: Vec<FileFolder>,
        files: Vec<PublicSharedFile>,
        expires_at: Option<Timestamp>,
        #[serde(skip_serializing_if = "Option::is_none")]
        grant_token: Option<String>,
    },
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn ts(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    fn ws_id() -> WorkspaceId {
        "0193b6a2-0000-7000-8000-000000000001".parse().unwrap()
    }

    fn ff_id(suffix: &str) -> FileFolderId {
        format!("0193b6a2-0000-7000-8000-000000000{suffix}")
            .parse()
            .unwrap()
    }

    #[test]
    fn detects_file_kinds_from_extension_and_mime() {
        assert_eq!(FileKind::detect("lake.webp", "image/webp"), FileKind::Image);
        assert_eq!(
            FileKind::detect("README.MD", "application/octet-stream"),
            FileKind::Markdown
        );
        assert_eq!(
            FileKind::detect("inventory.csv", "text/plain"),
            FileKind::Spreadsheet
        );
        assert_eq!(
            FileKind::detect("bundle.zip", "application/zip"),
            FileKind::Archive
        );
        assert_eq!(
            FileKind::detect("brief.pdf", "application/pdf"),
            FileKind::Document
        );
    }

    #[test]
    fn explorer_names_reject_slashes_and_dot_segments() {
        assert!(validate_explorer_name("name", "Exports").is_ok());
        assert!(validate_explorer_name("name", "a/b").is_err());
        assert!(validate_explorer_name("name", r"a\b").is_err());
        assert!(validate_explorer_name("name", ".").is_err());
        assert!(validate_explorer_name("name", "..").is_err());
    }

    #[test]
    fn file_folder_move_prevents_cycles() {
        let a = ff_id("101");
        let b = ff_id("102");
        let c = ff_id("103");
        let parents: HashMap<FileFolderId, Option<FileFolderId>> =
            HashMap::from([(a, None), (b, Some(a)), (c, Some(b))]);
        let lookup = |id| parents.get(&id).copied().flatten();

        let mut folder_a = FileFolder::create(
            a,
            ws_id(),
            FileFolderDraft {
                name: "A".into(),
                parent_id: None,
            },
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap();

        assert_eq!(
            folder_a.move_to(Some(a), lookup, ts("2026-01-02T00:00:00Z")),
            Err(DomainError::FolderCycle)
        );
        assert_eq!(
            folder_a.move_to(Some(c), lookup, ts("2026-01-02T00:00:00Z")),
            Err(DomainError::FolderCycle)
        );
    }

    #[test]
    fn share_password_redacts_debug_and_validates_bounds() {
        let pwd = SharePassword::new("secret-pass").unwrap();
        assert_eq!(format!("{pwd:?}"), "SharePassword([REDACTED])");
        assert!(SharePassword::new("123").is_err());
        assert!(SharePassword::new("    ").is_err());
        assert!(SharePassword::new("bad\npass").is_err());
    }

    #[test]
    fn file_archive_and_trash_lifecycle() {
        let mut asset = FileAsset {
            id: "0193b6a2-0000-7000-8000-000000000301".parse().unwrap(),
            workspace_id: ws_id(),
            folder_id: Some(ff_id("101")),
            name: EntityName::new("spec.pdf").unwrap(),
            mime_type: "application/pdf".into(),
            kind: FileKind::Document,
            size_bytes: 128,
            sha256: "abc".into(),
            favorite: false,
            archived_at: None,
            deleted_at: None,
            created_at: ts("2026-01-01T00:00:00Z"),
            updated_at: ts("2026-01-01T00:00:00Z"),
            revision: Revision::INITIAL,
            linked_note_ids: Vec::new(),
            attached_notes: Vec::new(),
        };
        let t1 = ts("2026-01-02T00:00:00Z");
        let t2 = ts("2026-01-03T00:00:00Z");
        let t3 = ts("2026-01-04T00:00:00Z");

        assert_eq!(asset.unarchive(t1), Err(DomainError::FileNotArchived));
        asset.archive(t1).unwrap();
        assert!(asset.is_archived());
        assert_eq!(
            asset.apply_update(
                FileUpdate {
                    name: Some("renamed.pdf".into()),
                    folder_id: None,
                    favorite: None,
                },
                t2
            ),
            Err(DomainError::FileArchived)
        );
        asset.unarchive(t2).unwrap();
        assert!(!asset.is_archived());
        assert!(
            asset
                .apply_update(
                    FileUpdate {
                        favorite: Some(true),
                        ..Default::default()
                    },
                    t2,
                )
                .unwrap()
        );
        assert!(asset.favorite);

        assert_eq!(asset.restore(None, t2), Err(DomainError::FileNotTrashed));
        asset.trash(t2).unwrap();
        assert!(asset.is_trashed());
        assert_eq!(asset.archive(t3), Err(DomainError::FileTrashed));
        asset.restore(None, t3).unwrap();
        assert!(!asset.is_trashed());
        assert_eq!(asset.folder_id, None);
    }
}
