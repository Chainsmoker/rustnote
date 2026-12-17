use std::collections::HashSet;
use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, FieldError};
use crate::ids::{MilestoneId, ProjectId, WorkspaceId};
use crate::note::deserialize_double_option;
use crate::revision::Revision;
use crate::text::{EntityName, MarkdownText, TextError};
use crate::timestamp::{DateOnly, Timestamp};

/// Short uppercase alphanumeric project prefix used in task identifiers (e.g. `WRK-1`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ProjectKey(String);

impl ProjectKey {
    pub const MAX_CHARS: usize = 10;

    pub fn new(raw: impl AsRef<str>) -> Result<Self, TextError> {
        let trimmed = raw.as_ref().trim();
        if trimmed.is_empty() {
            return Err(TextError::Empty);
        }
        if trimmed.chars().count() > Self::MAX_CHARS {
            return Err(TextError::TooLong {
                max: Self::MAX_CHARS,
            });
        }
        if !trimmed.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(TextError::ControlCharacters);
        }
        Ok(Self(trimmed.to_ascii_uppercase()))
    }

    /// Generates a deterministic fallback key from a project name (e.g. `"Workspace Roadmap"` -> `"WR"`).
    pub fn suggest(name: &str) -> Self {
        let cleaned: String = name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c.is_whitespace() {
                    c
                } else {
                    ' '
                }
            })
            .collect();
        let words: Vec<&str> = cleaned.split_whitespace().collect();
        let candidate = match words.as_slice() {
            [] => "PRJ".to_owned(),
            [single] => single.chars().take(3).collect::<String>(),
            many => many
                .iter()
                .take(3)
                .filter_map(|w| w.chars().next())
                .collect::<String>(),
        };
        let upper = candidate.to_ascii_uppercase();
        if upper.is_empty() {
            Self("PRJ".to_owned())
        } else {
            Self(upper)
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for ProjectKey {
    type Error = TextError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<ProjectKey> for String {
    fn from(value: ProjectKey) -> Self {
        value.0
    }
}

impl fmt::Display for ProjectKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Short single-line summary shown on project cards and headers. Empty allowed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct SummaryText(String);

impl SummaryText {
    pub const MAX_CHARS: usize = 500;

    pub fn new(raw: impl AsRef<str>) -> Result<Self, TextError> {
        let trimmed = raw.as_ref().trim();
        if trimmed.chars().count() > Self::MAX_CHARS {
            return Err(TextError::TooLong {
                max: Self::MAX_CHARS,
            });
        }
        if trimmed.chars().any(char::is_control) {
            return Err(TextError::ControlCharacters);
        }
        Ok(Self(trimmed.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for SummaryText {
    type Error = TextError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<SummaryText> for String {
    fn from(value: SummaryText) -> Self {
        value.0
    }
}

/// Normalized tag label attached to projects and tasks.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct TagName(String);

impl TagName {
    pub const MAX_CHARS: usize = 48;
    pub const MAX_TAGS_PER_ENTITY: usize = 20;

    pub fn new(raw: impl AsRef<str>) -> Result<Self, TextError> {
        let stripped = raw.as_ref().trim().trim_start_matches('#').trim();
        if stripped.is_empty() {
            return Err(TextError::Empty);
        }
        if stripped.chars().any(|c| c.is_control() || c == ',') {
            return Err(TextError::ControlCharacters);
        }
        let collapsed = stripped
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("-")
            .to_lowercase();
        if collapsed.is_empty() {
            return Err(TextError::Empty);
        }
        if collapsed.chars().count() > Self::MAX_CHARS {
            return Err(TextError::TooLong {
                max: Self::MAX_CHARS,
            });
        }
        Ok(Self(collapsed))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for TagName {
    type Error = TextError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<TagName> for String {
    fn from(value: TagName) -> Self {
        value.0
    }
}

impl fmt::Display for TagName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Normalizes and deduplicates a list of raw tag strings while preserving order.
pub fn normalize_tags(raw: Vec<String>, field: &'static str) -> Result<Vec<TagName>, DomainError> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        let tag = TagName::new(trimmed).map_err(|error| DomainError::field(field, error))?;
        if seen.insert(tag.clone()) {
            if out.len() >= TagName::MAX_TAGS_PER_ENTITY {
                return Err(DomainError::field(
                    field,
                    TextError::TooLong {
                        max: TagName::MAX_TAGS_PER_ENTITY,
                    },
                ));
            }
            out.push(tag);
        }
    }
    Ok(out)
}

/// Lifecycle state of a project.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectStatus {
    #[default]
    Active,
    Planned,
    Paused,
    Completed,
}

impl ProjectStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Planned => "planned",
            Self::Paused => "paused",
            Self::Completed => "completed",
        }
    }
}

impl FromStr for ProjectStatus {
    type Err = TextError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "active" => Ok(Self::Active),
            "planned" => Ok(Self::Planned),
            "paused" => Ok(Self::Paused),
            "completed" => Ok(Self::Completed),
            _ => Err(TextError::ControlCharacters),
        }
    }
}

/// Shared priority scale across projects and tasks.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Urgent,
    High,
    #[default]
    Medium,
    Low,
}

impl Priority {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Urgent => "urgent",
            Self::High => "high",
            Self::Medium => "medium",
            Self::Low => "low",
        }
    }
}

impl FromStr for Priority {
    type Err = TextError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "urgent" => Ok(Self::Urgent),
            "high" => Ok(Self::High),
            "medium" => Ok(Self::Medium),
            "low" => Ok(Self::Low),
            _ => Err(TextError::ControlCharacters),
        }
    }
}

/// Unvalidated input for creating a project, as received from a UI or API.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectDraft {
    pub name: String,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub description_md: String,
    #[serde(default)]
    pub status: ProjectStatus,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub target_date: Option<DateOnly>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub tags: Vec<String>,
}

/// Validated, normalized fields produced from a [`ProjectDraft`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedProjectDraft {
    pub key: ProjectKey,
    pub name: EntityName,
    pub summary: SummaryText,
    pub description_md: MarkdownText,
    pub status: ProjectStatus,
    pub priority: Priority,
    pub target_date: Option<DateOnly>,
    pub favorite: bool,
    pub tags: Vec<TagName>,
}

impl ProjectDraft {
    /// Validates every field and reports all failures at once, so a form can
    /// display each problem next to its input.
    pub fn validate(self) -> Result<ValidatedProjectDraft, DomainError> {
        let mut errors = Vec::new();

        let name = match EntityName::new(&self.name) {
            Ok(name) => Some(name),
            Err(error) => {
                errors.push(FieldError {
                    field: "name",
                    error,
                });
                None
            }
        };

        let key = match self.key {
            Some(ref raw) if !raw.trim().is_empty() => match ProjectKey::new(raw) {
                Ok(key) => Some(key),
                Err(error) => {
                    errors.push(FieldError {
                        field: "key",
                        error,
                    });
                    None
                }
            },
            _ => Some(ProjectKey::suggest(&self.name)),
        };

        let summary = match SummaryText::new(&self.summary) {
            Ok(summary) => Some(summary),
            Err(error) => {
                errors.push(FieldError {
                    field: "summary",
                    error,
                });
                None
            }
        };

        let description_md = match MarkdownText::new(self.description_md) {
            Ok(description) => Some(description),
            Err(error) => {
                errors.push(FieldError {
                    field: "description_md",
                    error,
                });
                None
            }
        };

        let tags = match normalize_tags(self.tags, "tags") {
            Ok(tags) => Some(tags),
            Err(DomainError::Validation { errors: tag_errors }) => {
                errors.extend(tag_errors);
                None
            }
            Err(_) => None,
        };

        if !errors.is_empty() {
            return Err(DomainError::Validation { errors });
        }

        match (name, key, summary, description_md, tags) {
            (Some(name), Some(key), Some(summary), Some(description_md), Some(tags)) => {
                Ok(ValidatedProjectDraft {
                    key,
                    name,
                    summary,
                    description_md,
                    status: self.status,
                    priority: self.priority,
                    target_date: self.target_date,
                    favorite: self.favorite,
                    tags,
                })
            }
            _ => Err(DomainError::Validation { errors }),
        }
    }
}

/// Partial update for an existing active project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectUpdate {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub description_md: Option<String>,
    #[serde(default)]
    pub status: Option<ProjectStatus>,
    #[serde(default)]
    pub priority: Option<Priority>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub target_date: Option<Option<DateOnly>>,
    #[serde(default)]
    pub favorite: Option<bool>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

/// A project groups boards, tasks, milestones, notes and files inside a workspace.
///
/// Archiving is reversible and distinct from soft deletion (`deleted_at`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub id: ProjectId,
    pub workspace_id: WorkspaceId,
    pub key: ProjectKey,
    pub name: EntityName,
    pub summary: SummaryText,
    pub description_md: MarkdownText,
    pub status: ProjectStatus,
    pub priority: Priority,
    pub target_date: Option<DateOnly>,
    pub favorite: bool,
    pub tags: Vec<TagName>,
    pub next_task_seq: u64,
    pub archived_at: Option<Timestamp>,
    pub deleted_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl Project {
    pub fn create(
        id: ProjectId,
        workspace_id: WorkspaceId,
        draft: ProjectDraft,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let validated = draft.validate()?;
        Ok(Self {
            id,
            workspace_id,
            key: validated.key,
            name: validated.name,
            summary: validated.summary,
            description_md: validated.description_md,
            status: validated.status,
            priority: validated.priority,
            target_date: validated.target_date,
            favorite: validated.favorite,
            tags: validated.tags,
            next_task_seq: 1,
            archived_at: None,
            deleted_at: None,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        })
    }

    pub fn is_archived(&self) -> bool {
        self.archived_at.is_some()
    }

    pub fn is_trashed(&self) -> bool {
        self.deleted_at.is_some()
    }

    /// Ensures the project is neither trashed nor archived before accepting edits.
    pub fn ensure_editable(&self) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::ProjectTrashed);
        }
        if self.is_archived() {
            return Err(DomainError::ProjectArchived);
        }
        Ok(())
    }

    /// Applies a partial update atomically. Returns `Ok(false)` for a no-op.
    pub fn apply_update(
        &mut self,
        patch: ProjectUpdate,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        self.ensure_editable()?;

        let mut errors = Vec::new();
        let next_name = match patch.name {
            Some(ref raw) => match EntityName::new(raw) {
                Ok(v) => Some(v),
                Err(error) => {
                    errors.push(FieldError {
                        field: "name",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_key = match patch.key {
            Some(ref raw) => match ProjectKey::new(raw) {
                Ok(v) => Some(v),
                Err(error) => {
                    errors.push(FieldError {
                        field: "key",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_summary = match patch.summary {
            Some(ref raw) => match SummaryText::new(raw) {
                Ok(v) => Some(v),
                Err(error) => {
                    errors.push(FieldError {
                        field: "summary",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_description = match patch.description_md {
            Some(raw) => match MarkdownText::new(raw) {
                Ok(v) => Some(v),
                Err(error) => {
                    errors.push(FieldError {
                        field: "description_md",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_tags = match patch.tags {
            Some(raw) => match normalize_tags(raw, "tags") {
                Ok(v) => Some(v),
                Err(DomainError::Validation { errors: tag_errors }) => {
                    errors.extend(tag_errors);
                    None
                }
                Err(_) => None,
            },
            None => None,
        };

        if !errors.is_empty() {
            return Err(DomainError::Validation { errors });
        }

        let name_changed = next_name.as_ref().is_some_and(|v| *v != self.name);
        let key_changed = next_key.as_ref().is_some_and(|v| *v != self.key);
        let summary_changed = next_summary.as_ref().is_some_and(|v| *v != self.summary);
        let desc_changed = next_description
            .as_ref()
            .is_some_and(|v| *v != self.description_md);
        let status_changed = patch.status.is_some_and(|v| v != self.status);
        let priority_changed = patch.priority.is_some_and(|v| v != self.priority);
        let target_changed = patch.target_date.is_some_and(|v| v != self.target_date);
        let favorite_changed = patch.favorite.is_some_and(|v| v != self.favorite);
        let tags_changed = next_tags.as_ref().is_some_and(|v| *v != self.tags);

        if !(name_changed
            || key_changed
            || summary_changed
            || desc_changed
            || status_changed
            || priority_changed
            || target_changed
            || favorite_changed
            || tags_changed)
        {
            return Ok(false);
        }

        self.touch(now)?;
        if let Some(name) = next_name {
            self.name = name;
        }
        if let Some(key) = next_key {
            self.key = key;
        }
        if let Some(summary) = next_summary {
            self.summary = summary;
        }
        if let Some(desc) = next_description {
            self.description_md = desc;
        }
        if let Some(status) = patch.status {
            self.status = status;
        }
        if let Some(priority) = patch.priority {
            self.priority = priority;
        }
        if let Some(target_date) = patch.target_date {
            self.target_date = target_date;
        }
        if let Some(favorite) = patch.favorite {
            self.favorite = favorite;
        }
        if let Some(tags) = next_tags {
            self.tags = tags;
        }
        Ok(true)
    }

    /// Renames the project. Returns `Ok(false)` for a no-op.
    pub fn rename(&mut self, name: &str, now: Timestamp) -> Result<bool, DomainError> {
        self.apply_update(
            ProjectUpdate {
                name: Some(name.to_owned()),
                ..ProjectUpdate::default()
            },
            now,
        )
    }

    /// Replaces the Markdown description. Returns `Ok(false)` for a no-op.
    pub fn set_description(
        &mut self,
        markdown: String,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        self.apply_update(
            ProjectUpdate {
                description_md: Some(markdown),
                ..ProjectUpdate::default()
            },
            now,
        )
    }

    /// Allocates the next task identifier (e.g. `WRK-1`) and increments `next_task_seq`.
    pub fn allocate_task_identifier(&mut self, now: Timestamp) -> Result<String, DomainError> {
        self.ensure_editable()?;
        let next_seq = self
            .next_task_seq
            .checked_add(1)
            .ok_or(DomainError::RevisionOverflow)?;
        let identifier = format!("{}-{}", self.key.as_str(), self.next_task_seq);
        self.next_task_seq = next_seq;
        self.updated_at = self.updated_at.max(now);
        Ok(identifier)
    }

    pub fn archive(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.ensure_editable()?;
        self.touch(now)?;
        self.archived_at = Some(self.updated_at);
        Ok(())
    }

    pub fn unarchive(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::ProjectTrashed);
        }
        if !self.is_archived() {
            return Err(DomainError::ProjectNotArchived);
        }
        self.touch(now)?;
        self.archived_at = None;
        Ok(())
    }

    pub fn trash(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::ProjectTrashed);
        }
        self.touch(now)?;
        self.deleted_at = Some(self.updated_at);
        Ok(())
    }

    pub fn restore(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if !self.is_trashed() {
            return Err(DomainError::ProjectNotTrashed);
        }
        self.touch(now)?;
        self.deleted_at = None;
        Ok(())
    }

    /// Records an accepted change. `updated_at` is informational and never
    /// moves backwards, even if the device clock does.
    fn touch(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        Ok(())
    }
}

/// Unvalidated input for creating a project milestone.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MilestoneDraft {
    pub title: String,
    #[serde(default)]
    pub due_date: Option<DateOnly>,
    #[serde(default)]
    pub done: bool,
}

/// Partial update for an existing project milestone.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MilestoneUpdate {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub due_date: Option<Option<DateOnly>>,
    #[serde(default)]
    pub done: Option<bool>,
}

/// Dated or undated roadmap milestone inside a project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectMilestone {
    pub id: MilestoneId,
    pub project_id: ProjectId,
    pub title: EntityName,
    pub due_date: Option<DateOnly>,
    pub done: bool,
    pub rank: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl ProjectMilestone {
    pub fn create(
        id: MilestoneId,
        project_id: ProjectId,
        draft: MilestoneDraft,
        rank: i64,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let title = EntityName::new(&draft.title).map_err(|e| DomainError::field("title", e))?;
        Ok(Self {
            id,
            project_id,
            title,
            due_date: draft.due_date,
            done: draft.done,
            rank,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        })
    }

    pub fn apply_update(
        &mut self,
        patch: MilestoneUpdate,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        let next_title = match patch.title {
            Some(ref raw) => {
                Some(EntityName::new(raw).map_err(|e| DomainError::field("title", e))?)
            }
            None => None,
        };

        let title_changed = next_title.as_ref().is_some_and(|v| *v != self.title);
        let due_changed = patch.due_date.is_some_and(|v| v != self.due_date);
        let done_changed = patch.done.is_some_and(|v| v != self.done);

        if !(title_changed || due_changed || done_changed) {
            return Ok(false);
        }

        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        if let Some(title) = next_title {
            self.title = title;
        }
        if let Some(due_date) = patch.due_date {
            self.due_date = due_date;
        }
        if let Some(done) = patch.done {
            self.done = done;
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::TextError;

    fn ts(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    fn new_project() -> Project {
        Project::create(
            "0193b6a2-0000-7000-8000-0000000000a1".parse().unwrap(),
            "0193b6a2-0000-7000-8000-000000000001".parse().unwrap(),
            ProjectDraft {
                name: " Product Roadmap ".into(),
                key: None,
                summary: " Ship core roadmap ".into(),
                description_md: "Plan the **next** release.".into(),
                status: ProjectStatus::Active,
                priority: Priority::High,
                target_date: Some("2026-03-15".parse().unwrap()),
                favorite: true,
                tags: vec!["#Core".into(), "mvp".into(), "core".into()],
            },
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap()
    }

    #[test]
    fn create_validates_and_normalizes() {
        let project = new_project();
        assert_eq!(project.name.as_str(), "Product Roadmap");
        assert_eq!(project.key.as_str(), "PR");
        assert_eq!(project.summary.as_str(), "Ship core roadmap");
        assert_eq!(
            project.tags.iter().map(TagName::as_str).collect::<Vec<_>>(),
            vec!["core", "mvp"]
        );
        assert_eq!(project.next_task_seq, 1);
        assert_eq!(project.revision, Revision::INITIAL);
        assert!(!project.is_archived());
        assert!(!project.is_trashed());
    }

    #[test]
    fn create_reports_all_field_errors() {
        let err = ProjectDraft {
            name: "   ".into(),
            key: Some("bad key!".into()),
            description_md: "x\0".into(),
            ..ProjectDraft::default()
        }
        .validate()
        .unwrap_err();
        assert_eq!(
            err,
            DomainError::Validation {
                errors: vec![
                    FieldError {
                        field: "name",
                        error: TextError::Empty
                    },
                    FieldError {
                        field: "key",
                        error: TextError::ControlCharacters
                    },
                    FieldError {
                        field: "description_md",
                        error: TextError::ControlCharacters
                    },
                ]
            }
        );
    }

    #[test]
    fn draft_rejects_unknown_fields() {
        let result: Result<ProjectDraft, _> =
            serde_json::from_str(r#"{"name":"A","owner":"someone"}"#);
        assert!(result.is_err());
    }

    #[test]
    fn rename_and_description_bump_revision() {
        let mut project = new_project();
        let later = ts("2026-01-02T00:00:00Z");
        assert_eq!(project.rename("Product Roadmap", later), Ok(false));
        assert_eq!(project.rename("Roadmap 2026", later), Ok(true));
        assert_eq!(
            project.set_description("Plan the **next** release.".into(), later),
            Ok(false)
        );
        assert_eq!(project.set_description("Updated".into(), later), Ok(true));
        assert_eq!(project.revision.get(), 3);
        assert_eq!(project.updated_at, later);
    }

    #[test]
    fn invalid_rename_leaves_project_unchanged() {
        let mut project = new_project();
        let before = project.clone();
        let err = project.rename("", ts("2026-01-02T00:00:00Z")).unwrap_err();
        assert_eq!(err, DomainError::field("name", TextError::Empty));
        assert_eq!(project, before);
    }

    #[test]
    fn archived_projects_are_read_only_until_unarchived() {
        let mut project = new_project();
        let later = ts("2026-01-03T00:00:00Z");
        project.archive(later).unwrap();
        assert_eq!(project.archived_at, Some(later));
        assert_eq!(project.archive(later), Err(DomainError::ProjectArchived));
        assert_eq!(
            project.rename("New", later),
            Err(DomainError::ProjectArchived)
        );

        project.unarchive(later).unwrap();
        assert!(!project.is_archived());
        assert_eq!(
            project.unarchive(later),
            Err(DomainError::ProjectNotArchived)
        );
        assert_eq!(project.revision.get(), 3);
    }

    #[test]
    fn trash_and_restore_enforce_project_lifecycle() {
        let mut project = new_project();
        let t1 = ts("2026-01-04T00:00:00Z");
        let t2 = ts("2026-01-05T00:00:00Z");

        assert_eq!(project.restore(t1), Err(DomainError::ProjectNotTrashed));
        project.trash(t1).unwrap();
        assert!(project.is_trashed());
        assert_eq!(project.rename("X", t2), Err(DomainError::ProjectTrashed));
        assert_eq!(project.unarchive(t2), Err(DomainError::ProjectTrashed));
        project.restore(t2).unwrap();
        assert!(!project.is_trashed());
    }

    #[test]
    fn allocates_monotonic_task_identifiers() {
        let mut project = new_project();
        let t1 = ts("2026-01-02T00:00:00Z");
        assert_eq!(project.allocate_task_identifier(t1).unwrap(), "PR-1");
        assert_eq!(project.allocate_task_identifier(t1).unwrap(), "PR-2");
        assert_eq!(project.next_task_seq, 3);
    }

    #[test]
    fn domain_error_serializes_for_clients() {
        let err = DomainError::field("name", TextError::TooLong { max: 120 });
        assert_eq!(
            serde_json::to_string(&err).unwrap(),
            r#"{"kind":"validation","errors":[{"field":"name","error":{"code":"too_long","max":120}}]}"#
        );
    }
}
