use serde::Serialize;
use worker::Response;
use workspace_core::{AuthValidationError, DomainError, RepositoryError};

#[derive(Debug)]
pub(crate) struct ApiError {
    pub status: u16,
    pub body: serde_json::Value,
}

#[derive(Serialize)]
struct SimpleError<'a> {
    kind: &'a str,
    message: &'a str,
}

impl ApiError {
    pub(crate) fn bad_request(field: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: 400,
            body: serde_json::json!({
                "kind": "invalid_input",
                "field": field,
                "message": message.into(),
            }),
        }
    }

    pub(crate) fn malformed_json(message: impl Into<String>) -> Self {
        Self {
            status: 400,
            body: serde_json::json!({
                "kind": "malformed_input",
                "message": message.into(),
            }),
        }
    }

    pub(crate) fn unauthorized(message: &'static str) -> Self {
        Self {
            status: 401,
            body: serde_json::json!(SimpleError {
                kind: "unauthorized",
                message,
            }),
        }
    }

    pub(crate) fn forbidden(message: &'static str) -> Self {
        Self {
            status: 403,
            body: serde_json::json!(SimpleError {
                kind: "forbidden",
                message,
            }),
        }
    }

    pub(crate) fn not_found(entity: &'static str) -> Self {
        Self {
            status: 404,
            body: serde_json::json!({
                "kind": "not_found",
                "entity": entity,
            }),
        }
    }

    pub(crate) fn conflict(field: &'static str, message: &'static str) -> Self {
        Self {
            status: 409,
            body: serde_json::json!({
                "kind": "conflict",
                "field": field,
                "message": message,
            }),
        }
    }

    pub(crate) fn rate_limited(retry_after_secs: u64) -> Self {
        Self {
            status: 429,
            body: serde_json::json!({
                "kind": "rate_limited",
                "message": "too many requests; try again later",
                "retry_after_secs": retry_after_secs,
            }),
        }
    }

    pub(crate) fn quota_exceeded(used: u64, max: u64) -> Self {
        Self {
            status: 413,
            body: serde_json::json!({
                "kind": "quota_exceeded",
                "message": "workspace file storage quota exceeded",
                "used_bytes": used,
                "max_bytes": max,
            }),
        }
    }

    pub(crate) fn internal(message: &'static str) -> Self {
        Self {
            status: 500,
            body: serde_json::json!({
                "kind": "storage",
                "message": message,
            }),
        }
    }

    pub(crate) fn into_response(self) -> worker::Result<Response> {
        let retry_after = self
            .body
            .get("retry_after_secs")
            .and_then(serde_json::Value::as_u64)
            .filter(|_| self.status == 429);
        let mut response = Response::from_json(&self.body)?.with_status(self.status);
        if let Some(secs) = retry_after {
            let _ = response.headers_mut().set("Retry-After", &secs.to_string());
        }
        Ok(response)
    }
}

impl From<DomainError> for ApiError {
    fn from(error: DomainError) -> Self {
        let status = match error {
            DomainError::Validation { .. } => 422,
            DomainError::FolderCycle
            | DomainError::FolderDeleted
            | DomainError::NoteTrashed
            | DomainError::NoteNotTrashed
            | DomainError::NoteArchived
            | DomainError::NoteNotArchived
            | DomainError::FileArchived
            | DomainError::FileNotArchived
            | DomainError::FileTrashed
            | DomainError::FileNotTrashed
            | DomainError::ProjectArchived
            | DomainError::ProjectNotArchived
            | DomainError::ProjectTrashed
            | DomainError::ProjectNotTrashed
            | DomainError::LastBoardColumn
            | DomainError::ColumnNotEmpty
            | DomainError::CannotMoveColumnTasksToSelf
            | DomainError::RevisionOverflow => 409,
        };
        let body = serde_json::to_value(&error).unwrap_or_else(|_| {
            serde_json::json!({
                "kind": "storage",
                "message": "domain error serialization failed",
            })
        });
        Self { status, body }
    }
}

impl From<AuthValidationError> for ApiError {
    fn from(error: AuthValidationError) -> Self {
        let body = serde_json::json!({
            "kind": "auth_validation",
            "error": error,
            "message": error.to_string(),
        });
        Self { status: 422, body }
    }
}

impl From<RepositoryError> for ApiError {
    fn from(error: RepositoryError) -> Self {
        match error {
            RepositoryError::Domain(domain) => Self::from(domain),
            RepositoryError::NotFound { entity } => Self::not_found(entity),
            RepositoryError::InvalidReference { field } => Self {
                status: 422,
                body: serde_json::json!({
                    "kind": "invalid_reference",
                    "field": field,
                }),
            },
            RepositoryError::Conflict { field } => Self::conflict(field, "already in use"),
            RepositoryError::StaleRevision { current } => Self {
                status: 409,
                body: serde_json::json!({
                    "kind": "conflict",
                    "field": "revision",
                    "message": "the entity changed since it was read",
                    "current_revision": current,
                }),
            },
            RepositoryError::CorruptData(_) => {
                Self::internal("stored data failed integrity validation")
            }
            RepositoryError::Backend(_) => Self::internal("database operation failed"),
        }
    }
}
