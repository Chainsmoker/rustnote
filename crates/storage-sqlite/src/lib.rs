//! Local SQLite persistence for native hosts (Tauri desktop and future CLI).
//!
//! All domain validation and state transitions stay in `workspace-core`; this
//! crate handles schema migrations, transactional SQLite I/O and referential
//! integrity. See ADR 0004.

#![forbid(unsafe_code)]

mod error;
mod mapping;
mod migrations;

use std::collections::HashMap;
use std::fmt;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use workspace_core::{
    DeleteFolderOutcome, DomainError, EntityName, Folder, FolderDraft, FolderId, Note, NoteDraft,
    NoteId, NoteUpdate, NotesSnapshot, ProjectId, RepositoryError, Timestamp, Workspace,
    WorkspaceId,
};

pub use error::StorageError;
pub use migrations::CURRENT_SCHEMA_VERSION;
pub use workspace_core::{
    DeleteFolderOutcome as SqliteDeleteFolderOutcome, NotesSnapshot as SqliteNotesSnapshot,
};

use mapping::{folder_from_row, note_from_row, revision_to_sql, workspace_from_row};

const RANK_STEP: i64 = 1000;

impl From<StorageError> for RepositoryError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::Domain(domain) => Self::Domain(domain),
            StorageError::NotFound { entity } => Self::NotFound { entity },
            StorageError::InvalidReference { field } => Self::InvalidReference { field },
            StorageError::CorruptData(msg) => Self::CorruptData(msg),
            StorageError::UnsupportedSchemaVersion { found, supported } => Self::Backend(format!(
                "database schema version {found} is newer than supported version {supported}"
            )),
            StorageError::Io(err) => Self::Backend(err.to_string()),
            StorageError::Sqlite(err) => Self::Backend(err.to_string()),
        }
    }
}

/// Single-writer local SQLite database handle.
pub struct SqliteStore {
    conn: Connection,
}

impl fmt::Debug for SqliteStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SqliteStore").finish_non_exhaustive()
    }
}

impl SqliteStore {
    /// Opens (or creates) a file-backed SQLite database, enables WAL and
    /// foreign keys, and applies pending migrations.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let path = path.as_ref();
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)?;
        }
        let mut conn = Connection::open(path)?;
        configure_connection(&conn, true)?;
        migrations::apply_migrations(&mut conn)?;
        Ok(Self { conn })
    }

    /// Opens an isolated in-memory database with the full schema applied.
    /// Intended for tests.
    pub fn open_in_memory() -> Result<Self, StorageError> {
        let mut conn = Connection::open_in_memory()?;
        configure_connection(&conn, false)?;
        migrations::apply_migrations(&mut conn)?;
        Ok(Self { conn })
    }

    /// Returns the database's current `PRAGMA user_version`.
    pub fn schema_version(&self) -> Result<i32, StorageError> {
        migrations::schema_version(&self.conn)
    }

    // -------------------------------------------------------------------------
    // Workspace bootstrap
    // -------------------------------------------------------------------------

    /// Returns the existing local workspace or creates an empty one on first run.
    ///
    /// No sample folders or notes are seeded.
    pub fn get_or_create_default_workspace(
        &mut self,
        id_if_created: WorkspaceId,
        default_name: EntityName,
        now: Timestamp,
    ) -> Result<Workspace, StorageError> {
        let tx = self.conn.transaction()?;
        let existing = tx
            .query_row(
                "SELECT id, name, created_at, updated_at, revision
                 FROM workspaces
                 ORDER BY created_at ASC, id ASC
                 LIMIT 1",
                [],
                |row| Ok(workspace_from_row(row)),
            )
            .optional()?
            .transpose()?;

        if let Some(workspace) = existing {
            tx.commit()?;
            return Ok(workspace);
        }

        let workspace = Workspace::create(id_if_created, default_name, now);
        tx.execute(
            "INSERT INTO workspaces (id, name, created_at, updated_at, revision)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                workspace.id.to_string(),
                workspace.name.as_str(),
                workspace.created_at.to_rfc3339(),
                workspace.updated_at.to_rfc3339(),
                revision_to_sql(workspace.revision)?,
            ],
        )?;
        tx.commit()?;
        Ok(workspace)
    }

    pub fn get_workspace(&self, id: WorkspaceId) -> Result<Option<Workspace>, StorageError> {
        self.conn
            .query_row(
                "SELECT id, name, created_at, updated_at, revision
                 FROM workspaces
                 WHERE id = ?1",
                params![id.to_string()],
                |row| Ok(workspace_from_row(row)),
            )
            .optional()?
            .transpose()
    }

    // -------------------------------------------------------------------------
    // Notes tree snapshot
    // -------------------------------------------------------------------------

    /// Loads folders, active notes and trashed notes inside one read transaction.
    pub fn notes_snapshot(
        &mut self,
        workspace_id: WorkspaceId,
    ) -> Result<NotesSnapshot, StorageError> {
        let tx = self.conn.transaction()?;
        ensure_workspace_exists(&tx, workspace_id)?;
        let folders = list_folders_tx(&tx, workspace_id)?;
        let notes = list_notes_tx(&tx, workspace_id, false)?;
        let trashed_notes = list_notes_tx(&tx, workspace_id, true)?;
        tx.commit()?;
        Ok(NotesSnapshot {
            folders,
            notes,
            archived_notes: Vec::new(),
            trashed_notes,
        })
    }

    // -------------------------------------------------------------------------
    // Folders
    // -------------------------------------------------------------------------

    pub fn list_folders(&self, workspace_id: WorkspaceId) -> Result<Vec<Folder>, StorageError> {
        list_folders_conn(&self.conn, workspace_id)
    }

    pub fn get_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
    ) -> Result<Option<Folder>, StorageError> {
        get_folder_conn(&self.conn, workspace_id, id)
    }

    pub fn create_folder(
        &mut self,
        workspace_id: WorkspaceId,
        id: FolderId,
        draft: FolderDraft,
        now: Timestamp,
    ) -> Result<Folder, StorageError> {
        let tx = self.conn.transaction()?;
        ensure_workspace_exists(&tx, workspace_id)?;
        if let Some(parent_id) = draft.parent_id {
            ensure_folder_exists(&tx, workspace_id, parent_id, "parent_id")?;
        }
        if let Some(project_id) = draft.project_id {
            ensure_project_exists(&tx, workspace_id, project_id)?;
        }

        let next_rank = next_sibling_folder_rank(&tx, workspace_id, draft.parent_id)?;
        let folder = Folder::create(id, workspace_id, draft, next_rank, now)?;

        tx.execute(
            "INSERT INTO folders (
                id, workspace_id, parent_id, project_id, name, rank,
                created_at, updated_at, revision
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                folder.id.to_string(),
                folder.workspace_id.to_string(),
                folder.parent_id.map(|p| p.to_string()),
                folder.project_id.map(|p| p.to_string()),
                folder.name.as_str(),
                folder.rank,
                folder.created_at.to_rfc3339(),
                folder.updated_at.to_rfc3339(),
                revision_to_sql(folder.revision)?,
            ],
        )?;
        tx.commit()?;
        Ok(folder)
    }

    pub fn rename_folder(
        &mut self,
        workspace_id: WorkspaceId,
        id: FolderId,
        name: &str,
        now: Timestamp,
    ) -> Result<Folder, StorageError> {
        let tx = self.conn.transaction()?;
        let mut folder = get_folder_conn(&tx, workspace_id, id)?
            .ok_or(StorageError::NotFound { entity: "folder" })?;

        if folder.rename(name, now)? {
            tx.execute(
                "UPDATE folders
                 SET name = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
                params![
                    folder.name.as_str(),
                    folder.updated_at.to_rfc3339(),
                    revision_to_sql(folder.revision)?,
                    workspace_id.to_string(),
                    id.to_string(),
                ],
            )?;
        }
        tx.commit()?;
        Ok(folder)
    }

    pub fn move_folder(
        &mut self,
        workspace_id: WorkspaceId,
        id: FolderId,
        new_parent_id: Option<FolderId>,
        now: Timestamp,
    ) -> Result<Folder, StorageError> {
        let tx = self.conn.transaction()?;
        let mut folder = get_folder_conn(&tx, workspace_id, id)?
            .ok_or(StorageError::NotFound { entity: "folder" })?;

        let parents = folder_parent_map(&tx, workspace_id)?;
        if let Some(target_parent) = new_parent_id
            && !parents.contains_key(&target_parent)
        {
            return Err(StorageError::InvalidReference { field: "parent_id" });
        }

        if folder.move_to(
            new_parent_id,
            |fid| parents.get(&fid).copied().flatten(),
            now,
        )? {
            let next_rank = next_sibling_folder_rank(&tx, workspace_id, new_parent_id)?;
            folder.rank = next_rank;
            tx.execute(
                "UPDATE folders
                 SET parent_id = ?1, rank = ?2, updated_at = ?3, revision = ?4
                 WHERE workspace_id = ?5 AND id = ?6",
                params![
                    folder.parent_id.map(|p| p.to_string()),
                    folder.rank,
                    folder.updated_at.to_rfc3339(),
                    revision_to_sql(folder.revision)?,
                    workspace_id.to_string(),
                    id.to_string(),
                ],
            )?;
        }
        tx.commit()?;
        Ok(folder)
    }

    /// Deletes a folder and all nested subfolders, moving any active notes in
    /// the branch to the trash atomically.
    pub fn delete_folder(
        &mut self,
        workspace_id: WorkspaceId,
        id: FolderId,
        now: Timestamp,
    ) -> Result<DeleteFolderOutcome, StorageError> {
        let tx = self.conn.transaction()?;

        let deleted_folder_ids = {
            let mut stmt = tx.prepare(
                "WITH RECURSIVE branch(id) AS (
                    SELECT id FROM folders WHERE workspace_id = ?1 AND id = ?2
                    UNION ALL
                    SELECT f.id FROM folders f
                    JOIN branch b ON f.parent_id = b.id
                    WHERE f.workspace_id = ?1
                 )
                 SELECT id FROM branch",
            )?;
            let rows = stmt
                .query_map(params![workspace_id.to_string(), id.to_string()], |row| {
                    row.get::<_, String>(0)
                })?;
            let mut ids = Vec::new();
            for raw in rows {
                let id_str = raw?;
                let parsed = id_str.parse::<FolderId>().map_err(|e| {
                    StorageError::CorruptData(format!("invalid folders.id in branch: {e}"))
                })?;
                ids.push(parsed);
            }
            ids
        };

        if deleted_folder_ids.is_empty() {
            return Err(StorageError::NotFound { entity: "folder" });
        }

        let mut active_branch_notes = {
            let mut stmt = tx.prepare(
                "WITH RECURSIVE branch(id) AS (
                    SELECT id FROM folders WHERE workspace_id = ?1 AND id = ?2
                    UNION ALL
                    SELECT f.id FROM folders f
                    JOIN branch b ON f.parent_id = b.id
                    WHERE f.workspace_id = ?1
                 )
                 SELECT id, workspace_id, folder_id, project_id, title, body_md,
                        favorite, deleted_at, created_at, updated_at, revision
                 FROM notes
                 WHERE workspace_id = ?1
                   AND deleted_at IS NULL
                   AND folder_id IN (SELECT id FROM branch)",
            )?;
            let rows = stmt
                .query_map(params![workspace_id.to_string(), id.to_string()], |row| {
                    Ok(note_from_row(row))
                })?;
            let mut notes = Vec::new();
            for row in rows {
                notes.push(row??);
            }
            notes
        };

        let mut trashed_note_ids = Vec::with_capacity(active_branch_notes.len());
        for note in &mut active_branch_notes {
            note.trash(now)?;
            note.folder_id = None;
            tx.execute(
                "UPDATE notes
                 SET folder_id = NULL, deleted_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
                params![
                    note.deleted_at.map(|ts| ts.to_rfc3339()),
                    note.updated_at.to_rfc3339(),
                    revision_to_sql(note.revision)?,
                    workspace_id.to_string(),
                    note.id.to_string(),
                ],
            )?;
            trashed_note_ids.push(note.id);
        }

        // ON DELETE CASCADE deletes descendant folders; ON DELETE SET NULL
        // detaches any already-trashed notes that still pointed into this branch.
        tx.execute(
            "DELETE FROM folders WHERE workspace_id = ?1 AND id = ?2",
            params![workspace_id.to_string(), id.to_string()],
        )?;

        tx.commit()?;
        Ok(DeleteFolderOutcome {
            deleted_folder_ids,
            trashed_note_ids,
        })
    }

    // -------------------------------------------------------------------------
    // Notes
    // -------------------------------------------------------------------------

    pub fn list_notes(&self, workspace_id: WorkspaceId) -> Result<Vec<Note>, StorageError> {
        list_notes_conn(&self.conn, workspace_id, false)
    }

    pub fn list_trashed_notes(&self, workspace_id: WorkspaceId) -> Result<Vec<Note>, StorageError> {
        list_notes_conn(&self.conn, workspace_id, true)
    }

    pub fn get_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
    ) -> Result<Option<Note>, StorageError> {
        get_note_conn(&self.conn, workspace_id, id)
    }

    pub fn create_note(
        &mut self,
        workspace_id: WorkspaceId,
        id: NoteId,
        draft: NoteDraft,
        now: Timestamp,
    ) -> Result<Note, StorageError> {
        let tx = self.conn.transaction()?;
        ensure_workspace_exists(&tx, workspace_id)?;
        if let Some(folder_id) = draft.folder_id {
            ensure_folder_exists(&tx, workspace_id, folder_id, "folder_id")?;
        }
        if let Some(project_id) = draft.project_id {
            ensure_project_exists(&tx, workspace_id, project_id)?;
        }

        let note = Note::create(id, workspace_id, draft, now)?;
        tx.execute(
            "INSERT INTO notes (
                id, workspace_id, folder_id, project_id, title, body_md,
                favorite, deleted_at, created_at, updated_at, revision
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                note.id.to_string(),
                note.workspace_id.to_string(),
                note.folder_id.map(|f| f.to_string()),
                note.project_id.map(|p| p.to_string()),
                note.title.as_str(),
                note.body_md.as_str(),
                i64::from(note.favorite),
                note.deleted_at.map(|ts| ts.to_rfc3339()),
                note.created_at.to_rfc3339(),
                note.updated_at.to_rfc3339(),
                revision_to_sql(note.revision)?,
            ],
        )?;
        tx.commit()?;
        Ok(note)
    }

    pub fn update_note(
        &mut self,
        workspace_id: WorkspaceId,
        id: NoteId,
        patch: NoteUpdate,
        now: Timestamp,
    ) -> Result<Note, StorageError> {
        let tx = self.conn.transaction()?;
        let mut note = get_note_conn(&tx, workspace_id, id)?
            .ok_or(StorageError::NotFound { entity: "note" })?;

        if let Some(Some(folder_id)) = patch.folder_id {
            ensure_folder_exists(&tx, workspace_id, folder_id, "folder_id")?;
        }
        if let Some(Some(project_id)) = patch.project_id {
            ensure_project_exists(&tx, workspace_id, project_id)?;
        }

        if note.apply_update(patch, now)? {
            tx.execute(
                "UPDATE notes
                 SET folder_id = ?1, project_id = ?2, title = ?3, body_md = ?4,
                     favorite = ?5, updated_at = ?6, revision = ?7
                 WHERE workspace_id = ?8 AND id = ?9",
                params![
                    note.folder_id.map(|f| f.to_string()),
                    note.project_id.map(|p| p.to_string()),
                    note.title.as_str(),
                    note.body_md.as_str(),
                    i64::from(note.favorite),
                    note.updated_at.to_rfc3339(),
                    revision_to_sql(note.revision)?,
                    workspace_id.to_string(),
                    id.to_string(),
                ],
            )?;
        }
        tx.commit()?;
        Ok(note)
    }

    pub fn trash_note(
        &mut self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> Result<Note, StorageError> {
        let tx = self.conn.transaction()?;
        let mut note = get_note_conn(&tx, workspace_id, id)?
            .ok_or(StorageError::NotFound { entity: "note" })?;

        note.trash(now)?;
        tx.execute(
            "UPDATE notes
             SET deleted_at = ?1, updated_at = ?2, revision = ?3
             WHERE workspace_id = ?4 AND id = ?5",
            params![
                note.deleted_at.map(|ts| ts.to_rfc3339()),
                note.updated_at.to_rfc3339(),
                revision_to_sql(note.revision)?,
                workspace_id.to_string(),
                id.to_string(),
            ],
        )?;
        tx.commit()?;
        Ok(note)
    }

    /// Restores a trashed note. If its previous folder no longer exists,
    /// places the note at workspace root (`folder_id = None`).
    pub fn restore_note(
        &mut self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> Result<Note, StorageError> {
        let tx = self.conn.transaction()?;
        let mut note = get_note_conn(&tx, workspace_id, id)?
            .ok_or(StorageError::NotFound { entity: "note" })?;

        let target_folder = match note.folder_id {
            Some(fid) if folder_exists(&tx, workspace_id, fid)? => Some(fid),
            _ => None,
        };

        note.restore(target_folder, now)?;
        tx.execute(
            "UPDATE notes
             SET folder_id = ?1, deleted_at = NULL, updated_at = ?2, revision = ?3
             WHERE workspace_id = ?4 AND id = ?5",
            params![
                note.folder_id.map(|f| f.to_string()),
                note.updated_at.to_rfc3339(),
                revision_to_sql(note.revision)?,
                workspace_id.to_string(),
                id.to_string(),
            ],
        )?;
        tx.commit()?;
        Ok(note)
    }

    /// Permanently removes a note that is already in the trash.
    pub fn permanently_delete_note(
        &mut self,
        workspace_id: WorkspaceId,
        id: NoteId,
    ) -> Result<(), StorageError> {
        let tx = self.conn.transaction()?;
        let note = get_note_conn(&tx, workspace_id, id)?
            .ok_or(StorageError::NotFound { entity: "note" })?;
        if !note.is_trashed() {
            return Err(StorageError::Domain(DomainError::NoteNotTrashed));
        }

        tx.execute(
            "DELETE FROM notes WHERE workspace_id = ?1 AND id = ?2",
            params![workspace_id.to_string(), id.to_string()],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Permanently removes every trashed note in the workspace and returns how
    /// many rows were deleted.
    pub fn empty_trash(&mut self, workspace_id: WorkspaceId) -> Result<usize, StorageError> {
        let tx = self.conn.transaction()?;
        ensure_workspace_exists(&tx, workspace_id)?;
        let deleted = tx.execute(
            "DELETE FROM notes WHERE workspace_id = ?1 AND deleted_at IS NOT NULL",
            params![workspace_id.to_string()],
        )?;
        tx.commit()?;
        Ok(deleted)
    }
}

fn configure_connection(conn: &Connection, file_backed: bool) -> Result<(), StorageError> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "busy_timeout", 5000)?;
    if file_backed {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
    }
    Ok(())
}

fn ensure_workspace_exists(
    conn: &Connection,
    workspace_id: WorkspaceId,
) -> Result<(), StorageError> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM workspaces WHERE id = ?1",
            params![workspace_id.to_string()],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_some() {
        Ok(())
    } else {
        Err(StorageError::NotFound {
            entity: "workspace",
        })
    }
}

fn folder_exists(
    conn: &Connection,
    workspace_id: WorkspaceId,
    folder_id: FolderId,
) -> Result<bool, StorageError> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM folders WHERE workspace_id = ?1 AND id = ?2",
            params![workspace_id.to_string(), folder_id.to_string()],
            |row| row.get(0),
        )
        .optional()?;
    Ok(exists.is_some())
}

fn ensure_folder_exists(
    conn: &Connection,
    workspace_id: WorkspaceId,
    folder_id: FolderId,
    field: &'static str,
) -> Result<(), StorageError> {
    if folder_exists(conn, workspace_id, folder_id)? {
        Ok(())
    } else {
        Err(StorageError::InvalidReference { field })
    }
}

fn ensure_project_exists(
    conn: &Connection,
    workspace_id: WorkspaceId,
    project_id: ProjectId,
) -> Result<(), StorageError> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM projects WHERE workspace_id = ?1 AND id = ?2",
            params![workspace_id.to_string(), project_id.to_string()],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_some() {
        Ok(())
    } else {
        Err(StorageError::InvalidReference {
            field: "project_id",
        })
    }
}

fn next_sibling_folder_rank(
    tx: &Transaction<'_>,
    workspace_id: WorkspaceId,
    parent_id: Option<FolderId>,
) -> Result<i64, StorageError> {
    let max_rank: Option<i64> = match parent_id {
        Some(pid) => tx.query_row(
            "SELECT MAX(rank) FROM folders WHERE workspace_id = ?1 AND parent_id = ?2",
            params![workspace_id.to_string(), pid.to_string()],
            |row| row.get(0),
        )?,
        None => tx.query_row(
            "SELECT MAX(rank) FROM folders WHERE workspace_id = ?1 AND parent_id IS NULL",
            params![workspace_id.to_string()],
            |row| row.get(0),
        )?,
    };
    Ok(max_rank.unwrap_or(0).saturating_add(RANK_STEP))
}

fn folder_parent_map(
    tx: &Transaction<'_>,
    workspace_id: WorkspaceId,
) -> Result<HashMap<FolderId, Option<FolderId>>, StorageError> {
    let mut stmt = tx.prepare("SELECT id, parent_id FROM folders WHERE workspace_id = ?1")?;
    let rows = stmt.query_map(params![workspace_id.to_string()], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
    })?;

    let mut map = HashMap::new();
    for row in rows {
        let (id_raw, parent_raw) = row?;
        let id = id_raw
            .parse::<FolderId>()
            .map_err(|e| StorageError::CorruptData(format!("invalid folders.id: {e}")))?;
        let parent = parent_raw
            .map(|p| {
                p.parse::<FolderId>().map_err(|e| {
                    StorageError::CorruptData(format!("invalid folders.parent_id: {e}"))
                })
            })
            .transpose()?;
        map.insert(id, parent);
    }
    Ok(map)
}

fn get_folder_conn(
    conn: &Connection,
    workspace_id: WorkspaceId,
    id: FolderId,
) -> Result<Option<Folder>, StorageError> {
    conn.query_row(
        "SELECT id, workspace_id, parent_id, project_id, name, rank,
                created_at, updated_at, revision
         FROM folders
         WHERE workspace_id = ?1 AND id = ?2",
        params![workspace_id.to_string(), id.to_string()],
        |row| Ok(folder_from_row(row)),
    )
    .optional()?
    .transpose()
}

fn list_folders_conn(
    conn: &Connection,
    workspace_id: WorkspaceId,
) -> Result<Vec<Folder>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT id, workspace_id, parent_id, project_id, name, rank,
                created_at, updated_at, revision
         FROM folders
         WHERE workspace_id = ?1
         ORDER BY rank ASC, name ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![workspace_id.to_string()], |row| {
        Ok(folder_from_row(row))
    })?;
    let mut folders = Vec::new();
    for row in rows {
        folders.push(row??);
    }
    Ok(folders)
}

fn list_folders_tx(
    tx: &Transaction<'_>,
    workspace_id: WorkspaceId,
) -> Result<Vec<Folder>, StorageError> {
    list_folders_conn(tx, workspace_id)
}

fn get_note_conn(
    conn: &Connection,
    workspace_id: WorkspaceId,
    id: NoteId,
) -> Result<Option<Note>, StorageError> {
    conn.query_row(
        "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                favorite, deleted_at, created_at, updated_at, revision
         FROM notes
         WHERE workspace_id = ?1 AND id = ?2",
        params![workspace_id.to_string(), id.to_string()],
        |row| Ok(note_from_row(row)),
    )
    .optional()?
    .transpose()
}

fn list_notes_conn(
    conn: &Connection,
    workspace_id: WorkspaceId,
    trashed: bool,
) -> Result<Vec<Note>, StorageError> {
    let sql = if trashed {
        "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                favorite, deleted_at, created_at, updated_at, revision
         FROM notes
         WHERE workspace_id = ?1 AND deleted_at IS NOT NULL
         ORDER BY deleted_at DESC, id ASC"
    } else {
        "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                favorite, deleted_at, created_at, updated_at, revision
         FROM notes
         WHERE workspace_id = ?1 AND deleted_at IS NULL
         ORDER BY updated_at DESC, id ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![workspace_id.to_string()], |row| {
        Ok(note_from_row(row))
    })?;
    let mut notes = Vec::new();
    for row in rows {
        notes.push(row??);
    }
    Ok(notes)
}

fn list_notes_tx(
    tx: &Transaction<'_>,
    workspace_id: WorkspaceId,
    trashed: bool,
) -> Result<Vec<Note>, StorageError> {
    list_notes_conn(tx, workspace_id, trashed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_migration_rolls_back_schema_and_version() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn, false).unwrap();
        migrations::apply_migrations(&mut conn).unwrap();
        assert_eq!(
            migrations::schema_version(&conn).unwrap(),
            CURRENT_SCHEMA_VERSION
        );

        let err = migrations::apply_single_migration(
            &mut conn,
            CURRENT_SCHEMA_VERSION + 1,
            "CREATE TABLE temp_ok (id TEXT PRIMARY KEY); INVALID SQL STATEMENT;",
        );
        assert!(err.is_err());
        assert_eq!(
            migrations::schema_version(&conn).unwrap(),
            CURRENT_SCHEMA_VERSION
        );
        let exists: Option<String> = conn
            .query_row(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'temp_ok'",
                [],
                |row| row.get(0),
            )
            .optional()
            .unwrap();
        assert!(exists.is_none());
    }
}
