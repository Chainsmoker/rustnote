use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::error::DomainError;
use crate::ids::{FolderId, ProjectId, WorkspaceId};
use crate::revision::Revision;
use crate::text::EntityName;
use crate::timestamp::Timestamp;

/// Unvalidated input for creating a folder inside a workspace.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FolderDraft {
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<FolderId>,
    #[serde(default)]
    pub project_id: Option<ProjectId>,
}

impl FolderDraft {
    pub fn validate(
        self,
    ) -> Result<(EntityName, Option<FolderId>, Option<ProjectId>), DomainError> {
        let name = EntityName::new(&self.name).map_err(|e| DomainError::field("name", e))?;
        Ok((name, self.parent_id, self.project_id))
    }
}

/// A folder organizing notes in a hierarchical tree within a workspace.
///
/// Soft-deletion sets `deleted_at` (tombstone) so folder removals propagate
/// reliably across synced devices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub id: FolderId,
    pub workspace_id: WorkspaceId,
    pub parent_id: Option<FolderId>,
    pub project_id: Option<ProjectId>,
    pub name: EntityName,
    pub rank: i64,
    #[serde(default)]
    pub deleted_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl Folder {
    pub fn create(
        id: FolderId,
        workspace_id: WorkspaceId,
        draft: FolderDraft,
        rank: i64,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let (name, parent_id, project_id) = draft.validate()?;
        if parent_id == Some(id) {
            return Err(DomainError::FolderCycle);
        }
        Ok(Self {
            id,
            workspace_id,
            parent_id,
            project_id,
            name,
            rank,
            deleted_at: None,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        })
    }

    pub fn is_deleted(&self) -> bool {
        self.deleted_at.is_some()
    }

    /// Renames the folder. Returns `Ok(false)` without bumping the revision for a no-op.
    pub fn rename(&mut self, name: &str, now: Timestamp) -> Result<bool, DomainError> {
        self.ensure_active()?;
        let name = EntityName::new(name).map_err(|e| DomainError::field("name", e))?;
        if self.name == name {
            return Ok(false);
        }
        self.touch(now)?;
        self.name = name;
        Ok(true)
    }

    /// Moves the folder under `new_parent_id` (or root when `None`).
    ///
    /// `parent_of` resolves the parent of any folder in the same workspace and is
    /// used to reject cycles (moving a folder into itself or any descendant).
    /// Returns `Ok(false)` when the parent is unchanged.
    pub fn move_to(
        &mut self,
        new_parent_id: Option<FolderId>,
        mut parent_of: impl FnMut(FolderId) -> Option<FolderId>,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        self.ensure_active()?;
        if let Some(target) = new_parent_id {
            ensure_no_cycle(self.id, target, &mut parent_of)?;
        }
        if self.parent_id == new_parent_id {
            return Ok(false);
        }
        self.touch(now)?;
        self.parent_id = new_parent_id;
        Ok(true)
    }

    /// Updates ordering rank among siblings. Returns `Ok(false)` for a no-op.
    pub fn set_rank(&mut self, rank: i64, now: Timestamp) -> Result<bool, DomainError> {
        self.ensure_active()?;
        if self.rank == rank {
            return Ok(false);
        }
        self.touch(now)?;
        self.rank = rank;
        Ok(true)
    }

    /// Marks the folder as deleted (tombstone) for cross-device sync.
    pub fn soft_delete(&mut self, now: Timestamp) -> Result<(), DomainError> {
        self.ensure_active()?;
        self.touch(now)?;
        self.deleted_at = Some(self.updated_at);
        Ok(())
    }

    fn ensure_active(&self) -> Result<(), DomainError> {
        if self.is_deleted() {
            Err(DomainError::FolderDeleted)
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

/// Verifies that placing `folder_id` under `target_parent_id` does not create a cycle.
pub fn ensure_no_cycle(
    folder_id: FolderId,
    target_parent_id: FolderId,
    parent_of: &mut impl FnMut(FolderId) -> Option<FolderId>,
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

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use crate::text::TextError;

    fn ts(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    fn ws_id() -> WorkspaceId {
        "0193b6a2-0000-7000-8000-000000000001".parse().unwrap()
    }

    fn folder_id(suffix: &str) -> FolderId {
        format!("0193b6a2-0000-7000-8000-000000000{suffix}")
            .parse()
            .unwrap()
    }

    fn sample_folder(id: FolderId, parent_id: Option<FolderId>, name: &str) -> Folder {
        Folder::create(
            id,
            ws_id(),
            FolderDraft {
                name: name.into(),
                parent_id,
                project_id: None,
            },
            1000,
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap()
    }

    #[test]
    fn create_validates_and_trims_name() {
        let folder = sample_folder(folder_id("010"), None, "  Design  ");
        assert_eq!(folder.name.as_str(), "Design");
        assert_eq!(folder.revision, Revision::INITIAL);
        assert_eq!(folder.rank, 1000);
    }

    #[test]
    fn create_rejects_empty_name_and_self_parent() {
        let id = folder_id("010");
        let empty = Folder::create(
            id,
            ws_id(),
            FolderDraft {
                name: "   ".into(),
                ..FolderDraft::default()
            },
            0,
            ts("2026-01-01T00:00:00Z"),
        );
        assert_eq!(empty, Err(DomainError::field("name", TextError::Empty)));

        let self_parent = Folder::create(
            id,
            ws_id(),
            FolderDraft {
                name: "Loop".into(),
                parent_id: Some(id),
                project_id: None,
            },
            0,
            ts("2026-01-01T00:00:00Z"),
        );
        assert_eq!(self_parent, Err(DomainError::FolderCycle));
    }

    #[test]
    fn rename_bumps_revision_only_on_change() {
        let mut folder = sample_folder(folder_id("010"), None, "Design");
        let later = ts("2026-01-02T00:00:00Z");

        assert_eq!(folder.rename(" Design ", later), Ok(false));
        assert_eq!(folder.revision.get(), 1);

        assert_eq!(folder.rename("Product Design", later), Ok(true));
        assert_eq!(folder.name.as_str(), "Product Design");
        assert_eq!(folder.revision.get(), 2);
        assert_eq!(folder.updated_at, later);
    }

    #[test]
    fn move_rejects_self_and_descendant_cycles() {
        let root_id = folder_id("010");
        let child_id = folder_id("011");
        let grandchild_id = folder_id("012");
        let sibling_id = folder_id("013");

        let parents: HashMap<FolderId, Option<FolderId>> = HashMap::from([
            (root_id, None),
            (child_id, Some(root_id)),
            (grandchild_id, Some(child_id)),
            (sibling_id, None),
        ]);
        let lookup = |id| parents.get(&id).copied().flatten();

        let mut root = sample_folder(root_id, None, "Root");
        let later = ts("2026-01-02T00:00:00Z");

        assert_eq!(
            root.move_to(Some(root_id), lookup, later),
            Err(DomainError::FolderCycle)
        );
        assert_eq!(
            root.move_to(Some(child_id), lookup, later),
            Err(DomainError::FolderCycle)
        );
        assert_eq!(
            root.move_to(Some(grandchild_id), lookup, later),
            Err(DomainError::FolderCycle)
        );
        assert_eq!(root.revision.get(), 1);

        assert_eq!(root.move_to(None, lookup, later), Ok(false));
        assert_eq!(root.move_to(Some(sibling_id), lookup, later), Ok(true));
        assert_eq!(root.parent_id, Some(sibling_id));
        assert_eq!(root.revision.get(), 2);
    }

    #[test]
    fn soft_delete_sets_tombstone_and_blocks_further_edits() {
        let mut folder = sample_folder(folder_id("010"), None, "Design");
        let later = ts("2026-01-02T00:00:00Z");

        folder.soft_delete(later).unwrap();
        assert!(folder.is_deleted());
        assert_eq!(folder.deleted_at, Some(later));
        assert_eq!(folder.revision.get(), 2);

        assert_eq!(
            folder.rename("Other", later),
            Err(DomainError::FolderDeleted)
        );
        assert_eq!(folder.soft_delete(later), Err(DomainError::FolderDeleted));
    }
}
