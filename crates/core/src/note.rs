use serde::{Deserialize, Deserializer, Serialize};

use crate::error::{DomainError, FieldError};
use crate::ids::{FolderId, NoteId, ProjectId, WorkspaceId};
use crate::revision::Revision;
use crate::text::{EntityName, NoteBody};
use crate::timestamp::Timestamp;

/// Unvalidated input for creating a note, as received from a UI or API.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoteDraft {
    pub title: String,
    #[serde(default)]
    pub body_md: String,
    #[serde(default)]
    pub folder_id: Option<FolderId>,
    #[serde(default)]
    pub project_id: Option<ProjectId>,
    #[serde(default)]
    pub favorite: bool,
}

impl NoteDraft {
    /// Validates every field and reports all failures together so forms can
    /// highlight every problem in a single pass.
    pub fn validate(self) -> Result<ValidatedNoteDraft, DomainError> {
        let title = EntityName::new(&self.title);
        let body_md = NoteBody::new(self.body_md);
        match (title, body_md) {
            (Ok(title), Ok(body_md)) => Ok(ValidatedNoteDraft {
                title,
                body_md,
                folder_id: self.folder_id,
                project_id: self.project_id,
                favorite: self.favorite,
            }),
            (title, body_md) => {
                let mut errors = Vec::new();
                if let Err(error) = title {
                    errors.push(FieldError {
                        field: "title",
                        error,
                    });
                }
                if let Err(error) = body_md {
                    errors.push(FieldError {
                        field: "body_md",
                        error,
                    });
                }
                Err(DomainError::Validation { errors })
            }
        }
    }
}

/// Normalized, validated fields ready to construct a [`Note`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedNoteDraft {
    pub title: EntityName,
    pub body_md: NoteBody,
    pub folder_id: Option<FolderId>,
    pub project_id: Option<ProjectId>,
    pub favorite: bool,
}

pub(crate) fn deserialize_double_option<'de, T, D>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

/// Partial update for an existing note.
///
/// For nullable references (`folder_id`, `project_id`):
/// - omitted in JSON (`None`): keep existing value;
/// - explicit `null` (`Some(None)`): clear the link (e.g. move note to root);
/// - explicit ID (`Some(Some(id))`): set the new link.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoteUpdate {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body_md: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub folder_id: Option<Option<FolderId>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub project_id: Option<Option<ProjectId>>,
    #[serde(default)]
    pub favorite: Option<bool>,
    /// Optimistic concurrency guard: the update is rejected with a stale-revision
    /// error unless the note is still at this revision.
    #[serde(default)]
    pub expected_revision: Option<Revision>,
}

/// A portable Markdown note stored inside a workspace.
///
/// Soft-deletion sets `deleted_at` (trash) so notes can be restored or
/// permanently purged later.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Note {
    pub id: NoteId,
    pub workspace_id: WorkspaceId,
    pub folder_id: Option<FolderId>,
    pub project_id: Option<ProjectId>,
    pub title: EntityName,
    pub body_md: NoteBody,
    pub favorite: bool,
    #[serde(default)]
    pub archived_at: Option<Timestamp>,
    pub deleted_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl Note {
    pub fn create(
        id: NoteId,
        workspace_id: WorkspaceId,
        draft: NoteDraft,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let validated = draft.validate()?;
        Ok(Self {
            id,
            workspace_id,
            folder_id: validated.folder_id,
            project_id: validated.project_id,
            title: validated.title,
            body_md: validated.body_md,
            favorite: validated.favorite,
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

    /// Applies a partial update atomically. Validates all fields before
    /// mutating; returns `Ok(false)` without bumping the revision when the
    /// patch produces no change.
    pub fn apply_update(&mut self, patch: NoteUpdate, now: Timestamp) -> Result<bool, DomainError> {
        self.ensure_active()?;

        let mut errors = Vec::new();
        let next_title = match patch.title {
            Some(raw) => match EntityName::new(&raw) {
                Ok(name) => Some(name),
                Err(error) => {
                    errors.push(FieldError {
                        field: "title",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_body = match patch.body_md {
            Some(raw) => match NoteBody::new(raw) {
                Ok(body) => Some(body),
                Err(error) => {
                    errors.push(FieldError {
                        field: "body_md",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        if !errors.is_empty() {
            return Err(DomainError::Validation { errors });
        }

        let title_changed = next_title.as_ref().is_some_and(|t| *t != self.title);
        let body_changed = next_body.as_ref().is_some_and(|b| *b != self.body_md);
        let folder_changed = patch.folder_id.is_some_and(|f| f != self.folder_id);
        let project_changed = patch.project_id.is_some_and(|p| p != self.project_id);
        let favorite_changed = patch.favorite.is_some_and(|fav| fav != self.favorite);

        if !(title_changed || body_changed || folder_changed || project_changed || favorite_changed)
        {
            return Ok(false);
        }

        self.touch(now)?;
        if let Some(title) = next_title {
            self.title = title;
        }
        if let Some(body) = next_body {
            self.body_md = body;
        }
        if let Some(folder_id) = patch.folder_id {
            self.folder_id = folder_id;
        }
        if let Some(project_id) = patch.project_id {
            self.project_id = project_id;
        }
        if let Some(favorite) = patch.favorite {
            self.favorite = favorite;
        }
        Ok(true)
    }

    /// Archives an active note (read-only until unarchived).
    pub fn archive(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.ensure_active()?;
        self.touch(now)?;
        self.archived_at = Some(self.updated_at);
        Ok(())
    }

    /// Restores an archived note back to active state.
    pub fn unarchive(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::NoteTrashed);
        }
        if !self.is_archived() {
            return Err(DomainError::NoteNotArchived);
        }
        self.touch(now)?;
        self.archived_at = None;
        Ok(())
    }

    /// Moves an active or archived note to the trash.
    pub fn trash(&mut self, now: Timestamp) -> Result<(), DomainError> {
        if self.is_trashed() {
            return Err(DomainError::NoteTrashed);
        }
        self.touch(now)?;
        self.deleted_at = Some(self.updated_at);
        Ok(())
    }

    /// Restores a trashed note into `target_folder_id` (usually the original
    /// folder if it still exists, or `None` to place it at root).
    pub fn restore(
        &mut self,
        target_folder_id: Option<FolderId>,
        now: Timestamp,
    ) -> Result<(), DomainError> {
        if !self.is_trashed() {
            return Err(DomainError::NoteNotTrashed);
        }
        self.touch(now)?;
        self.deleted_at = None;
        self.archived_at = None;
        self.folder_id = target_folder_id;
        Ok(())
    }

    fn ensure_active(&self) -> Result<(), DomainError> {
        if self.is_trashed() {
            Err(DomainError::NoteTrashed)
        } else if self.is_archived() {
            Err(DomainError::NoteArchived)
        } else {
            Ok(())
        }
    }

    fn touch(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::TextError;

    fn ts(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    fn ws_id() -> WorkspaceId {
        "0193b6a2-0000-7000-8000-000000000001".parse().unwrap()
    }

    fn note_id() -> NoteId {
        "0193b6a2-0000-7000-8000-000000000101".parse().unwrap()
    }

    fn folder_id() -> FolderId {
        "0193b6a2-0000-7000-8000-000000000010".parse().unwrap()
    }

    fn sample_note() -> Note {
        Note::create(
            note_id(),
            ws_id(),
            NoteDraft {
                title: "  Architecture notes ".into(),
                body_md: "# Architecture\n\nKeep the core portable.".into(),
                folder_id: Some(folder_id()),
                project_id: None,
                favorite: false,
            },
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap()
    }

    #[test]
    fn create_validates_and_normalizes() {
        let note = sample_note();
        assert_eq!(note.title.as_str(), "Architecture notes");
        assert_eq!(
            note.body_md.as_str(),
            "# Architecture\n\nKeep the core portable."
        );
        assert_eq!(note.revision, Revision::INITIAL);
        assert!(!note.is_trashed());
    }

    #[test]
    fn create_reports_all_field_errors() {
        let err = NoteDraft {
            title: " ".into(),
            body_md: "bad\0".into(),
            ..NoteDraft::default()
        }
        .validate()
        .unwrap_err();
        assert_eq!(
            err,
            DomainError::Validation {
                errors: vec![
                    FieldError {
                        field: "title",
                        error: TextError::Empty,
                    },
                    FieldError {
                        field: "body_md",
                        error: TextError::ControlCharacters,
                    },
                ]
            }
        );
    }

    #[test]
    fn note_update_distinguishes_omitted_vs_null_folder_id() {
        let omitted: NoteUpdate = serde_json::from_str(r#"{"favorite":true}"#).unwrap();
        assert_eq!(omitted.folder_id, None);
        assert_eq!(omitted.favorite, Some(true));

        let cleared: NoteUpdate = serde_json::from_str(r#"{"folder_id":null}"#).unwrap();
        assert_eq!(cleared.folder_id, Some(None));

        let moved: NoteUpdate =
            serde_json::from_str(&format!(r#"{{"folder_id":"{}"}}"#, folder_id())).unwrap();
        assert_eq!(moved.folder_id, Some(Some(folder_id())));
    }

    #[test]
    fn apply_update_is_atomic_and_skips_noops() {
        let mut note = sample_note();
        let before = note.clone();
        let later = ts("2026-01-02T00:00:00Z");

        // No-op does not bump revision.
        assert_eq!(
            note.apply_update(
                NoteUpdate {
                    title: Some(" Architecture notes ".into()),
                    favorite: Some(false),
                    ..NoteUpdate::default()
                },
                later
            ),
            Ok(false)
        );
        assert_eq!(note, before);

        // Invalid field aborts the entire patch.
        let err = note
            .apply_update(
                NoteUpdate {
                    title: Some("".into()),
                    favorite: Some(true),
                    ..NoteUpdate::default()
                },
                later,
            )
            .unwrap_err();
        assert_eq!(err, DomainError::field("title", TextError::Empty));
        assert_eq!(note, before);

        // Valid patch updates fields and bumps revision once.
        assert_eq!(
            note.apply_update(
                NoteUpdate {
                    body_md: Some("Updated body".into()),
                    folder_id: Some(None),
                    favorite: Some(true),
                    ..NoteUpdate::default()
                },
                later
            ),
            Ok(true)
        );
        assert_eq!(note.body_md.as_str(), "Updated body");
        assert_eq!(note.folder_id, None);
        assert!(note.favorite);
        assert_eq!(note.revision.get(), 2);
        assert_eq!(note.updated_at, later);
    }

    #[test]
    fn trash_and_restore_enforce_lifecycle() {
        let mut note = sample_note();
        let t1 = ts("2026-01-02T00:00:00Z");
        let t2 = ts("2026-01-03T00:00:00Z");

        assert_eq!(note.restore(None, t1), Err(DomainError::NoteNotTrashed));

        note.trash(t1).unwrap();
        assert!(note.is_trashed());
        assert_eq!(note.deleted_at, Some(t1));
        assert_eq!(note.revision.get(), 2);

        assert_eq!(note.trash(t2), Err(DomainError::NoteTrashed));
        assert_eq!(
            note.apply_update(
                NoteUpdate {
                    favorite: Some(true),
                    ..NoteUpdate::default()
                },
                t2
            ),
            Err(DomainError::NoteTrashed)
        );

        note.restore(None, t2).unwrap();
        assert!(!note.is_trashed());
        assert_eq!(note.deleted_at, None);
        assert_eq!(note.folder_id, None);
        assert_eq!(note.revision.get(), 3);
        assert_eq!(note.updated_at, t2);
    }

    #[test]
    fn archive_and_unarchive_enforce_note_lifecycle() {
        let mut note = sample_note();
        let t1 = ts("2026-01-02T00:00:00Z");
        let t2 = ts("2026-01-03T00:00:00Z");

        assert_eq!(note.unarchive(t1), Err(DomainError::NoteNotArchived));
        note.archive(t1).unwrap();
        assert!(note.is_archived());
        assert_eq!(note.archive(t2), Err(DomainError::NoteArchived));
        assert_eq!(
            note.apply_update(
                NoteUpdate {
                    title: Some("Edited".into()),
                    ..NoteUpdate::default()
                },
                t2
            ),
            Err(DomainError::NoteArchived)
        );
        note.unarchive(t2).unwrap();
        assert!(!note.is_archived());
        assert_eq!(note.revision.get(), 3);
    }
}
