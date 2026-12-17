use serde::Serialize;

use crate::text::TextError;

/// A validation failure attached to a named input field.
///
/// Serialized as `{ "field": "name", "error": { "code": "too_long", "max": 120 } }`
/// so user interfaces can map codes to localized messages.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[error("{field}: {error}")]
pub struct FieldError {
    pub field: &'static str,
    pub error: TextError,
}

/// Errors produced by domain operations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DomainError {
    #[error("invalid input ({} field error(s))", errors.len())]
    Validation { errors: Vec<FieldError> },
    #[error("project is archived and cannot be modified")]
    ProjectArchived,
    #[error("project is not archived")]
    ProjectNotArchived,
    #[error("project is in the trash and cannot be modified")]
    ProjectTrashed,
    #[error("project is not in the trash")]
    ProjectNotTrashed,
    #[error("project must keep at least one board column")]
    LastBoardColumn,
    #[error("board column still contains tasks")]
    ColumnNotEmpty,
    #[error("destination column must differ from deleted column")]
    CannotMoveColumnTasksToSelf,
    #[error("folder cannot be moved into itself or one of its descendants")]
    FolderCycle,
    #[error("folder has been deleted and cannot be modified")]
    FolderDeleted,
    #[error("note is in the trash and cannot be modified")]
    NoteTrashed,
    #[error("note is not in the trash")]
    NoteNotTrashed,
    #[error("note is archived and cannot be modified")]
    NoteArchived,
    #[error("note is not archived")]
    NoteNotArchived,
    #[error("file is archived and cannot be modified")]
    FileArchived,
    #[error("file is not archived")]
    FileNotArchived,
    #[error("file is in the trash and cannot be modified")]
    FileTrashed,
    #[error("file is not in the trash")]
    FileNotTrashed,
    #[error("revision counter overflowed")]
    RevisionOverflow,
}

impl DomainError {
    pub(crate) fn field(field: &'static str, error: TextError) -> Self {
        Self::Validation {
            errors: vec![FieldError { field, error }],
        }
    }
}
