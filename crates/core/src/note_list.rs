//! Lightweight note listing: metadata only, so clients can browse a workspace
//! without downloading every Markdown body (unlike the notes snapshot).

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::ids::{FolderId, NoteId, ProjectId};
use crate::revision::Revision;
use crate::text::EntityName;
use crate::timestamp::Timestamp;

pub const NOTE_LIST_DEFAULT_LIMIT: usize = 50;
pub const NOTE_LIST_MAX_LIMIT: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("limit: must be between 1 and {NOTE_LIST_MAX_LIMIT}")]
pub struct NoteListLimitError;

/// Validated filters for listing active notes (newest first).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NoteListQuery {
    pub folder_id: Option<FolderId>,
    pub project_id: Option<ProjectId>,
    pub favorites_only: bool,
    pub include_archived: bool,
    limit: usize,
}

impl NoteListQuery {
    pub fn new(
        folder_id: Option<FolderId>,
        project_id: Option<ProjectId>,
        favorites_only: bool,
        include_archived: bool,
        limit: Option<usize>,
    ) -> Result<Self, NoteListLimitError> {
        let limit = limit.unwrap_or(NOTE_LIST_DEFAULT_LIMIT);
        if !(1..=NOTE_LIST_MAX_LIMIT).contains(&limit) {
            return Err(NoteListLimitError);
        }
        Ok(Self {
            folder_id,
            project_id,
            favorites_only,
            include_archived,
            limit,
        })
    }

    pub fn limit(&self) -> usize {
        self.limit
    }
}

/// Note metadata without the Markdown body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteSummary {
    pub id: NoteId,
    pub title: EntityName,
    pub folder_id: Option<FolderId>,
    pub project_id: Option<ProjectId>,
    pub favorite: bool,
    pub archived: bool,
    pub revision: Revision,
    pub updated_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteList {
    pub notes: Vec<NoteSummary>,
    /// More notes matched than `limit`.
    pub has_more: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limit_defaults_and_is_bounded() {
        let query = NoteListQuery::new(None, None, false, false, None).unwrap();
        assert_eq!(query.limit(), NOTE_LIST_DEFAULT_LIMIT);
        assert!(NoteListQuery::new(None, None, true, true, Some(100)).is_ok());
        for bad in [0, 101] {
            assert_eq!(
                NoteListQuery::new(None, None, false, false, Some(bad)),
                Err(NoteListLimitError)
            );
        }
    }

    /// Shared with `packages/sdk`: both sides must accept the same payload.
    #[test]
    fn shared_contract_fixture_round_trips() {
        let raw = include_str!("../../../tests/fixtures/contract/note-list.v1.json");
        let list: NoteList = serde_json::from_str(raw).unwrap();
        let expected: serde_json::Value = serde_json::from_str(raw).unwrap();
        assert_eq!(serde_json::to_value(&list).unwrap(), expected);
    }

    #[test]
    fn summary_has_no_body_field() {
        let summary: NoteSummary = serde_json::from_value(serde_json::json!({
            "id": "0193b6a2-0000-7000-8000-000000000101",
            "title": "Architecture notes",
            "folder_id": null,
            "project_id": null,
            "favorite": true,
            "archived": false,
            "revision": 2,
            "updated_at": "2026-01-24T10:15:30.250Z"
        }))
        .unwrap();
        let value = serde_json::to_value(NoteList {
            notes: vec![summary],
            has_more: false,
        })
        .unwrap();
        assert!(value["notes"][0].get("body_md").is_none());
        assert_eq!(value["notes"][0]["revision"], 2);
    }
}
