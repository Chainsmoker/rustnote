use serde::{Deserialize, Serialize};

use crate::error::DomainError;
use crate::ids::WorkspaceId;
use crate::revision::Revision;
use crate::text::EntityName;
use crate::timestamp::Timestamp;

/// A workspace: the top-level container that owns projects, notes and files.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Workspace {
    pub id: WorkspaceId,
    pub name: EntityName,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl Workspace {
    pub fn create(id: WorkspaceId, name: EntityName, now: Timestamp) -> Self {
        Self {
            id,
            name,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        }
    }

    /// Renames the workspace. Returns `Ok(false)` without bumping the revision
    /// when the name is unchanged, so no-op edits do not produce sync traffic.
    pub fn rename(&mut self, name: EntityName, now: Timestamp) -> Result<bool, DomainError> {
        if self.name == name {
            return Ok(false);
        }
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.name = name;
        self.updated_at = self.updated_at.max(now);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (WorkspaceId, Timestamp) {
        (
            "0193b6a2-0000-7000-8000-000000000001".parse().unwrap(),
            "2026-01-01T00:00:00Z".parse().unwrap(),
        )
    }

    #[test]
    fn create_starts_at_initial_revision() {
        let (id, now) = fixture();
        let ws = Workspace::create(id, EntityName::new("Personal").unwrap(), now);
        assert_eq!(ws.revision, Revision::INITIAL);
        assert_eq!(ws.created_at, ws.updated_at);
    }

    #[test]
    fn rename_bumps_revision_only_on_change() {
        let (id, now) = fixture();
        let later: Timestamp = "2026-01-02T00:00:00Z".parse().unwrap();
        let mut ws = Workspace::create(id, EntityName::new("Personal").unwrap(), now);

        assert_eq!(
            ws.rename(EntityName::new("Personal").unwrap(), later),
            Ok(false)
        );
        assert_eq!(ws.revision.get(), 1);

        assert_eq!(
            ws.rename(EntityName::new("Studio").unwrap(), later),
            Ok(true)
        );
        assert_eq!(ws.revision.get(), 2);
        assert_eq!(ws.updated_at, later);
    }

    #[test]
    fn updated_at_never_moves_backwards_on_clock_skew() {
        let (id, now) = fixture();
        let earlier: Timestamp = "2025-12-31T00:00:00Z".parse().unwrap();
        let mut ws = Workspace::create(id, EntityName::new("Personal").unwrap(), now);
        ws.rename(EntityName::new("Studio").unwrap(), earlier)
            .unwrap();
        assert_eq!(ws.updated_at, now);
        assert_eq!(ws.revision.get(), 2);
    }
}
