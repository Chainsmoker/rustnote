use std::collections::{HashMap, HashSet};

use worker::d1::D1Type;
use workspace_core::{
    DeleteFileFolderOutcome, DomainError, FileAsset, FileAttachedNote, FileAttachedNoteDraft,
    FileFolder, FileFolderDraft, FileFolderId, FileId, FileNoteId, FileRecord, FileUpdate,
    FilesRepository, FilesSnapshot, FolderShare, FolderShareId, FolderShareRecord, NewFileRecord,
    NoteId, PublicSharedFile, RepositoryError, ShareGrantId, Timestamp, WorkspaceId,
};

use crate::rows::{FileAttachedNoteRow, FileFolderRow, FileNoteLinkRow, FileRow, FolderShareRow};
use crate::{D1Store, d1_err, opt_text, rev_to_d1};

impl D1Store<'_> {
    async fn file_folder_exists(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
    ) -> Result<bool, RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = folder_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare("SELECT 1 AS ok FROM file_folders WHERE workspace_id = ?1 AND id = ?2")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        Ok(found.is_some())
    }

    async fn get_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
    ) -> Result<Option<FileFolder>, RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, parent_id, name, created_at, updated_at, revision
                 FROM file_folders
                 WHERE workspace_id = ?1 AND id = ?2",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<FileFolderRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(FileFolder::try_from).transpose()
    }

    async fn list_file_folders(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<FileFolder>, RepositoryError> {
        let ws = workspace_id.to_string();
        let rows: Vec<FileFolderRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, parent_id, name, created_at, updated_at, revision
                 FROM file_folders
                 WHERE workspace_id = ?1
                 ORDER BY name ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(FileFolder::try_from).collect()
    }

    async fn ensure_sibling_folder_name_unique(
        &self,
        workspace_id: WorkspaceId,
        parent_id: Option<FileFolderId>,
        name: &str,
        excluding_id: Option<FileFolderId>,
    ) -> Result<(), RepositoryError> {
        let folders = self.list_file_folders(workspace_id).await?;
        let candidate = name.trim().to_ascii_lowercase();
        let conflict = folders.iter().any(|folder| {
            Some(folder.id) != excluding_id
                && folder.parent_id == parent_id
                && folder.name.as_str().to_ascii_lowercase() == candidate
        });
        if conflict {
            Err(RepositoryError::Conflict { field: "name" })
        } else {
            Ok(())
        }
    }

    pub async fn list_non_trashed_file_records(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<FileRecord>, RepositoryError> {
        let all = self.list_file_records(workspace_id).await?;
        Ok(all
            .into_iter()
            .filter(|rec| !rec.file.is_trashed())
            .collect())
    }

    async fn list_file_records(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<FileRecord>, RepositoryError> {
        let ws = workspace_id.to_string();
        let file_rows: Vec<FileRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, name, mime_type, kind, size_bytes,
                        sha256, r2_key, favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM files
                 WHERE workspace_id = ?1
                 ORDER BY name ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let link_rows: Vec<FileNoteLinkRow> = self
            .db
            .prepare(
                "SELECT l.file_id, l.note_id
                 FROM file_note_links l
                 INNER JOIN files f ON f.id = l.file_id
                 INNER JOIN notes n ON n.id = l.note_id
                 WHERE f.workspace_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY l.created_at DESC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let attached_rows: Vec<FileAttachedNoteRow> = self
            .db
            .prepare(
                "SELECT id, file_id, workspace_id, title, format, body, created_at
                 FROM file_notes
                 WHERE workspace_id = ?1
                 ORDER BY created_at DESC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut links_by_file: HashMap<String, Vec<NoteId>> = HashMap::new();
        for row in link_rows {
            let note_id: NoteId = row
                .note_id
                .parse()
                .map_err(|e| RepositoryError::CorruptData(format!("invalid note_id: {e}")))?;
            links_by_file.entry(row.file_id).or_default().push(note_id);
        }

        let mut notes_by_file: HashMap<String, Vec<FileAttachedNote>> = HashMap::new();
        for row in attached_rows {
            let note = FileAttachedNote::try_from(row)?;
            notes_by_file
                .entry(note.file_id.to_string())
                .or_default()
                .push(note);
        }

        let mut records = Vec::with_capacity(file_rows.len());
        for row in file_rows {
            let key = row.id.clone();
            let mut rec = FileRecord::try_from(row)?;
            if let Some(links) = links_by_file.remove(&key) {
                rec.file.linked_note_ids = links;
            }
            if let Some(notes) = notes_by_file.remove(&key) {
                rec.file.attached_notes = notes;
            }
            records.push(rec);
        }
        Ok(records)
    }

    async fn load_file_relations(&self, file: &mut FileAsset) -> Result<(), RepositoryError> {
        let fid = file.id.to_string();
        let link_rows: Vec<FileNoteLinkRow> = self
            .db
            .prepare(
                "SELECT l.file_id, l.note_id
                 FROM file_note_links l
                 INNER JOIN notes n ON n.id = l.note_id
                 WHERE l.file_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY l.created_at DESC",
            )
            .bind_refs(&[D1Type::Text(&fid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut linked = Vec::with_capacity(link_rows.len());
        for row in link_rows {
            let note_id: NoteId = row
                .note_id
                .parse()
                .map_err(|e| RepositoryError::CorruptData(format!("invalid note_id: {e}")))?;
            linked.push(note_id);
        }

        let attached_rows: Vec<FileAttachedNoteRow> = self
            .db
            .prepare(
                "SELECT id, file_id, workspace_id, title, format, body, created_at
                 FROM file_notes
                 WHERE file_id = ?1
                 ORDER BY created_at DESC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&fid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        file.linked_note_ids = linked;
        file.attached_notes = attached_rows
            .into_iter()
            .map(FileAttachedNote::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        Ok(())
    }

    async fn ensure_note_in_workspace(
        &self,
        workspace_id: WorkspaceId,
        note_id: NoteId,
    ) -> Result<(), RepositoryError> {
        let ws = workspace_id.to_string();
        let nid = note_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM notes WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&nid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if found.is_some() {
            Ok(())
        } else {
            Err(RepositoryError::InvalidReference { field: "note_id" })
        }
    }

    async fn collect_subtree_folder_ids(
        &self,
        workspace_id: WorkspaceId,
        root_folder_id: FileFolderId,
    ) -> Result<Option<(FileFolder, Vec<FileFolder>, HashSet<FileFolderId>)>, RepositoryError> {
        let all_folders = self.list_file_folders(workspace_id).await?;
        let Some(root) = all_folders.iter().find(|f| f.id == root_folder_id).cloned() else {
            return Ok(None);
        };

        let mut included = HashSet::from([root.id]);
        let mut added = true;
        while added {
            added = false;
            for folder in &all_folders {
                if let Some(pid) = folder.parent_id
                    && included.contains(&pid)
                    && included.insert(folder.id)
                {
                    added = true;
                }
            }
        }

        let subtree: Vec<FileFolder> = all_folders
            .into_iter()
            .filter(|f| included.contains(&f.id))
            .collect();
        Ok(Some((root, subtree, included)))
    }
}

impl FilesRepository for D1Store<'_> {
    async fn files_snapshot(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<FilesSnapshot, RepositoryError> {
        let folders = self.list_file_folders(workspace_id).await?;
        let records = self.list_file_records(workspace_id).await?;
        let mut files = Vec::new();
        let mut archived_files = Vec::new();
        let mut trashed_files = Vec::new();
        let mut total_bytes: u64 = 0;

        for rec in records {
            total_bytes = total_bytes.saturating_add(rec.file.size_bytes);
            if rec.file.is_trashed() {
                trashed_files.push(rec.file);
            } else if rec.file.is_archived() {
                archived_files.push(rec.file);
            } else {
                files.push(rec.file);
            }
        }

        let ws = workspace_id.to_string();
        let share_rows: Vec<FolderShareRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, token, password_hash, password_salt,
                        expires_at, revoked_at, created_at, updated_at
                 FROM folder_shares
                 WHERE workspace_id = ?1 AND revoked_at IS NULL
                 ORDER BY created_at DESC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        let shares = share_rows
            .into_iter()
            .map(|r| FolderShareRecord::try_from(r).map(|rec| rec.share))
            .collect::<Result<Vec<_>, _>>()?;

        Ok(FilesSnapshot {
            folders,
            files,
            archived_files,
            trashed_files,
            shares,
            total_bytes,
        })
    }

    async fn create_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        draft: FileFolderDraft,
        now: Timestamp,
    ) -> Result<FileFolder, RepositoryError> {
        if let Some(parent_id) = draft.parent_id
            && !self.file_folder_exists(workspace_id, parent_id).await?
        {
            return Err(RepositoryError::InvalidReference { field: "parent_id" });
        }

        let folder = FileFolder::create(id, workspace_id, draft, now)?;
        self.ensure_sibling_folder_name_unique(
            workspace_id,
            folder.parent_id,
            folder.name.as_str(),
            None,
        )
        .await?;

        let fid = folder.id.to_string();
        let ws = workspace_id.to_string();
        let parent_str = folder.parent_id.map(|p| p.to_string());
        let name_str = folder.name.as_str();
        let created = folder.created_at.to_rfc3339();
        let updated = folder.updated_at.to_rfc3339();
        let rev = rev_to_d1(folder.revision)?;

        self.db
            .prepare(
                "INSERT INTO file_folders (id, workspace_id, parent_id, name, created_at, updated_at, revision)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .bind_refs(&[
                D1Type::Text(&fid),
                D1Type::Text(&ws),
                opt_text(parent_str.as_deref()),
                D1Type::Text(name_str),
                D1Type::Text(&created),
                D1Type::Text(&updated),
                D1Type::Real(rev),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(folder)
    }

    async fn rename_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        name: &str,
        now: Timestamp,
    ) -> Result<FileFolder, RepositoryError> {
        let mut folder =
            self.get_file_folder(workspace_id, id)
                .await?
                .ok_or(RepositoryError::NotFound {
                    entity: "file_folder",
                })?;

        if !folder.rename(name, now)? {
            return Ok(folder);
        }

        self.ensure_sibling_folder_name_unique(
            workspace_id,
            folder.parent_id,
            folder.name.as_str(),
            Some(folder.id),
        )
        .await?;

        let ws = workspace_id.to_string();
        let fid = folder.id.to_string();
        let updated = folder.updated_at.to_rfc3339();
        let rev = rev_to_d1(folder.revision)?;

        self.db
            .prepare(
                "UPDATE file_folders
                 SET name = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                D1Type::Text(folder.name.as_str()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(folder)
    }

    async fn move_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        new_parent_id: Option<FileFolderId>,
        now: Timestamp,
    ) -> Result<FileFolder, RepositoryError> {
        let folders = self.list_file_folders(workspace_id).await?;
        let Some(mut folder) = folders.iter().find(|f| f.id == id).cloned() else {
            return Err(RepositoryError::NotFound {
                entity: "file_folder",
            });
        };

        if let Some(target) = new_parent_id
            && !folders.iter().any(|f| f.id == target)
        {
            return Err(RepositoryError::InvalidReference { field: "parent_id" });
        }

        let parent_map: HashMap<FileFolderId, Option<FileFolderId>> =
            folders.iter().map(|f| (f.id, f.parent_id)).collect();
        let changed = folder.move_to(
            new_parent_id,
            |fid| parent_map.get(&fid).copied().flatten(),
            now,
        )?;
        if !changed {
            return Ok(folder);
        }

        self.ensure_sibling_folder_name_unique(
            workspace_id,
            folder.parent_id,
            folder.name.as_str(),
            Some(folder.id),
        )
        .await?;

        let ws = workspace_id.to_string();
        let fid = folder.id.to_string();
        let parent_str = folder.parent_id.map(|p| p.to_string());
        let updated = folder.updated_at.to_rfc3339();
        let rev = rev_to_d1(folder.revision)?;

        self.db
            .prepare(
                "UPDATE file_folders
                 SET parent_id = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(parent_str.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(folder)
    }

    async fn delete_file_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FileFolderId,
        now: Timestamp,
    ) -> Result<DeleteFileFolderOutcome, RepositoryError> {
        let Some((_, subtree_folders, folder_ids)) =
            self.collect_subtree_folder_ids(workspace_id, id).await?
        else {
            return Err(RepositoryError::NotFound {
                entity: "file_folder",
            });
        };

        let all_files = self.list_file_records(workspace_id).await?;
        let ws = workspace_id.to_string();
        let mut stmts = Vec::new();
        let mut trashed_file_ids = Vec::new();

        // Move non-trashed files inside the deleted folder branch to Trash
        // (folder_id = NULL) before deleting the folder rows so R2 objects
        // are preserved until permanently removed from Trash.
        for mut rec in all_files {
            if let Some(fid) = rec.file.folder_id
                && folder_ids.contains(&fid)
            {
                let file_id_str = rec.file.id.to_string();
                if rec.file.is_trashed() {
                    stmts.push(
                        self.db
                            .prepare(
                                "UPDATE files SET folder_id = NULL
                                 WHERE workspace_id = ?1 AND id = ?2",
                            )
                            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&file_id_str)])
                            .map_err(d1_err)?,
                    );
                } else {
                    rec.file.trash(now)?;
                    let deleted_ts = rec.file.deleted_at.map(|ts| ts.to_rfc3339());
                    let updated_ts = rec.file.updated_at.to_rfc3339();
                    let rev = rev_to_d1(rec.file.revision)?;
                    stmts.push(
                        self.db
                            .prepare(
                                "UPDATE files
                                 SET folder_id = NULL, deleted_at = ?1, updated_at = ?2, revision = ?3
                                 WHERE workspace_id = ?4 AND id = ?5",
                            )
                            .bind_refs(&[
                                opt_text(deleted_ts.as_deref()),
                                D1Type::Text(&updated_ts),
                                D1Type::Real(rev),
                                D1Type::Text(&ws),
                                D1Type::Text(&file_id_str),
                            ])
                            .map_err(d1_err)?,
                    );
                    trashed_file_ids.push(rec.file.id);
                }
            }
        }

        let fid = id.to_string();
        stmts.push(
            self.db
                .prepare("DELETE FROM file_folders WHERE workspace_id = ?1 AND id = ?2")
                .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
                .map_err(d1_err)?,
        );
        self.db.batch(stmts).await.map_err(d1_err)?;

        Ok(DeleteFileFolderOutcome {
            deleted_folder_ids: subtree_folders.into_iter().map(|f| f.id).collect(),
            trashed_file_ids,
        })
    }

    async fn ensure_file_folder_exists(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
    ) -> Result<(), RepositoryError> {
        if self.file_folder_exists(workspace_id, folder_id).await? {
            Ok(())
        } else {
            Err(RepositoryError::InvalidReference { field: "folder_id" })
        }
    }

    async fn insert_file(&self, record: NewFileRecord) -> Result<FileAsset, RepositoryError> {
        if let Some(folder_id) = record.folder_id {
            self.ensure_file_folder_exists(record.workspace_id, folder_id)
                .await?;
        }

        let id_str = record.id.to_string();
        let ws_str = record.workspace_id.to_string();
        let folder_str = record.folder_id.map(|f| f.to_string());
        let name_str = record.name.as_str();
        let kind_str = record.kind.as_str();
        let created = record.now.to_rfc3339();
        let size_f64 = record.size_bytes as f64;

        self.db
            .prepare(
                "INSERT INTO files
                 (id, workspace_id, folder_id, name, mime_type, kind, size_bytes,
                  sha256, r2_key, favorite, archived_at, deleted_at, created_at, updated_at, revision)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, NULL, NULL, ?10, ?11, 1)",
            )
            .bind_refs(&[
                D1Type::Text(&id_str),
                D1Type::Text(&ws_str),
                opt_text(folder_str.as_deref()),
                D1Type::Text(name_str),
                D1Type::Text(&record.mime_type),
                D1Type::Text(kind_str),
                D1Type::Real(size_f64),
                D1Type::Text(&record.sha256),
                D1Type::Text(&record.r2_key),
                D1Type::Text(&created),
                D1Type::Text(&created),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(FileAsset {
            id: record.id,
            workspace_id: record.workspace_id,
            folder_id: record.folder_id,
            name: record.name,
            mime_type: record.mime_type,
            kind: record.kind,
            size_bytes: record.size_bytes,
            sha256: record.sha256,
            favorite: false,
            archived_at: None,
            deleted_at: None,
            created_at: record.now,
            updated_at: record.now,
            revision: workspace_core::Revision::INITIAL,
            linked_note_ids: Vec::new(),
            attached_notes: Vec::new(),
        })
    }

    async fn get_file_record(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
    ) -> Result<Option<FileRecord>, RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, name, mime_type, kind, size_bytes,
                        sha256, r2_key, favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM files
                 WHERE workspace_id = ?1 AND id = ?2",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<FileRow>(None)
            .await
            .map_err(d1_err)?;

        let Some(row) = row else {
            return Ok(None);
        };
        let mut record = FileRecord::try_from(row)?;
        self.load_file_relations(&mut record.file).await?;
        Ok(Some(record))
    }

    async fn update_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        patch: FileUpdate,
        now: Timestamp,
    ) -> Result<FileAsset, RepositoryError> {
        let mut record = self
            .get_file_record(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;

        if let Some(Some(folder_id)) = patch.folder_id {
            self.ensure_file_folder_exists(workspace_id, folder_id)
                .await?;
        }

        if !record.file.apply_update(patch, now)? {
            return Ok(record.file);
        }

        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let folder_str = record.file.folder_id.map(|f| f.to_string());
        let updated = record.file.updated_at.to_rfc3339();
        let rev = rev_to_d1(record.file.revision)?;

        self.db
            .prepare(
                "UPDATE files
                 SET folder_id = ?1, name = ?2, kind = ?3, favorite = ?4, updated_at = ?5, revision = ?6
                 WHERE workspace_id = ?7 AND id = ?8",
            )
            .bind_refs(&[
                opt_text(folder_str.as_deref()),
                D1Type::Text(record.file.name.as_str()),
                D1Type::Text(record.file.kind.as_str()),
                D1Type::Integer(i32::from(record.file.favorite)),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(record.file)
    }

    async fn archive_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> Result<FileAsset, RepositoryError> {
        let mut record = self
            .get_file_record(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;

        record.file.archive(now)?;
        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let archived = record.file.archived_at.map(|ts| ts.to_rfc3339());
        let updated = record.file.updated_at.to_rfc3339();
        let rev = rev_to_d1(record.file.revision)?;

        self.db
            .prepare(
                "UPDATE files
                 SET archived_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(archived.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(record.file)
    }

    async fn unarchive_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> Result<FileAsset, RepositoryError> {
        let mut record = self
            .get_file_record(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;

        record.file.unarchive(now)?;
        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let updated = record.file.updated_at.to_rfc3339();
        let rev = rev_to_d1(record.file.revision)?;

        self.db
            .prepare(
                "UPDATE files
                 SET archived_at = NULL, updated_at = ?1, revision = ?2
                 WHERE workspace_id = ?3 AND id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(record.file)
    }

    async fn trash_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> Result<FileAsset, RepositoryError> {
        let mut record = self
            .get_file_record(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;

        record.file.trash(now)?;
        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let deleted = record.file.deleted_at.map(|ts| ts.to_rfc3339());
        let updated = record.file.updated_at.to_rfc3339();
        let rev = rev_to_d1(record.file.revision)?;

        self.db
            .prepare(
                "UPDATE files
                 SET deleted_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(deleted.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(record.file)
    }

    async fn restore_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
        now: Timestamp,
    ) -> Result<FileAsset, RepositoryError> {
        let mut record = self
            .get_file_record(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;

        let target_folder = match record.file.folder_id {
            Some(fid) if self.file_folder_exists(workspace_id, fid).await? => Some(fid),
            _ => None,
        };
        record.file.restore(target_folder, now)?;

        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let folder_str = record.file.folder_id.map(|f| f.to_string());
        let updated = record.file.updated_at.to_rfc3339();
        let rev = rev_to_d1(record.file.revision)?;

        self.db
            .prepare(
                "UPDATE files
                 SET folder_id = ?1, archived_at = NULL, deleted_at = NULL, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(folder_str.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&fid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(record.file)
    }

    async fn permanently_delete_file(
        &self,
        workspace_id: WorkspaceId,
        id: FileId,
    ) -> Result<String, RepositoryError> {
        let record = self
            .get_file_record(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;
        if !record.file.is_trashed() {
            return Err(RepositoryError::Domain(DomainError::FileNotTrashed));
        }

        let ws = workspace_id.to_string();
        let fid = id.to_string();
        self.db
            .prepare("DELETE FROM files WHERE workspace_id = ?1 AND id = ?2")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(record.r2_key)
    }

    async fn empty_file_trash(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<String>, RepositoryError> {
        #[derive(serde::Deserialize)]
        struct R2KeyRow {
            r2_key: String,
        }

        let ws = workspace_id.to_string();
        let rows: Vec<R2KeyRow> = self
            .db
            .prepare("SELECT r2_key FROM files WHERE workspace_id = ?1 AND deleted_at IS NOT NULL")
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        if !rows.is_empty() {
            self.db
                .prepare("DELETE FROM files WHERE workspace_id = ?1 AND deleted_at IS NOT NULL")
                .bind_refs(&[D1Type::Text(&ws)])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
        }

        Ok(rows.into_iter().map(|r| r.r2_key).collect())
    }

    async fn toggle_file_note_link(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
        note_id: NoteId,
        now: Timestamp,
    ) -> Result<Vec<NoteId>, RepositoryError> {
        let record = self
            .get_file_record(workspace_id, file_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "file" })?;

        let fid = file_id.to_string();
        let nid = note_id.to_string();
        if record.file.linked_note_ids.contains(&note_id) {
            self.db
                .prepare("DELETE FROM file_note_links WHERE file_id = ?1 AND note_id = ?2")
                .bind_refs(&[D1Type::Text(&fid), D1Type::Text(&nid)])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
        } else {
            self.ensure_note_in_workspace(workspace_id, note_id).await?;
            let created = now.to_rfc3339();
            self.db
                .prepare(
                    "INSERT INTO file_note_links (file_id, note_id, created_at)
                     VALUES (?1, ?2, ?3)",
                )
                .bind_refs(&[
                    D1Type::Text(&fid),
                    D1Type::Text(&nid),
                    D1Type::Text(&created),
                ])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
        }

        let mut updated = record.file;
        self.load_file_relations(&mut updated).await?;
        Ok(updated.linked_note_ids)
    }

    async fn add_file_attached_note(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
        note_id: FileNoteId,
        draft: FileAttachedNoteDraft,
        now: Timestamp,
    ) -> Result<FileAttachedNote, RepositoryError> {
        if self.get_file_record(workspace_id, file_id).await?.is_none() {
            return Err(RepositoryError::NotFound { entity: "file" });
        }
        let note = FileAttachedNote::create(note_id, file_id, workspace_id, draft, now)?;

        let id_str = note.id.to_string();
        let fid_str = note.file_id.to_string();
        let ws_str = note.workspace_id.to_string();
        let created = note.created_at.to_rfc3339();

        self.db
            .prepare(
                "INSERT INTO file_notes (id, file_id, workspace_id, title, format, body, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .bind_refs(&[
                D1Type::Text(&id_str),
                D1Type::Text(&fid_str),
                D1Type::Text(&ws_str),
                D1Type::Text(note.title.as_str()),
                D1Type::Text(note.format.as_str()),
                D1Type::Text(note.body.as_str()),
                D1Type::Text(&created),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(note)
    }

    async fn delete_file_attached_note(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
        note_id: FileNoteId,
    ) -> Result<(), RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = file_id.to_string();
        let nid = note_id.to_string();
        let res = self
            .db
            .prepare("DELETE FROM file_notes WHERE workspace_id = ?1 AND file_id = ?2 AND id = ?3")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid), D1Type::Text(&nid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        let changes = res
            .meta()
            .map_err(d1_err)?
            .and_then(|m| m.changes)
            .unwrap_or(0);
        if changes == 0 {
            Err(RepositoryError::NotFound {
                entity: "file_note",
            })
        } else {
            Ok(())
        }
    }

    async fn list_folder_shares(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
    ) -> Result<Vec<FolderShare>, RepositoryError> {
        self.ensure_file_folder_exists(workspace_id, folder_id)
            .await?;
        let ws = workspace_id.to_string();
        let fid = folder_id.to_string();
        let rows: Vec<FolderShareRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, token, password_hash, password_salt,
                        expires_at, revoked_at, created_at, updated_at
                 FROM folder_shares
                 WHERE workspace_id = ?1 AND folder_id = ?2 AND revoked_at IS NULL
                 ORDER BY created_at DESC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter()
            .map(|r| FolderShareRecord::try_from(r).map(|rec| rec.share))
            .collect()
    }

    async fn create_folder_share(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FileFolderId,
        id: FolderShareId,
        token: String,
        password_hash: Option<String>,
        password_salt: Option<String>,
        expires_at: Option<Timestamp>,
        now: Timestamp,
    ) -> Result<FolderShare, RepositoryError> {
        self.ensure_file_folder_exists(workspace_id, folder_id)
            .await?;
        let has_password = password_hash.is_some() && password_salt.is_some();

        let id_str = id.to_string();
        let ws_str = workspace_id.to_string();
        let fid_str = folder_id.to_string();
        let exp_str = expires_at.map(|t| t.to_rfc3339());
        let now_str = now.to_rfc3339();

        self.db
            .prepare(
                "INSERT INTO folder_shares
                 (id, workspace_id, folder_id, token, password_hash, password_salt,
                  expires_at, revoked_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9)",
            )
            .bind_refs(&[
                D1Type::Text(&id_str),
                D1Type::Text(&ws_str),
                D1Type::Text(&fid_str),
                D1Type::Text(&token),
                opt_text(password_hash.as_deref()),
                opt_text(password_salt.as_deref()),
                opt_text(exp_str.as_deref()),
                D1Type::Text(&now_str),
                D1Type::Text(&now_str),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(FolderShare {
            id,
            workspace_id,
            folder_id,
            token,
            has_password,
            expires_at,
            revoked_at: None,
            created_at: now,
            updated_at: now,
        })
    }

    async fn update_folder_share(
        &self,
        workspace_id: WorkspaceId,
        share_id: FolderShareId,
        password_update: Option<Option<(String, String)>>,
        expires_at_update: Option<Option<Timestamp>>,
        now: Timestamp,
    ) -> Result<FolderShare, RepositoryError> {
        let ws = workspace_id.to_string();
        let sid = share_id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, token, password_hash, password_salt,
                        expires_at, revoked_at, created_at, updated_at
                 FROM folder_shares
                 WHERE workspace_id = ?1 AND id = ?2 AND revoked_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&sid)])
            .map_err(d1_err)?
            .first::<FolderShareRow>(None)
            .await
            .map_err(d1_err)?
            .ok_or(RepositoryError::NotFound { entity: "share" })?;

        let mut rec = FolderShareRecord::try_from(row)?;
        if let Some(pwd_opt) = password_update {
            match pwd_opt {
                Some((hash, salt)) => {
                    rec.password_hash = Some(hash);
                    rec.password_salt = Some(salt);
                    rec.share.has_password = true;
                }
                None => {
                    rec.password_hash = None;
                    rec.password_salt = None;
                    rec.share.has_password = false;
                }
            }
            // Invalidate existing grants when password settings change.
            self.db
                .prepare("DELETE FROM folder_share_grants WHERE share_id = ?1")
                .bind_refs(&[D1Type::Text(&sid)])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
        }
        if let Some(exp_opt) = expires_at_update {
            rec.share.expires_at = exp_opt;
        }
        rec.share.updated_at = rec.share.updated_at.max(now);

        let exp_str = rec.share.expires_at.map(|t| t.to_rfc3339());
        let updated_str = rec.share.updated_at.to_rfc3339();
        self.db
            .prepare(
                "UPDATE folder_shares
                 SET password_hash = ?1, password_salt = ?2, expires_at = ?3, updated_at = ?4
                 WHERE workspace_id = ?5 AND id = ?6",
            )
            .bind_refs(&[
                opt_text(rec.password_hash.as_deref()),
                opt_text(rec.password_salt.as_deref()),
                opt_text(exp_str.as_deref()),
                D1Type::Text(&updated_str),
                D1Type::Text(&ws),
                D1Type::Text(&sid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(rec.share)
    }

    async fn revoke_folder_share(
        &self,
        workspace_id: WorkspaceId,
        share_id: FolderShareId,
        now: Timestamp,
    ) -> Result<(), RepositoryError> {
        let ws = workspace_id.to_string();
        let sid = share_id.to_string();
        let now_str = now.to_rfc3339();
        let res = self
            .db
            .prepare(
                "UPDATE folder_shares
                 SET revoked_at = ?1, updated_at = ?1
                 WHERE workspace_id = ?2 AND id = ?3 AND revoked_at IS NULL",
            )
            .bind_refs(&[
                D1Type::Text(&now_str),
                D1Type::Text(&ws),
                D1Type::Text(&sid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        let changes = res
            .meta()
            .map_err(d1_err)?
            .and_then(|m| m.changes)
            .unwrap_or(0);
        if changes == 0 {
            return Err(RepositoryError::NotFound { entity: "share" });
        }

        self.db
            .prepare("DELETE FROM folder_share_grants WHERE share_id = ?1")
            .bind_refs(&[D1Type::Text(&sid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(())
    }

    async fn find_share_by_token(
        &self,
        token: &str,
    ) -> Result<Option<FolderShareRecord>, RepositoryError> {
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, token, password_hash, password_salt,
                        expires_at, revoked_at, created_at, updated_at
                 FROM folder_shares
                 WHERE token = ?1",
            )
            .bind_refs(&[D1Type::Text(token)])
            .map_err(d1_err)?
            .first::<FolderShareRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(FolderShareRecord::try_from).transpose()
    }

    async fn create_share_grant(
        &self,
        id: ShareGrantId,
        share_id: FolderShareId,
        token_hash: &str,
        now: Timestamp,
        expires_at: Timestamp,
    ) -> Result<(), RepositoryError> {
        let gid = id.to_string();
        let sid = share_id.to_string();
        let created = now.to_rfc3339();
        let exp = expires_at.to_rfc3339();
        self.db
            .prepare(
                "INSERT INTO folder_share_grants (id, share_id, token_hash, created_at, expires_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .bind_refs(&[
                D1Type::Text(&gid),
                D1Type::Text(&sid),
                D1Type::Text(token_hash),
                D1Type::Text(&created),
                D1Type::Text(&exp),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        Ok(())
    }

    async fn has_valid_share_grant(
        &self,
        share_id: FolderShareId,
        token_hash: &str,
        now: Timestamp,
    ) -> Result<bool, RepositoryError> {
        let sid = share_id.to_string();
        let expires_raw: Option<String> = self
            .db
            .prepare(
                "SELECT expires_at
                 FROM folder_share_grants
                 WHERE share_id = ?1 AND token_hash = ?2",
            )
            .bind_refs(&[D1Type::Text(&sid), D1Type::Text(token_hash)])
            .map_err(d1_err)?
            .first::<String>(Some("expires_at"))
            .await
            .map_err(d1_err)?;
        let Some(exp_str) = expires_raw else {
            return Ok(false);
        };
        let exp: Timestamp = exp_str
            .parse()
            .map_err(|e| RepositoryError::CorruptData(format!("invalid grant expires_at: {e}")))?;
        Ok(now < exp)
    }

    async fn get_shared_folder_tree(
        &self,
        workspace_id: WorkspaceId,
        root_folder_id: FileFolderId,
    ) -> Result<(FileFolder, Vec<FileFolder>, Vec<PublicSharedFile>), RepositoryError> {
        let Some((root, subtree, folder_ids)) = self
            .collect_subtree_folder_ids(workspace_id, root_folder_id)
            .await?
        else {
            return Err(RepositoryError::NotFound {
                entity: "file_folder",
            });
        };

        let all_files = self.list_file_records(workspace_id).await?;
        let public_files = all_files
            .into_iter()
            .filter(|rec| {
                !rec.file.is_archived()
                    && !rec.file.is_trashed()
                    && rec
                        .file
                        .folder_id
                        .is_some_and(|fid| folder_ids.contains(&fid))
            })
            .map(|rec| PublicSharedFile::from(&rec.file))
            .collect();

        Ok((root, subtree, public_files))
    }

    async fn get_shared_file_record(
        &self,
        workspace_id: WorkspaceId,
        root_folder_id: FileFolderId,
        file_id: FileId,
    ) -> Result<Option<FileRecord>, RepositoryError> {
        let Some((_, _, folder_ids)) = self
            .collect_subtree_folder_ids(workspace_id, root_folder_id)
            .await?
        else {
            return Ok(None);
        };
        let Some(record) = self.get_file_record(workspace_id, file_id).await? else {
            return Ok(None);
        };
        if !record.file.is_archived()
            && !record.file.is_trashed()
            && record
                .file
                .folder_id
                .is_some_and(|fid| folder_ids.contains(&fid))
        {
            Ok(Some(record))
        } else {
            Ok(None)
        }
    }
}
