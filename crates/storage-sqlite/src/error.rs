use workspace_core::DomainError;

/// Errors returned by SQLite persistence operations.
#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error(transparent)]
    Domain(#[from] DomainError),

    #[error("{entity} not found")]
    NotFound { entity: &'static str },

    #[error("referenced {field} does not exist in this workspace")]
    InvalidReference { field: &'static str },

    #[error("database schema version {found} is newer than supported version {supported}")]
    UnsupportedSchemaVersion { found: i32, supported: i32 },

    #[error("stored data violates domain invariants: {0}")]
    CorruptData(String),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
}
