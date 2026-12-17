#![allow(clippy::expect_used, clippy::unwrap_used)]

//! Storage contract tests for `workspace-storage-sqlite`.

use rusqlite::Connection;
use tempfile::tempdir;
use workspace_core::{
    DomainError, EntityName, FolderDraft, FolderId, NoteDraft, NoteId, NoteUpdate, Revision,
    TextError, Timestamp, WorkspaceId,
};
use workspace_storage_sqlite::{CURRENT_SCHEMA_VERSION, SqliteStore, StorageError};

fn ts(value: &str) -> Timestamp {
    value.parse().unwrap()
}

fn ws_id(suffix: &str) -> WorkspaceId {
    format!("0193b6a2-0000-7000-8000-000000000{suffix}")
        .parse()
        .unwrap()
}

fn folder_id(suffix: &str) -> FolderId {
    format!("0193b6a2-0000-7000-8000-000000001{suffix}")
        .parse()
        .unwrap()
}

fn note_id(suffix: &str) -> NoteId {
    format!("0193b6a2-0000-7000-8000-000000002{suffix}")
        .parse()
        .unwrap()
}

fn bootstrap_empty(store: &mut SqliteStore) -> WorkspaceId {
    let ws = store
        .get_or_create_default_workspace(
            ws_id("001"),
            EntityName::new("Local workspace").unwrap(),
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap();
    ws.id
}

#[test]
fn bootstrap_creates_empty_workspace_and_is_idempotent() {
    let mut store = SqliteStore::open_in_memory().unwrap();
    assert_eq!(store.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);

    let first = store
        .get_or_create_default_workspace(
            ws_id("001"),
            EntityName::new("Personal").unwrap(),
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap();
    let second = store
        .get_or_create_default_workspace(
            ws_id("002"),
            EntityName::new("Ignored name").unwrap(),
            ts("2026-01-02T00:00:00Z"),
        )
        .unwrap();

    assert_eq!(first, second);
    let snapshot = store.notes_snapshot(first.id).unwrap();
    assert!(snapshot.folders.is_empty());
    assert!(snapshot.notes.is_empty());
    assert!(snapshot.trashed_notes.is_empty());
}

#[test]
fn file_backed_store_persists_across_reopen() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("nested").join("workspace.db");

    let workspace_id = {
        let mut store = SqliteStore::open(&db_path).unwrap();
        let ws = bootstrap_empty(&mut store);

        let folder = store
            .create_folder(
                ws,
                folder_id("001"),
                FolderDraft {
                    name: "Specs".into(),
                    ..FolderDraft::default()
                },
                ts("2026-01-01T01:00:00Z"),
            )
            .unwrap();

        store
            .create_note(
                ws,
                note_id("001"),
                NoteDraft {
                    title: "Persistence".into(),
                    body_md: "# Persistence\n\nSQLite WAL.\n".into(),
                    folder_id: Some(folder.id),
                    project_id: None,
                    favorite: true,
                },
                ts("2026-01-01T02:00:00Z"),
            )
            .unwrap();
        ws
    };

    let mut reopened = SqliteStore::open(&db_path).unwrap();
    assert_eq!(reopened.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
    let snapshot = reopened.notes_snapshot(workspace_id).unwrap();
    assert_eq!(snapshot.folders.len(), 1);
    assert_eq!(snapshot.folders[0].name.as_str(), "Specs");
    assert_eq!(snapshot.notes.len(), 1);
    assert_eq!(snapshot.notes[0].title.as_str(), "Persistence");
    assert_eq!(
        snapshot.notes[0].body_md.as_str(),
        "# Persistence\n\nSQLite WAL.\n"
    );
    assert!(snapshot.notes[0].favorite);
}

#[test]
fn rejects_newer_schema_version() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("future.db");

    {
        let conn = Connection::open(&db_path).unwrap();
        conn.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION + 5)
            .unwrap();
    }

    let err = SqliteStore::open(&db_path).unwrap_err();
    assert!(matches!(
        err,
        StorageError::UnsupportedSchemaVersion { found, supported }
            if found == CURRENT_SCHEMA_VERSION + 5 && supported == CURRENT_SCHEMA_VERSION
    ));
}

#[test]
fn folder_crud_move_and_cycle_rejection() {
    let mut store = SqliteStore::open_in_memory().unwrap();
    let ws = bootstrap_empty(&mut store);
    let t0 = ts("2026-01-01T00:00:00Z");
    let t1 = ts("2026-01-01T01:00:00Z");

    let root = store
        .create_folder(
            ws,
            folder_id("001"),
            FolderDraft {
                name: "Projects".into(),
                ..FolderDraft::default()
            },
            t0,
        )
        .unwrap();
    let child = store
        .create_folder(
            ws,
            folder_id("002"),
            FolderDraft {
                name: "Design".into(),
                parent_id: Some(root.id),
                project_id: None,
            },
            t0,
        )
        .unwrap();
    let other = store
        .create_folder(
            ws,
            folder_id("003"),
            FolderDraft {
                name: "Archive".into(),
                ..FolderDraft::default()
            },
            t0,
        )
        .unwrap();

    // No-op rename keeps revision 1; real rename bumps to 2.
    let same = store.rename_folder(ws, root.id, " Projects ", t1).unwrap();
    assert_eq!(same.revision, Revision::INITIAL);
    let renamed = store.rename_folder(ws, root.id, "Engineering", t1).unwrap();
    assert_eq!(renamed.name.as_str(), "Engineering");
    assert_eq!(renamed.revision.get(), 2);

    // Moving root into itself or descendant is rejected.
    let self_cycle = store.move_folder(ws, root.id, Some(root.id), t1);
    assert!(matches!(
        self_cycle,
        Err(StorageError::Domain(DomainError::FolderCycle))
    ));
    let desc_cycle = store.move_folder(ws, root.id, Some(child.id), t1);
    assert!(matches!(
        desc_cycle,
        Err(StorageError::Domain(DomainError::FolderCycle))
    ));

    // Moving to nonexistent parent fails with InvalidReference.
    let missing_parent = store.move_folder(ws, root.id, Some(folder_id("999")), t1);
    assert!(matches!(
        missing_parent,
        Err(StorageError::InvalidReference { field: "parent_id" })
    ));

    // Moving child under other and back to root works.
    let moved = store.move_folder(ws, child.id, Some(other.id), t1).unwrap();
    assert_eq!(moved.parent_id, Some(other.id));
    assert_eq!(moved.revision.get(), 2);

    let at_root = store.move_folder(ws, child.id, None, t1).unwrap();
    assert_eq!(at_root.parent_id, None);
    assert_eq!(at_root.revision.get(), 3);
}

#[test]
fn deleting_folder_branch_trashes_descendant_notes_atomically() {
    let mut store = SqliteStore::open_in_memory().unwrap();
    let ws = bootstrap_empty(&mut store);
    let t0 = ts("2026-01-01T00:00:00Z");
    let t1 = ts("2026-01-02T00:00:00Z");
    let t2 = ts("2026-01-03T00:00:00Z");

    let parent = store
        .create_folder(
            ws,
            folder_id("001"),
            FolderDraft {
                name: "Parent".into(),
                ..FolderDraft::default()
            },
            t0,
        )
        .unwrap();
    let nested = store
        .create_folder(
            ws,
            folder_id("002"),
            FolderDraft {
                name: "Nested".into(),
                parent_id: Some(parent.id),
                project_id: None,
            },
            t0,
        )
        .unwrap();
    let keep = store
        .create_folder(
            ws,
            folder_id("003"),
            FolderDraft {
                name: "Keep".into(),
                ..FolderDraft::default()
            },
            t0,
        )
        .unwrap();

    let n_parent = store
        .create_note(
            ws,
            note_id("001"),
            NoteDraft {
                title: "In parent".into(),
                folder_id: Some(parent.id),
                ..NoteDraft::default()
            },
            t0,
        )
        .unwrap();
    let n_nested = store
        .create_note(
            ws,
            note_id("002"),
            NoteDraft {
                title: "In nested".into(),
                folder_id: Some(nested.id),
                ..NoteDraft::default()
            },
            t0,
        )
        .unwrap();
    let n_keep = store
        .create_note(
            ws,
            note_id("003"),
            NoteDraft {
                title: "Kept".into(),
                folder_id: Some(keep.id),
                ..NoteDraft::default()
            },
            t0,
        )
        .unwrap();

    let outcome = store.delete_folder(ws, parent.id, t1).unwrap();
    assert_eq!(outcome.deleted_folder_ids.len(), 2);
    assert_eq!(outcome.trashed_note_ids.len(), 2);

    let snapshot = store.notes_snapshot(ws).unwrap();
    assert_eq!(snapshot.folders.len(), 1);
    assert_eq!(snapshot.folders[0].id, keep.id);
    assert_eq!(snapshot.notes.len(), 1);
    assert_eq!(snapshot.notes[0].id, n_keep.id);
    assert_eq!(snapshot.trashed_notes.len(), 2);
    for trashed in &snapshot.trashed_notes {
        assert_eq!(trashed.folder_id, None);
        assert_eq!(trashed.deleted_at, Some(t1));
        assert_eq!(trashed.revision.get(), 2);
    }

    // Restoring a note from a deleted folder lands it at root (`folder_id = None`).
    let restored = store.restore_note(ws, n_nested.id, t2).unwrap();
    assert_eq!(restored.folder_id, None);
    assert!(!restored.is_trashed());
    assert_eq!(restored.revision.get(), 3);
    assert!(
        store
            .get_note(ws, n_parent.id)
            .unwrap()
            .unwrap()
            .is_trashed()
    );
}

#[test]
fn note_crud_trash_restore_and_purge_lifecycle() {
    let mut store = SqliteStore::open_in_memory().unwrap();
    let ws = bootstrap_empty(&mut store);
    let t0 = ts("2026-01-01T00:00:00Z");
    let t1 = ts("2026-01-02T00:00:00Z");
    let t2 = ts("2026-01-03T00:00:00Z");
    let t3 = ts("2026-01-04T00:00:00Z");

    let folder = store
        .create_folder(
            ws,
            folder_id("001"),
            FolderDraft {
                name: "Journal".into(),
                ..FolderDraft::default()
            },
            t0,
        )
        .unwrap();

    let note = store
        .create_note(
            ws,
            note_id("001"),
            NoteDraft {
                title: "Day 1".into(),
                body_md: "Initial draft".into(),
                folder_id: Some(folder.id),
                project_id: None,
                favorite: false,
            },
            t0,
        )
        .unwrap();
    assert_eq!(note.revision, Revision::INITIAL);

    // Invalid update rolls back / does not touch persisted state.
    let err = store
        .update_note(
            ws,
            note.id,
            NoteUpdate {
                title: Some("   ".into()),
                favorite: Some(true),
                ..NoteUpdate::default()
            },
            t1,
        )
        .unwrap_err();
    assert!(matches!(
        err,
        StorageError::Domain(DomainError::Validation { errors })
            if errors.len() == 1 && errors[0].field == "title" && errors[0].error == TextError::Empty
    ));
    let still_original = store.get_note(ws, note.id).unwrap().unwrap();
    assert_eq!(still_original, note);

    // Valid update applies fields and bumps revision.
    let updated = store
        .update_note(
            ws,
            note.id,
            NoteUpdate {
                body_md: Some("# Day 1\n\nShipped SQLite store.".into()),
                favorite: Some(true),
                ..NoteUpdate::default()
            },
            t1,
        )
        .unwrap();
    assert_eq!(updated.revision.get(), 2);
    assert!(updated.favorite);

    // Active note cannot be permanently deleted without trashing first.
    let premature = store.permanently_delete_note(ws, note.id);
    assert!(matches!(
        premature,
        Err(StorageError::Domain(DomainError::NoteNotTrashed))
    ));

    // Trash -> restore keeps original folder because it still exists.
    let trashed = store.trash_note(ws, note.id, t2).unwrap();
    assert!(trashed.is_trashed());
    assert_eq!(trashed.folder_id, Some(folder.id));

    let restored = store.restore_note(ws, note.id, t3).unwrap();
    assert!(!restored.is_trashed());
    assert_eq!(restored.folder_id, Some(folder.id));
    assert_eq!(restored.revision.get(), 4);

    // Move to root, trash again, then permanently delete.
    let at_root = store
        .update_note(
            ws,
            note.id,
            NoteUpdate {
                folder_id: Some(None),
                ..NoteUpdate::default()
            },
            t3,
        )
        .unwrap();
    assert_eq!(at_root.folder_id, None);

    store.trash_note(ws, note.id, t3).unwrap();
    store.permanently_delete_note(ws, note.id).unwrap();
    assert!(store.get_note(ws, note.id).unwrap().is_none());

    // Empty trash deletes multiple trashed notes and keeps active ones.
    let active = store
        .create_note(
            ws,
            note_id("002"),
            NoteDraft {
                title: "Active".into(),
                ..NoteDraft::default()
            },
            t3,
        )
        .unwrap();
    let to_purge_a = store
        .create_note(
            ws,
            note_id("003"),
            NoteDraft {
                title: "Purge A".into(),
                ..NoteDraft::default()
            },
            t3,
        )
        .unwrap();
    let to_purge_b = store
        .create_note(
            ws,
            note_id("004"),
            NoteDraft {
                title: "Purge B".into(),
                ..NoteDraft::default()
            },
            t3,
        )
        .unwrap();
    store.trash_note(ws, to_purge_a.id, t3).unwrap();
    store.trash_note(ws, to_purge_b.id, t3).unwrap();

    let purged = store.empty_trash(ws).unwrap();
    assert_eq!(purged, 2);
    assert_eq!(store.list_notes(ws).unwrap().len(), 1);
    assert_eq!(store.list_notes(ws).unwrap()[0].id, active.id);
    assert!(store.list_trashed_notes(ws).unwrap().is_empty());
}

#[test]
fn enforces_workspace_isolation() {
    let mut store = SqliteStore::open_in_memory().unwrap();
    let ws_a = bootstrap_empty(&mut store);
    let ws_b = ws_id("002");

    // Nonexistent workspace returns NotFound.
    assert!(matches!(
        store.notes_snapshot(ws_b),
        Err(StorageError::NotFound {
            entity: "workspace"
        })
    ));

    let folder_a = store
        .create_folder(
            ws_a,
            folder_id("001"),
            FolderDraft {
                name: "Private".into(),
                ..FolderDraft::default()
            },
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap();
    let note_a = store
        .create_note(
            ws_a,
            note_id("001"),
            NoteDraft {
                title: "Secret".into(),
                folder_id: Some(folder_a.id),
                ..NoteDraft::default()
            },
            ts("2026-01-01T00:00:00Z"),
        )
        .unwrap();

    assert!(store.get_folder(ws_b, folder_a.id).unwrap().is_none());
    assert!(store.get_note(ws_b, note_a.id).unwrap().is_none());
    assert!(matches!(
        store.trash_note(ws_b, note_a.id, ts("2026-01-02T00:00:00Z")),
        Err(StorageError::NotFound { entity: "note" })
    ));
}
