use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Error returned when an identifier string is not a valid, non-nil UUID.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IdParseError {
    #[error("identifier is not a valid UUID")]
    Malformed,
    #[error("identifier must not be the nil UUID")]
    Nil,
}

macro_rules! entity_id {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
        #[serde(try_from = "Uuid", into = "Uuid")]
        pub struct $name(Uuid);

        impl $name {
            /// Wraps an existing UUID. The nil UUID is rejected because it is a
            /// common sign of an uninitialized value.
            pub fn new(value: Uuid) -> Result<Self, IdParseError> {
                if value.is_nil() {
                    Err(IdParseError::Nil)
                } else {
                    Ok(Self(value))
                }
            }

            pub fn as_uuid(&self) -> Uuid {
                self.0
            }
        }

        impl TryFrom<Uuid> for $name {
            type Error = IdParseError;

            fn try_from(value: Uuid) -> Result<Self, Self::Error> {
                Self::new(value)
            }
        }

        impl From<$name> for Uuid {
            fn from(value: $name) -> Self {
                value.0
            }
        }

        impl FromStr for $name {
            type Err = IdParseError;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                let uuid = Uuid::try_parse(s).map_err(|_| IdParseError::Malformed)?;
                Self::new(uuid)
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                // Hyphenated lowercase, the canonical form at API boundaries.
                self.0.hyphenated().fmt(f)
            }
        }
    };
}

entity_id!(
    /// Stable identifier of a workspace.
    WorkspaceId
);
entity_id!(
    /// Stable identifier of a project.
    ProjectId
);
entity_id!(
    /// Stable identifier of a folder in the notes tree.
    FolderId
);
entity_id!(
    /// Stable identifier of a Markdown note.
    NoteId
);
entity_id!(
    /// Stable identifier of an optional sync account.
    AccountId
);
entity_id!(
    /// Stable identifier of an authenticated sync session.
    SessionId
);
entity_id!(
    /// Stable identifier of a workspace API key.
    ApiKeyId
);
entity_id!(
    /// Stable identifier of a syncing client device.
    DeviceId
);
entity_id!(
    /// Stable idempotency key for a single sync operation.
    OperationId
);
entity_id!(
    /// Stable identifier of a folder in the file explorer.
    FileFolderId
);
entity_id!(
    /// Stable identifier of a stored file asset.
    FileId
);
entity_id!(
    /// Stable identifier of an inline note attached to a file.
    FileNoteId
);
entity_id!(
    /// Stable identifier of a folder magic-link share.
    FolderShareId
);
entity_id!(
    /// Stable identifier of an unlocked share access grant.
    ShareGrantId
);
entity_id!(
    /// Stable identifier of a project Kanban board column.
    BoardColumnId
);
entity_id!(
    /// Stable identifier of a project task.
    TaskId
);
entity_id!(
    /// Stable identifier of a task subtask checklist item.
    SubtaskId
);
entity_id!(
    /// Stable identifier of a project milestone.
    MilestoneId
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_canonical_uuid() {
        let id: ProjectId = "0193b6a2-58f1-7c3e-9a51-2f0d6c1b7e40".parse().unwrap();
        assert_eq!(id.to_string(), "0193b6a2-58f1-7c3e-9a51-2f0d6c1b7e40");
    }

    #[test]
    fn rejects_nil_and_malformed() {
        assert_eq!(
            "00000000-0000-0000-0000-000000000000".parse::<WorkspaceId>(),
            Err(IdParseError::Nil)
        );
        assert_eq!(
            "not-a-uuid".parse::<WorkspaceId>(),
            Err(IdParseError::Malformed)
        );
    }

    #[test]
    fn nil_is_rejected_during_deserialization() {
        let result: Result<ProjectId, _> =
            serde_json::from_str("\"00000000-0000-0000-0000-000000000000\"");
        assert!(result.is_err());
    }
}
