//! Note search: validated query, SQL `LIKE` helpers and snippet extraction.
//!
//! Persistence adapters run the match (D1 today, SQLite later) and return a
//! bounded excerpt per hit; the rules that must stay identical across adapters
//! live here. Matching is case-insensitive for ASCII only, which is what
//! SQLite's `LIKE` and `lower()` provide; non-ASCII text matches exactly.

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::ids::{FolderId, NoteId, ProjectId};
use crate::text::{EntityName, TextError};
use crate::timestamp::Timestamp;

pub const NOTE_SEARCH_DEFAULT_LIMIT: usize = 20;
pub const NOTE_SEARCH_MAX_LIMIT: usize = 50;
pub const NOTE_SEARCH_MAX_QUERY_CHARS: usize = 200;
/// Characters kept before the first body match when building an excerpt.
pub const NOTE_SEARCH_EXCERPT_LEAD_CHARS: usize = 80;
/// Total characters an adapter returns as the body excerpt of one hit.
pub const NOTE_SEARCH_EXCERPT_CHARS: usize = 240;
const SNIPPET_MAX_CHARS: usize = 160;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum NoteSearchError {
    #[error("q: {0}")]
    Query(TextError),
    #[error("limit: must be between 1 and {NOTE_SEARCH_MAX_LIMIT}")]
    LimitOutOfRange,
}

impl NoteSearchError {
    /// Request field the error refers to.
    pub fn field(&self) -> &'static str {
        match self {
            Self::Query(_) => "q",
            Self::LimitOutOfRange => "limit",
        }
    }
}

/// Validated note search request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteSearchQuery {
    text: String,
    limit: usize,
    include_archived: bool,
}

impl NoteSearchQuery {
    /// Trims `text`, requires 1..=200 characters without control characters and
    /// checks `limit` (default 20, at most 50).
    pub fn new(
        text: &str,
        limit: Option<usize>,
        include_archived: bool,
    ) -> Result<Self, NoteSearchError> {
        let text = text.trim();
        if text.is_empty() {
            return Err(NoteSearchError::Query(TextError::Empty));
        }
        if text.chars().count() > NOTE_SEARCH_MAX_QUERY_CHARS {
            return Err(NoteSearchError::Query(TextError::TooLong {
                max: NOTE_SEARCH_MAX_QUERY_CHARS,
            }));
        }
        if text.chars().any(char::is_control) {
            return Err(NoteSearchError::Query(TextError::ControlCharacters));
        }
        let limit = limit.unwrap_or(NOTE_SEARCH_DEFAULT_LIMIT);
        if !(1..=NOTE_SEARCH_MAX_LIMIT).contains(&limit) {
            return Err(NoteSearchError::LimitOutOfRange);
        }
        Ok(Self {
            text: text.to_owned(),
            limit,
            include_archived,
        })
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn limit(&self) -> usize {
        self.limit
    }

    pub fn include_archived(&self) -> bool {
        self.include_archived
    }

    /// Pattern for `LIKE ? ESCAPE '\'` matching the text anywhere.
    pub fn like_pattern(&self) -> String {
        format!("%{}%", escape_like(&self.text))
    }
}

/// Escapes `\`, `%` and `_` so user text is matched literally by `LIKE ... ESCAPE '\'`.
pub fn escape_like(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for ch in text.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped
}

/// One matching note. Bodies are never returned by search; use the note
/// endpoint to read the full text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteSearchHit {
    pub id: NoteId,
    pub title: EntityName,
    /// First body line containing the query, when the body matched.
    pub snippet: Option<String>,
    pub folder_id: Option<FolderId>,
    pub project_id: Option<ProjectId>,
    pub archived: bool,
    pub updated_at: Timestamp,
}

/// Ordered hits (title matches first, then most recently updated) for a query.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteSearchResults {
    pub notes: Vec<NoteSearchHit>,
    /// More notes matched than `limit`.
    pub has_more: bool,
}

/// Picks the first excerpt line that contains `query` (ASCII case-insensitive
/// at least) and shortens it for display.
pub fn snippet_from_excerpt(excerpt: &str, query: &str) -> Option<String> {
    let needle = query.to_lowercase();
    let line = excerpt
        .lines()
        .map(str::trim)
        .find(|line| line.to_lowercase().contains(&needle))?;
    let mut chars = line.chars();
    let head: String = chars.by_ref().take(SNIPPET_MAX_CHARS).collect();
    Some(if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_is_trimmed_and_bounded() {
        let query = NoteSearchQuery::new("  mcp rollout ", None, false).unwrap();
        assert_eq!(query.text(), "mcp rollout");
        assert_eq!(query.limit(), NOTE_SEARCH_DEFAULT_LIMIT);
        assert!(!query.include_archived());

        assert_eq!(
            NoteSearchQuery::new("   ", None, false),
            Err(NoteSearchError::Query(TextError::Empty))
        );
        assert_eq!(
            NoteSearchQuery::new(&"x".repeat(201), None, false),
            Err(NoteSearchError::Query(TextError::TooLong { max: 200 }))
        );
        assert_eq!(
            NoteSearchQuery::new("a\nb", None, false),
            Err(NoteSearchError::Query(TextError::ControlCharacters))
        );
        assert!(NoteSearchQuery::new(&"é".repeat(200), Some(50), true).is_ok());
        for bad in [0, 51] {
            let err = NoteSearchQuery::new("x", Some(bad), false).unwrap_err();
            assert_eq!(err, NoteSearchError::LimitOutOfRange);
            assert_eq!(err.field(), "limit");
        }
    }

    #[test]
    fn like_wildcards_are_matched_literally() {
        assert_eq!(escape_like(r"100%_done\"), r"100\%\_done\\");
        let query = NoteSearchQuery::new("50%", None, false).unwrap();
        assert_eq!(query.like_pattern(), r"%50\%%");
    }

    #[test]
    fn snippet_uses_first_matching_line_and_truncates() {
        let excerpt = "intro\n  Talk about the MCP rollout  \nsecond mcp line";
        assert_eq!(
            snippet_from_excerpt(excerpt, "mcp").as_deref(),
            Some("Talk about the MCP rollout")
        );
        assert_eq!(snippet_from_excerpt("nothing here", "mcp"), None);

        let long = format!("mcp {}", "a".repeat(400));
        let snippet = snippet_from_excerpt(&long, "MCP").unwrap();
        assert_eq!(snippet.chars().count(), SNIPPET_MAX_CHARS + 1);
        assert!(snippet.ends_with('…'));
    }

    /// Shared with `packages/sdk`: both sides must accept the same payload.
    #[test]
    fn shared_contract_fixture_round_trips() {
        let raw = include_str!("../../../tests/fixtures/contract/note-search.v1.json");
        let results: NoteSearchResults = serde_json::from_str(raw).unwrap();
        assert_eq!(results.notes.len(), 2);
        assert!(results.has_more);
        assert!(results.notes[1].archived);
        let expected: serde_json::Value = serde_json::from_str(raw).unwrap();
        assert_eq!(serde_json::to_value(&results).unwrap(), expected);
    }

    #[test]
    fn hit_serializes_with_stable_shape() {
        let hit: NoteSearchHit = serde_json::from_value(serde_json::json!({
            "id": "0193b6a2-0000-7000-8000-000000000101",
            "title": "Architecture notes",
            "snippet": null,
            "folder_id": null,
            "project_id": null,
            "archived": false,
            "updated_at": "2026-01-24T10:15:30.250Z"
        }))
        .unwrap();
        assert_eq!(hit.title.as_str(), "Architecture notes");
        let results = NoteSearchResults {
            notes: vec![hit],
            has_more: false,
        };
        let value = serde_json::to_value(&results).unwrap();
        assert_eq!(value["has_more"], false);
        assert_eq!(value["notes"][0]["archived"], false);
    }
}
