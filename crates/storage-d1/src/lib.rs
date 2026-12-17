//! Cloudflare D1 persistence adapter implementing `workspace-core` repository ports.
//!
//! Used exclusively by the centralized Cloudflare Worker (`crates/worker`);
//! clients never talk to D1 directly. See ADR 0007.

#![forbid(unsafe_code)]

mod files;
mod projects;
mod rows;

use std::collections::HashMap;
use std::fmt;

use serde::Deserialize;
use worker::D1Database;
use worker::d1::D1Type;
use workspace_core::{
    Account, AccountId, AccountRecord, ApiKeyId, ApiKeyInfo, AuthRepository, DeleteFolderOutcome,
    DomainError, Email, EntityName, Folder, FolderDraft, FolderId, MAX_UPLOAD_BYTES,
    MAX_WORKSPACE_FILE_BYTES, NOTE_SEARCH_EXCERPT_CHARS, NOTE_SEARCH_EXCERPT_LEAD_CHARS, Note,
    NoteDraft, NoteId, NoteList, NoteListQuery, NoteSearchQuery, NoteSearchResults, NoteSummary,
    NoteUpdate, NotesRepository, NotesSnapshot, ProjectId, RateLimitRepository, RepositoryError,
    Revision, SessionId, SessionInfo, Timestamp, Workspace, WorkspaceId, WorkspaceStorageStats,
};

use crate::rows::{
    AccountRow, ApiKeyAccountRow, ApiKeyRow, FolderRow, NoteRow, NoteSearchRow, NoteSummaryRow,
    SessionAccountRow, SessionRow, WorkspaceRow,
};

const RANK_STEP: i64 = 1000;

/// Cloudflare D1-backed implementation of [`AuthRepository`] and [`NotesRepository`].
pub struct D1Store<'a> {
    db: &'a D1Database,
}

impl fmt::Debug for D1Store<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("D1Store").finish_non_exhaustive()
    }
}

#[derive(Debug, Deserialize)]
struct NotesCountsRow {
    active_count: f64,
    trashed_count: f64,
}

#[derive(Debug, Deserialize)]
struct ScalarCountRow {
    count_val: f64,
}

#[derive(Debug, Deserialize)]
struct FilesCountsRow {
    active_count: f64,
    trashed_count: f64,
    total_bytes: f64,
}

impl<'a> D1Store<'a> {
    pub fn new(db: &'a D1Database) -> Self {
        Self { db }
    }

    pub async fn get_workspace(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Option<Workspace>, RepositoryError> {
        let ws = workspace_id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, name, created_at, updated_at, revision
                 FROM workspaces
                 WHERE id = ?1",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<WorkspaceRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(Workspace::try_from).transpose()
    }

    pub async fn workspace_storage_stats(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<WorkspaceStorageStats, RepositoryError> {
        let ws = workspace_id.to_string();
        let notes = self
            .db
            .prepare(
                "SELECT COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS active_count,
                        COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS trashed_count
                 FROM notes WHERE workspace_id = ?1",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<NotesCountsRow>(None)
            .await
            .map_err(d1_err)?
            .unwrap_or(NotesCountsRow {
                active_count: 0.0,
                trashed_count: 0.0,
            });

        let folders = self
            .db
            .prepare(
                "SELECT COUNT(*) AS count_val
                 FROM folders WHERE workspace_id = ?1 AND deleted_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<ScalarCountRow>(None)
            .await
            .map_err(d1_err)?
            .map_or(0, |r| r.count_val.max(0.0) as u64);

        let projects = self
            .db
            .prepare(
                "SELECT COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS active_count,
                        COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS trashed_count
                 FROM projects WHERE workspace_id = ?1",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<NotesCountsRow>(None)
            .await
            .map_err(d1_err)?
            .unwrap_or(NotesCountsRow {
                active_count: 0.0,
                trashed_count: 0.0,
            });

        let files = self
            .db
            .prepare(
                "SELECT COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS active_count,
                        COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS trashed_count,
                        COALESCE(SUM(size_bytes), 0) AS total_bytes
                 FROM files WHERE workspace_id = ?1",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<FilesCountsRow>(None)
            .await
            .map_err(d1_err)?
            .unwrap_or(FilesCountsRow {
                active_count: 0.0,
                trashed_count: 0.0,
                total_bytes: 0.0,
            });

        Ok(WorkspaceStorageStats {
            notes_count: notes.active_count.max(0.0) as u64,
            trashed_notes_count: notes.trashed_count.max(0.0) as u64,
            folders_count: folders,
            projects_count: projects.active_count.max(0.0) as u64,
            trashed_projects_count: projects.trashed_count.max(0.0) as u64,
            files_count: files.active_count.max(0.0) as u64,
            trashed_files_count: files.trashed_count.max(0.0) as u64,
            files_bytes: files.total_bytes.max(0.0) as u64,
            max_upload_bytes: MAX_UPLOAD_BYTES,
            max_files_bytes: MAX_WORKSPACE_FILE_BYTES,
        })
    }

    async fn folder_exists(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FolderId,
    ) -> Result<bool, RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = folder_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare("SELECT 1 AS ok FROM folders WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        Ok(found.is_some())
    }

    async fn ensure_folder_exists(
        &self,
        workspace_id: WorkspaceId,
        folder_id: FolderId,
        field: &'static str,
    ) -> Result<(), RepositoryError> {
        if self.folder_exists(workspace_id, folder_id).await? {
            Ok(())
        } else {
            Err(RepositoryError::InvalidReference { field })
        }
    }

    async fn ensure_project_exists(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> Result<(), RepositoryError> {
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM projects WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if found.is_some() {
            Ok(())
        } else {
            Err(RepositoryError::InvalidReference {
                field: "project_id",
            })
        }
    }

    async fn next_sibling_folder_rank(
        &self,
        workspace_id: WorkspaceId,
        parent_id: Option<FolderId>,
    ) -> Result<i64, RepositoryError> {
        let ws = workspace_id.to_string();
        let max_rank: Option<f64> = match parent_id {
            Some(pid) => {
                let pid_str = pid.to_string();
                self.db
                    .prepare(
                        "SELECT MAX(rank) AS max_rank FROM folders
                         WHERE workspace_id = ?1 AND parent_id = ?2 AND deleted_at IS NULL",
                    )
                    .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid_str)])
                    .map_err(d1_err)?
                    .first::<Option<f64>>(Some("max_rank"))
                    .await
                    .map_err(d1_err)?
                    .flatten()
            }
            None => self
                .db
                .prepare(
                    "SELECT MAX(rank) AS max_rank FROM folders
                     WHERE workspace_id = ?1 AND parent_id IS NULL AND deleted_at IS NULL",
                )
                .bind_refs(&[D1Type::Text(&ws)])
                .map_err(d1_err)?
                .first::<Option<f64>>(Some("max_rank"))
                .await
                .map_err(d1_err)?
                .flatten(),
        };
        Ok((max_rank.unwrap_or(0.0) as i64).saturating_add(RANK_STEP))
    }

    async fn get_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
    ) -> Result<Option<Folder>, RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, parent_id, project_id, name, rank,
                        deleted_at, created_at, updated_at, revision
                 FROM folders
                 WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<FolderRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(Folder::try_from).transpose()
    }

    async fn list_active_folders(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<Folder>, RepositoryError> {
        let ws = workspace_id.to_string();
        let rows: Vec<FolderRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, parent_id, project_id, name, rank,
                        deleted_at, created_at, updated_at, revision
                 FROM folders
                 WHERE workspace_id = ?1 AND deleted_at IS NULL
                 ORDER BY rank ASC, name ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(Folder::try_from).collect()
    }

    async fn list_notes_by_sql(
        &self,
        workspace_id: WorkspaceId,
        sql: &str,
    ) -> Result<Vec<Note>, RepositoryError> {
        let ws = workspace_id.to_string();
        let rows: Vec<NoteRow> = self
            .db
            .prepare(sql)
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(Note::try_from).collect()
    }
}

impl AuthRepository for D1Store<'_> {
    async fn count_accounts(&self) -> Result<u64, RepositoryError> {
        let count: Option<f64> = self
            .db
            .prepare("SELECT COUNT(*) AS cnt FROM accounts")
            .first::<f64>(Some("cnt"))
            .await
            .map_err(d1_err)?;
        Ok(count.unwrap_or(0.0).max(0.0) as u64)
    }

    async fn list_accounts(&self) -> Result<Vec<Account>, RepositoryError> {
        let rows: Vec<AccountRow> = self
            .db
            .prepare(
                "SELECT id, email, password_hash, password_salt, display_name, role,
                        created_at, updated_at
                 FROM accounts
                 ORDER BY created_at ASC, id ASC",
            )
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter()
            .map(|r| AccountRecord::try_from(r).map(|rec| rec.account))
            .collect()
    }

    async fn create_account_with_workspace(
        &self,
        record: AccountRecord,
        default_workspace: Workspace,
    ) -> Result<(Account, Workspace), RepositoryError> {
        let acc_id = record.account.id.to_string();
        let acc_email = record.account.email.as_str().to_owned();
        let acc_name = record.account.display_name.as_str().to_owned();
        let acc_role = record.account.role.as_str();
        let acc_created = record.account.created_at.to_rfc3339();
        let acc_updated = record.account.updated_at.to_rfc3339();

        let ws_id = default_workspace.id.to_string();
        let ws_name = default_workspace.name.as_str().to_owned();
        let ws_created = default_workspace.created_at.to_rfc3339();
        let ws_updated = default_workspace.updated_at.to_rfc3339();
        let ws_rev = rev_to_d1(default_workspace.revision)?;

        let insert_account = self
            .db
            .prepare(
                "INSERT INTO accounts (
                    id, email, password_hash, password_salt, display_name, role, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .bind_refs(&[
                D1Type::Text(&acc_id),
                D1Type::Text(&acc_email),
                D1Type::Text(&record.password_hash),
                D1Type::Text(&record.password_salt),
                D1Type::Text(&acc_name),
                D1Type::Text(acc_role),
                D1Type::Text(&acc_created),
                D1Type::Text(&acc_updated),
            ])
            .map_err(d1_err)?;

        let insert_workspace = self
            .db
            .prepare(
                "INSERT INTO workspaces (
                    id, owner_account_id, name, created_at, updated_at, revision
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )
            .bind_refs(&[
                D1Type::Text(&ws_id),
                D1Type::Text(&acc_id),
                D1Type::Text(&ws_name),
                D1Type::Text(&ws_created),
                D1Type::Text(&ws_updated),
                D1Type::Real(ws_rev),
            ])
            .map_err(d1_err)?;

        self.db
            .batch(vec![insert_account, insert_workspace])
            .await
            .map_err(|err| {
                let msg = err.to_string();
                if msg.contains("UNIQUE constraint failed: accounts.email") {
                    RepositoryError::Conflict { field: "email" }
                } else {
                    d1_err(err)
                }
            })?;

        Ok((record.account, default_workspace))
    }

    async fn find_account_by_email(
        &self,
        email: &Email,
    ) -> Result<Option<AccountRecord>, RepositoryError> {
        let row = self
            .db
            .prepare(
                "SELECT id, email, password_hash, password_salt, display_name, role,
                        created_at, updated_at
                 FROM accounts WHERE email = ?1",
            )
            .bind_refs(&[D1Type::Text(email.as_str())])
            .map_err(d1_err)?
            .first::<AccountRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(AccountRecord::try_from).transpose()
    }

    async fn find_account_by_id(
        &self,
        account_id: AccountId,
    ) -> Result<Option<Account>, RepositoryError> {
        let id = account_id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, email, password_hash, password_salt, display_name, role,
                        created_at, updated_at
                 FROM accounts WHERE id = ?1",
            )
            .bind_refs(&[D1Type::Text(&id)])
            .map_err(d1_err)?
            .first::<AccountRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(|r| AccountRecord::try_from(r).map(|rec| rec.account))
            .transpose()
    }

    async fn create_session(
        &self,
        session: SessionInfo,
        token_hash: &str,
    ) -> Result<SessionInfo, RepositoryError> {
        let sid = session.id.to_string();
        let aid = session.account_id.to_string();
        let device = session.device_name.as_str().to_owned();
        let created = session.created_at.to_rfc3339();
        let expires = session.expires_at.to_rfc3339();

        self.db
            .prepare(
                "INSERT INTO sessions (
                    id, account_id, token_hash, device_name, created_at, expires_at, revoked_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
            )
            .bind_refs(&[
                D1Type::Text(&sid),
                D1Type::Text(&aid),
                D1Type::Text(token_hash),
                D1Type::Text(&device),
                D1Type::Text(&created),
                D1Type::Text(&expires),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(session)
    }

    async fn find_session_by_token_hash(
        &self,
        token_hash: &str,
    ) -> Result<Option<(SessionInfo, Account)>, RepositoryError> {
        let row = self
            .db
            .prepare(
                "SELECT s.id AS session_id, s.account_id, s.device_name,
                        s.created_at AS session_created_at, s.expires_at, s.revoked_at,
                        a.email, a.display_name, a.role,
                        a.created_at AS account_created_at, a.updated_at AS account_updated_at
                 FROM sessions s
                 JOIN accounts a ON a.id = s.account_id
                 WHERE s.token_hash = ?1",
            )
            .bind_refs(&[D1Type::Text(token_hash)])
            .map_err(d1_err)?
            .first::<SessionAccountRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(<(SessionInfo, Account)>::try_from).transpose()
    }

    async fn list_active_sessions(
        &self,
        account_id: AccountId,
        now: Timestamp,
    ) -> Result<Vec<SessionInfo>, RepositoryError> {
        let aid = account_id.to_string();
        let rows: Vec<SessionRow> = self
            .db
            .prepare(
                "SELECT id, account_id, device_name, created_at, expires_at, revoked_at
                 FROM sessions
                 WHERE account_id = ?1 AND revoked_at IS NULL
                 ORDER BY created_at DESC, id DESC
                 LIMIT 200",
            )
            .bind_refs(&[D1Type::Text(&aid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        // Expiry is compared as instants, not as strings.
        let mut sessions = Vec::with_capacity(rows.len());
        for row in rows {
            let session = SessionInfo::try_from(row)?;
            if session.is_active(now) {
                sessions.push(session);
            }
        }
        Ok(sessions)
    }

    async fn revoke_account_session(
        &self,
        account_id: AccountId,
        session_id: SessionId,
        revoked_at: Timestamp,
    ) -> Result<bool, RepositoryError> {
        let aid = account_id.to_string();
        let sid = session_id.to_string();
        let ts = revoked_at.to_rfc3339();
        let result = self
            .db
            .prepare(
                "UPDATE sessions SET revoked_at = ?1
                 WHERE id = ?2 AND account_id = ?3 AND revoked_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ts), D1Type::Text(&sid), D1Type::Text(&aid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        Ok(result
            .meta()
            .map_err(d1_err)?
            .and_then(|meta| meta.changes)
            .unwrap_or(0)
            > 0)
    }

    async fn change_password(
        &self,
        account_id: AccountId,
        password_hash: &str,
        password_salt: &str,
        keep_session: SessionId,
        now: Timestamp,
    ) -> Result<u64, RepositoryError> {
        let aid = account_id.to_string();
        let sid = keep_session.to_string();
        let ts = now.to_rfc3339();
        let update_password = self
            .db
            .prepare(
                "UPDATE accounts SET password_hash = ?1, password_salt = ?2, updated_at = ?3
                 WHERE id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(password_hash),
                D1Type::Text(password_salt),
                D1Type::Text(&ts),
                D1Type::Text(&aid),
            ])
            .map_err(d1_err)?;
        let revoke_others = self
            .db
            .prepare(
                "UPDATE sessions SET revoked_at = ?1
                 WHERE account_id = ?2 AND id <> ?3 AND revoked_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ts), D1Type::Text(&aid), D1Type::Text(&sid)])
            .map_err(d1_err)?;
        let results = self
            .db
            .batch(vec![update_password, revoke_others])
            .await
            .map_err(d1_err)?;
        let changed = |index: usize| {
            results
                .get(index)
                .and_then(|result| result.meta().ok().flatten())
                .and_then(|meta| meta.changes)
                .unwrap_or(0)
        };
        if changed(0) == 0 {
            return Err(RepositoryError::NotFound { entity: "account" });
        }
        Ok(changed(1) as u64)
    }

    async fn revoke_session(
        &self,
        session_id: SessionId,
        revoked_at: Timestamp,
    ) -> Result<(), RepositoryError> {
        let sid = session_id.to_string();
        let ts = revoked_at.to_rfc3339();
        self.db
            .prepare("UPDATE sessions SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL")
            .bind_refs(&[D1Type::Text(&ts), D1Type::Text(&sid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        Ok(())
    }

    async fn list_workspaces_for_account(
        &self,
        account_id: AccountId,
    ) -> Result<Vec<Workspace>, RepositoryError> {
        let aid = account_id.to_string();
        let rows: Vec<WorkspaceRow> = self
            .db
            .prepare(
                "SELECT id, name, created_at, updated_at, revision
                 FROM workspaces
                 WHERE owner_account_id = ?1
                 ORDER BY created_at ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&aid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(Workspace::try_from).collect()
    }

    async fn create_workspace_for_account(
        &self,
        account_id: AccountId,
        id: WorkspaceId,
        name: EntityName,
        now: Timestamp,
    ) -> Result<Workspace, RepositoryError> {
        let ws = Workspace::create(id, name, now);
        let ws_id = ws.id.to_string();
        let aid = account_id.to_string();
        let ws_name = ws.name.as_str().to_owned();
        let created = ws.created_at.to_rfc3339();
        let updated = ws.updated_at.to_rfc3339();
        let rev = rev_to_d1(ws.revision)?;

        self.db
            .prepare(
                "INSERT INTO workspaces (id, owner_account_id, name, created_at, updated_at, revision)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )
            .bind_refs(&[
                D1Type::Text(&ws_id),
                D1Type::Text(&aid),
                D1Type::Text(&ws_name),
                D1Type::Text(&created),
                D1Type::Text(&updated),
                D1Type::Real(rev),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(ws)
    }

    async fn account_owns_workspace(
        &self,
        account_id: AccountId,
        workspace_id: WorkspaceId,
    ) -> Result<bool, RepositoryError> {
        let aid = account_id.to_string();
        let ws = workspace_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare("SELECT 1 AS ok FROM workspaces WHERE id = ?1 AND owner_account_id = ?2")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&aid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        Ok(found.is_some())
    }

    async fn create_api_key(
        &self,
        key: ApiKeyInfo,
        token_hash: &str,
    ) -> Result<ApiKeyInfo, RepositoryError> {
        let kid = key.id.to_string();
        let aid = key.account_id.to_string();
        let ws = key.workspace_id.to_string();
        let name = key.name.as_str().to_owned();
        let scope = key.scope.as_str();
        let expires = key.expires_at.map(|ts| ts.to_rfc3339());
        let created = key.created_at.to_rfc3339();

        self.db
            .prepare(
                "INSERT INTO api_keys (
                    id, account_id, workspace_id, name, key_prefix, token_hash,
                    scope, last_used_at, expires_at, revoked_at, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, NULL, ?9)",
            )
            .bind_refs(&[
                D1Type::Text(&kid),
                D1Type::Text(&aid),
                D1Type::Text(&ws),
                D1Type::Text(&name),
                D1Type::Text(&key.key_prefix),
                D1Type::Text(token_hash),
                D1Type::Text(scope),
                opt_text(expires.as_deref()),
                D1Type::Text(&created),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(key)
    }

    async fn list_api_keys_for_workspace(
        &self,
        account_id: AccountId,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<ApiKeyInfo>, RepositoryError> {
        let aid = account_id.to_string();
        let ws = workspace_id.to_string();
        let rows: Vec<ApiKeyRow> = self
            .db
            .prepare(
                "SELECT id, account_id, workspace_id, name, key_prefix, scope,
                        last_used_at, expires_at, revoked_at, created_at
                 FROM api_keys
                 WHERE account_id = ?1 AND workspace_id = ?2 AND revoked_at IS NULL
                 ORDER BY created_at DESC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&aid), D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(ApiKeyInfo::try_from).collect()
    }

    async fn find_api_key_by_token_hash(
        &self,
        token_hash: &str,
    ) -> Result<Option<(ApiKeyInfo, Account)>, RepositoryError> {
        let row = self
            .db
            .prepare(
                "SELECT k.id, k.account_id, k.workspace_id, k.name, k.key_prefix, k.scope,
                        k.last_used_at, k.expires_at, k.revoked_at,
                        k.created_at AS key_created_at,
                        a.email, a.display_name, a.role,
                        a.created_at AS account_created_at, a.updated_at AS account_updated_at
                 FROM api_keys k
                 JOIN accounts a ON a.id = k.account_id
                 WHERE k.token_hash = ?1",
            )
            .bind_refs(&[D1Type::Text(token_hash)])
            .map_err(d1_err)?
            .first::<ApiKeyAccountRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(<(ApiKeyInfo, Account)>::try_from).transpose()
    }

    async fn touch_api_key_last_used(
        &self,
        key_id: ApiKeyId,
        now: Timestamp,
    ) -> Result<(), RepositoryError> {
        let kid = key_id.to_string();
        let ts = now.to_rfc3339();
        self.db
            .prepare("UPDATE api_keys SET last_used_at = ?1 WHERE id = ?2")
            .bind_refs(&[D1Type::Text(&ts), D1Type::Text(&kid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        Ok(())
    }

    async fn revoke_api_key(
        &self,
        account_id: AccountId,
        workspace_id: WorkspaceId,
        key_id: ApiKeyId,
        revoked_at: Timestamp,
    ) -> Result<ApiKeyInfo, RepositoryError> {
        let aid = account_id.to_string();
        let ws = workspace_id.to_string();
        let kid = key_id.to_string();
        let existing = self
            .db
            .prepare(
                "SELECT id, account_id, workspace_id, name, key_prefix, scope,
                        last_used_at, expires_at, revoked_at, created_at
                 FROM api_keys
                 WHERE id = ?1 AND account_id = ?2 AND workspace_id = ?3 AND revoked_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&kid), D1Type::Text(&aid), D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<ApiKeyRow>(None)
            .await
            .map_err(d1_err)?
            .map(ApiKeyInfo::try_from)
            .transpose()?
            .ok_or(RepositoryError::NotFound { entity: "api_key" })?;

        let ts = revoked_at.to_rfc3339();
        self.db
            .prepare(
                "UPDATE api_keys SET revoked_at = ?1
                 WHERE id = ?2 AND account_id = ?3 AND workspace_id = ?4 AND revoked_at IS NULL",
            )
            .bind_refs(&[
                D1Type::Text(&ts),
                D1Type::Text(&kid),
                D1Type::Text(&aid),
                D1Type::Text(&ws),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(ApiKeyInfo {
            revoked_at: Some(revoked_at),
            ..existing
        })
    }
}

#[derive(Debug, Deserialize)]
struct HitsRow {
    hits: f64,
}

fn hits_to_u32(row: Option<HitsRow>) -> u32 {
    row.map_or(0, |r| r.hits.clamp(0.0, f64::from(u32::MAX)) as u32)
}

impl RateLimitRepository for D1Store<'_> {
    async fn record_hit(&self, bucket: &str, window_start: i64) -> Result<u32, RepositoryError> {
        // D1 integers bind as i32 (2038 overflow); an f64 is exact for unix seconds.
        let window = window_start as f64;
        let row = self
            .db
            .prepare(
                "INSERT INTO rate_limit_counters (bucket, window_start, hits)
                 VALUES (?1, ?2, 1)
                 ON CONFLICT (bucket, window_start) DO UPDATE SET hits = hits + 1
                 RETURNING hits",
            )
            .bind_refs(&[D1Type::Text(bucket), D1Type::Real(window)])
            .map_err(d1_err)?
            .first::<HitsRow>(None)
            .await
            .map_err(d1_err)?;
        Ok(hits_to_u32(row))
    }

    async fn current_hits(&self, bucket: &str, window_start: i64) -> Result<u32, RepositoryError> {
        // D1 integers bind as i32 (2038 overflow); an f64 is exact for unix seconds.
        let window = window_start as f64;
        let row = self
            .db
            .prepare("SELECT hits FROM rate_limit_counters WHERE bucket = ?1 AND window_start = ?2")
            .bind_refs(&[D1Type::Text(bucket), D1Type::Real(window)])
            .map_err(d1_err)?
            .first::<HitsRow>(None)
            .await
            .map_err(d1_err)?;
        Ok(hits_to_u32(row))
    }

    async fn prune_windows(&self, older_than: i64) -> Result<(), RepositoryError> {
        let cutoff = older_than as f64;
        self.db
            .prepare("DELETE FROM rate_limit_counters WHERE window_start < ?1")
            .bind_refs(&[D1Type::Real(cutoff)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        Ok(())
    }
}

impl NotesRepository for D1Store<'_> {
    async fn list_notes(
        &self,
        workspace_id: WorkspaceId,
        query: &NoteListQuery,
    ) -> Result<NoteList, RepositoryError> {
        let ws = workspace_id.to_string();
        let folder = query.folder_id.map(|id| id.to_string());
        let project = query.project_id.map(|id| id.to_string());
        let fetch_limit = i32::try_from(query.limit() + 1)
            .map_err(|_| RepositoryError::CorruptData("list limit overflow".to_owned()))?;
        let rows: Vec<NoteSummaryRow> = self
            .db
            .prepare(
                "SELECT id, title, folder_id, project_id, favorite, archived_at, revision, updated_at
                 FROM notes
                 WHERE workspace_id = ?1
                   AND deleted_at IS NULL
                   AND (?2 = 1 OR archived_at IS NULL)
                   AND (?3 IS NULL OR folder_id = ?3)
                   AND (?4 IS NULL OR project_id = ?4)
                   AND (?5 = 0 OR favorite = 1)
                 ORDER BY updated_at DESC, id ASC
                 LIMIT ?6",
            )
            .bind_refs(&[
                D1Type::Text(&ws),
                D1Type::Integer(i32::from(query.include_archived)),
                opt_text(folder.as_deref()),
                opt_text(project.as_deref()),
                D1Type::Integer(i32::from(query.favorites_only)),
                D1Type::Integer(fetch_limit),
            ])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        let has_more = rows.len() > query.limit();
        let notes = rows
            .into_iter()
            .take(query.limit())
            .map(NoteSummary::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        Ok(NoteList { notes, has_more })
    }

    async fn list_folders(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<Folder>, RepositoryError> {
        self.list_active_folders(workspace_id).await
    }

    async fn search_notes(
        &self,
        workspace_id: WorkspaceId,
        query: &NoteSearchQuery,
    ) -> Result<NoteSearchResults, RepositoryError> {
        let ws = workspace_id.to_string();
        let pattern = query.like_pattern();
        // One extra row tells the caller whether more notes matched. The body
        // excerpt is cut in SQL so full bodies (up to 2 MiB) never leave D1.
        let fetch_limit = i32::try_from(query.limit() + 1)
            .map_err(|_| RepositoryError::CorruptData("search limit overflow".to_owned()))?;
        let lead = i32::try_from(NOTE_SEARCH_EXCERPT_LEAD_CHARS).unwrap_or(80);
        let chars = i32::try_from(NOTE_SEARCH_EXCERPT_CHARS).unwrap_or(240);
        let rows: Vec<NoteSearchRow> = self
            .db
            .prepare(
                "SELECT id, folder_id, project_id, title, archived_at, updated_at,
                        CASE WHEN title LIKE ?2 ESCAPE '\\' THEN 1 ELSE 0 END AS title_match,
                        CASE WHEN body_md LIKE ?2 ESCAPE '\\'
                             THEN substr(body_md, max(1, instr(lower(body_md), lower(?3)) - ?6), ?7)
                             ELSE NULL END AS excerpt
                 FROM notes
                 WHERE workspace_id = ?1
                   AND deleted_at IS NULL
                   AND (?4 = 1 OR archived_at IS NULL)
                   AND (title LIKE ?2 ESCAPE '\\' OR body_md LIKE ?2 ESCAPE '\\')
                 ORDER BY title_match DESC, updated_at DESC, id ASC
                 LIMIT ?5",
            )
            .bind_refs(&[
                D1Type::Text(&ws),
                D1Type::Text(&pattern),
                D1Type::Text(query.text()),
                D1Type::Integer(i32::from(query.include_archived())),
                D1Type::Integer(fetch_limit),
                D1Type::Integer(lead),
                D1Type::Integer(chars),
            ])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let has_more = rows.len() > query.limit();
        let notes = rows
            .into_iter()
            .take(query.limit())
            .map(|row| row.into_hit(query.text()))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(NoteSearchResults { notes, has_more })
    }

    async fn notes_snapshot(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<NotesSnapshot, RepositoryError> {
        let folders = self.list_active_folders(workspace_id).await?;
        let notes = self
            .list_notes_by_sql(
                workspace_id,
                "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                        favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM notes
                 WHERE workspace_id = ?1 AND deleted_at IS NULL AND archived_at IS NULL
                 ORDER BY updated_at DESC, id ASC",
            )
            .await?;
        let archived_notes = self
            .list_notes_by_sql(
                workspace_id,
                "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                        favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM notes
                 WHERE workspace_id = ?1 AND deleted_at IS NULL AND archived_at IS NOT NULL
                 ORDER BY archived_at DESC, id ASC",
            )
            .await?;
        let trashed_notes = self
            .list_notes_by_sql(
                workspace_id,
                "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                        favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM notes
                 WHERE workspace_id = ?1 AND deleted_at IS NOT NULL
                 ORDER BY deleted_at DESC, id ASC",
            )
            .await?;
        Ok(NotesSnapshot {
            folders,
            notes,
            archived_notes,
            trashed_notes,
        })
    }

    async fn create_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        draft: FolderDraft,
        now: Timestamp,
    ) -> Result<Folder, RepositoryError> {
        if let Some(parent_id) = draft.parent_id {
            self.ensure_folder_exists(workspace_id, parent_id, "parent_id")
                .await?;
        }
        if let Some(project_id) = draft.project_id {
            self.ensure_project_exists(workspace_id, project_id).await?;
        }
        let next_rank = self
            .next_sibling_folder_rank(workspace_id, draft.parent_id)
            .await?;
        let folder = Folder::create(id, workspace_id, draft, next_rank, now)?;

        let fid = folder.id.to_string();
        let ws = folder.workspace_id.to_string();
        let parent_str = folder.parent_id.map(|p| p.to_string());
        let project_str = folder.project_id.map(|p| p.to_string());
        let created = folder.created_at.to_rfc3339();
        let updated = folder.updated_at.to_rfc3339();
        let rev = rev_to_d1(folder.revision)?;

        self.db
            .prepare(
                "INSERT INTO folders (
                    id, workspace_id, parent_id, project_id, name, rank,
                    deleted_at, created_at, updated_at, revision
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9)",
            )
            .bind_refs(&[
                D1Type::Text(&fid),
                D1Type::Text(&ws),
                opt_text(parent_str.as_deref()),
                opt_text(project_str.as_deref()),
                D1Type::Text(folder.name.as_str()),
                D1Type::Real(folder.rank as f64),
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

    async fn rename_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        name: &str,
        now: Timestamp,
    ) -> Result<Folder, RepositoryError> {
        let mut folder = self
            .get_folder(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "folder" })?;

        if folder.rename(name, now)? {
            let ws = workspace_id.to_string();
            let fid = id.to_string();
            let updated = folder.updated_at.to_rfc3339();
            let rev = rev_to_d1(folder.revision)?;
            self.db
                .prepare(
                    "UPDATE folders
                     SET name = ?1, updated_at = ?2, revision = ?3
                     WHERE workspace_id = ?4 AND id = ?5 AND deleted_at IS NULL",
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
        }
        Ok(folder)
    }

    async fn move_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        new_parent_id: Option<FolderId>,
        now: Timestamp,
    ) -> Result<Folder, RepositoryError> {
        let folders = self.list_active_folders(workspace_id).await?;
        let mut folder = folders
            .iter()
            .find(|f| f.id == id)
            .cloned()
            .ok_or(RepositoryError::NotFound { entity: "folder" })?;

        let parents: HashMap<FolderId, Option<FolderId>> =
            folders.iter().map(|f| (f.id, f.parent_id)).collect();
        if let Some(target_parent) = new_parent_id
            && !parents.contains_key(&target_parent)
        {
            return Err(RepositoryError::InvalidReference { field: "parent_id" });
        }

        if folder.move_to(
            new_parent_id,
            |fid| parents.get(&fid).copied().flatten(),
            now,
        )? {
            let next_rank = self
                .next_sibling_folder_rank(workspace_id, new_parent_id)
                .await?;
            folder.rank = next_rank;

            let ws = workspace_id.to_string();
            let fid = id.to_string();
            let parent_str = folder.parent_id.map(|p| p.to_string());
            let updated = folder.updated_at.to_rfc3339();
            let rev = rev_to_d1(folder.revision)?;

            self.db
                .prepare(
                    "UPDATE folders
                     SET parent_id = ?1, rank = ?2, updated_at = ?3, revision = ?4
                     WHERE workspace_id = ?5 AND id = ?6 AND deleted_at IS NULL",
                )
                .bind_refs(&[
                    opt_text(parent_str.as_deref()),
                    D1Type::Real(folder.rank as f64),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                    D1Type::Text(&ws),
                    D1Type::Text(&fid),
                ])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
        }
        Ok(folder)
    }

    async fn delete_folder(
        &self,
        workspace_id: WorkspaceId,
        id: FolderId,
        now: Timestamp,
    ) -> Result<DeleteFolderOutcome, RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = id.to_string();

        #[derive(Deserialize)]
        struct IdRow {
            id: String,
        }

        let branch_rows: Vec<IdRow> = self
            .db
            .prepare(
                "WITH RECURSIVE branch(id) AS (
                    SELECT id FROM folders
                    WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL
                    UNION ALL
                    SELECT f.id FROM folders f
                    JOIN branch b ON f.parent_id = b.id
                    WHERE f.workspace_id = ?1 AND f.deleted_at IS NULL
                 )
                 SELECT id FROM branch",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        if branch_rows.is_empty() {
            return Err(RepositoryError::NotFound { entity: "folder" });
        }

        let mut deleted_folder_ids = Vec::with_capacity(branch_rows.len());
        for row in branch_rows {
            let parsed = row.id.parse::<FolderId>().map_err(|e| {
                RepositoryError::CorruptData(format!("invalid folders.id in branch: {e}"))
            })?;
            deleted_folder_ids.push(parsed);
        }

        let active_branch_rows: Vec<NoteRow> = self
            .db
            .prepare(
                "WITH RECURSIVE branch(id) AS (
                    SELECT id FROM folders
                    WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL
                    UNION ALL
                    SELECT f.id FROM folders f
                    JOIN branch b ON f.parent_id = b.id
                    WHERE f.workspace_id = ?1 AND f.deleted_at IS NULL
                 )
                 SELECT id, workspace_id, folder_id, project_id, title, body_md,
                        favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM notes
                 WHERE workspace_id = ?1
                   AND deleted_at IS NULL
                   AND folder_id IN (SELECT id FROM branch)",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut statements =
            Vec::with_capacity(active_branch_rows.len() + deleted_folder_ids.len());
        let mut trashed_note_ids = Vec::with_capacity(active_branch_rows.len());

        for row in active_branch_rows {
            let mut note = Note::try_from(row)?;
            note.trash(now)?;
            let nid = note.id.to_string();
            let deleted_ts = note.deleted_at.map(|ts| ts.to_rfc3339());
            let updated_ts = note.updated_at.to_rfc3339();
            let rev = rev_to_d1(note.revision)?;
            statements.push(
                self.db
                    .prepare(
                        "UPDATE notes
                         SET folder_id = NULL, deleted_at = ?1, updated_at = ?2, revision = ?3
                         WHERE workspace_id = ?4 AND id = ?5",
                    )
                    .bind_refs(&[
                        opt_text(deleted_ts.as_deref()),
                        D1Type::Text(&updated_ts),
                        D1Type::Real(rev),
                        D1Type::Text(&ws),
                        D1Type::Text(&nid),
                    ])
                    .map_err(d1_err)?,
            );
            trashed_note_ids.push(note.id);
        }

        // Soft-delete each folder in the branch (preserves tombstones for v2 sync)
        // and detach any already-trashed notes that still pointed into it.
        let now_str = now.to_rfc3339();
        for branch_fid in &deleted_folder_ids {
            let b_str = branch_fid.to_string();
            statements.push(
                self.db
                    .prepare(
                        "UPDATE notes SET folder_id = NULL
                         WHERE workspace_id = ?1 AND folder_id = ?2 AND deleted_at IS NOT NULL",
                    )
                    .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&b_str)])
                    .map_err(d1_err)?,
            );
            statements.push(
                self.db
                    .prepare(
                        "UPDATE folders
                         SET deleted_at = ?1, updated_at = ?1, revision = revision + 1
                         WHERE workspace_id = ?2 AND id = ?3 AND deleted_at IS NULL",
                    )
                    .bind_refs(&[
                        D1Type::Text(&now_str),
                        D1Type::Text(&ws),
                        D1Type::Text(&b_str),
                    ])
                    .map_err(d1_err)?,
            );
        }

        self.db.batch(statements).await.map_err(d1_err)?;

        Ok(DeleteFolderOutcome {
            deleted_folder_ids,
            trashed_note_ids,
        })
    }

    async fn create_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        draft: NoteDraft,
        now: Timestamp,
    ) -> Result<Note, RepositoryError> {
        if let Some(folder_id) = draft.folder_id {
            self.ensure_folder_exists(workspace_id, folder_id, "folder_id")
                .await?;
        }
        if let Some(project_id) = draft.project_id {
            self.ensure_project_exists(workspace_id, project_id).await?;
        }

        let note = Note::create(id, workspace_id, draft, now)?;
        let nid = note.id.to_string();
        let ws = note.workspace_id.to_string();
        let folder_str = note.folder_id.map(|f| f.to_string());
        let project_str = note.project_id.map(|p| p.to_string());
        let created = note.created_at.to_rfc3339();
        let updated = note.updated_at.to_rfc3339();
        let rev = rev_to_d1(note.revision)?;

        self.db
            .prepare(
                "INSERT INTO notes (
                    id, workspace_id, folder_id, project_id, title, body_md,
                    favorite, archived_at, deleted_at, created_at, updated_at, revision
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, ?8, ?9, ?10)",
            )
            .bind_refs(&[
                D1Type::Text(&nid),
                D1Type::Text(&ws),
                opt_text(folder_str.as_deref()),
                opt_text(project_str.as_deref()),
                D1Type::Text(note.title.as_str()),
                D1Type::Text(note.body_md.as_str()),
                D1Type::Integer(i32::from(note.favorite)),
                D1Type::Text(&created),
                D1Type::Text(&updated),
                D1Type::Real(rev),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(note)
    }

    async fn get_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
    ) -> Result<Option<Note>, RepositoryError> {
        let ws = workspace_id.to_string();
        let nid = id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, folder_id, project_id, title, body_md,
                        favorite, archived_at, deleted_at, created_at, updated_at, revision
                 FROM notes
                 WHERE workspace_id = ?1 AND id = ?2",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&nid)])
            .map_err(d1_err)?
            .first::<NoteRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(Note::try_from).transpose()
    }

    async fn update_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        patch: NoteUpdate,
        now: Timestamp,
    ) -> Result<Note, RepositoryError> {
        let mut note = self
            .get_note(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "note" })?;

        if let Some(Some(folder_id)) = patch.folder_id {
            self.ensure_folder_exists(workspace_id, folder_id, "folder_id")
                .await?;
        }
        if let Some(Some(project_id)) = patch.project_id {
            self.ensure_project_exists(workspace_id, project_id).await?;
        }

        if let Some(expected) = patch.expected_revision
            && expected != note.revision
        {
            return Err(RepositoryError::StaleRevision {
                current: note.revision.get(),
            });
        }
        let previous_revision = note.revision;

        if note.apply_update(patch, now)? {
            let ws = workspace_id.to_string();
            let nid = id.to_string();
            let folder_str = note.folder_id.map(|f| f.to_string());
            let project_str = note.project_id.map(|p| p.to_string());
            let updated = note.updated_at.to_rfc3339();
            let rev = rev_to_d1(note.revision)?;

            // The revision in the WHERE clause makes the check-and-write atomic:
            // a concurrent writer that bumped the revision first causes 0 changes.
            let result = self
                .db
                .prepare(
                    "UPDATE notes
                     SET folder_id = ?1, project_id = ?2, title = ?3, body_md = ?4,
                         favorite = ?5, updated_at = ?6, revision = ?7
                     WHERE workspace_id = ?8 AND id = ?9 AND revision = ?10",
                )
                .bind_refs(&[
                    opt_text(folder_str.as_deref()),
                    opt_text(project_str.as_deref()),
                    D1Type::Text(note.title.as_str()),
                    D1Type::Text(note.body_md.as_str()),
                    D1Type::Integer(i32::from(note.favorite)),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                    D1Type::Text(&ws),
                    D1Type::Text(&nid),
                    D1Type::Real(rev_to_d1(previous_revision)?),
                ])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
            let changes = result
                .meta()
                .map_err(d1_err)?
                .and_then(|meta| meta.changes)
                .unwrap_or(0);
            if changes == 0 {
                let current = self
                    .get_note(workspace_id, id)
                    .await?
                    .map_or(previous_revision.get(), |latest| latest.revision.get());
                return Err(RepositoryError::StaleRevision { current });
            }
        }
        Ok(note)
    }

    async fn trash_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> Result<Note, RepositoryError> {
        let mut note = self
            .get_note(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "note" })?;

        note.trash(now)?;
        let ws = workspace_id.to_string();
        let nid = id.to_string();
        let deleted = note.deleted_at.map(|ts| ts.to_rfc3339());
        let updated = note.updated_at.to_rfc3339();
        let rev = rev_to_d1(note.revision)?;

        self.db
            .prepare(
                "UPDATE notes
                 SET deleted_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(deleted.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&nid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(note)
    }

    async fn archive_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> Result<Note, RepositoryError> {
        let mut note = self
            .get_note(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "note" })?;

        note.archive(now)?;
        let ws = workspace_id.to_string();
        let nid = id.to_string();
        let archived = note.archived_at.map(|ts| ts.to_rfc3339());
        let updated = note.updated_at.to_rfc3339();
        let rev = rev_to_d1(note.revision)?;

        self.db
            .prepare(
                "UPDATE notes
                 SET archived_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(archived.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&nid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(note)
    }

    async fn unarchive_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> Result<Note, RepositoryError> {
        let mut note = self
            .get_note(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "note" })?;

        note.unarchive(now)?;
        let ws = workspace_id.to_string();
        let nid = id.to_string();
        let updated = note.updated_at.to_rfc3339();
        let rev = rev_to_d1(note.revision)?;

        self.db
            .prepare(
                "UPDATE notes
                 SET archived_at = NULL, updated_at = ?1, revision = ?2
                 WHERE workspace_id = ?3 AND id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&nid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(note)
    }

    async fn restore_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
        now: Timestamp,
    ) -> Result<Note, RepositoryError> {
        let mut note = self
            .get_note(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "note" })?;

        let target_folder = match note.folder_id {
            Some(fid) if self.folder_exists(workspace_id, fid).await? => Some(fid),
            _ => None,
        };
        note.restore(target_folder, now)?;

        let ws = workspace_id.to_string();
        let nid = id.to_string();
        let folder_str = note.folder_id.map(|f| f.to_string());
        let updated = note.updated_at.to_rfc3339();
        let rev = rev_to_d1(note.revision)?;

        self.db
            .prepare(
                "UPDATE notes
                 SET folder_id = ?1, archived_at = NULL, deleted_at = NULL, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(folder_str.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&nid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(note)
    }

    async fn permanently_delete_note(
        &self,
        workspace_id: WorkspaceId,
        id: NoteId,
    ) -> Result<(), RepositoryError> {
        let note = self
            .get_note(workspace_id, id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "note" })?;
        if !note.is_trashed() {
            return Err(RepositoryError::Domain(DomainError::NoteNotTrashed));
        }

        let ws = workspace_id.to_string();
        let nid = id.to_string();
        self.db
            .prepare("DELETE FROM notes WHERE workspace_id = ?1 AND id = ?2")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&nid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(())
    }

    async fn empty_trash(&self, workspace_id: WorkspaceId) -> Result<usize, RepositoryError> {
        let ws = workspace_id.to_string();
        let result = self
            .db
            .prepare("DELETE FROM notes WHERE workspace_id = ?1 AND deleted_at IS NOT NULL")
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        let changes = result
            .meta()
            .map_err(d1_err)?
            .and_then(|m| m.changes)
            .unwrap_or(0);
        Ok(changes)
    }
}

pub(crate) fn opt_text(value: Option<&str>) -> D1Type<'_> {
    match value {
        Some(s) => D1Type::Text(s),
        None => D1Type::Null,
    }
}

pub(crate) fn rev_to_d1(rev: Revision) -> Result<f64, RepositoryError> {
    const MAX_SAFE_JS_INT: u64 = (1_u64 << 53) - 1;
    let raw = rev.get();
    if raw > MAX_SAFE_JS_INT {
        return Err(RepositoryError::Domain(DomainError::RevisionOverflow));
    }
    Ok(raw as f64)
}

pub(crate) fn d1_err(err: worker::Error) -> RepositoryError {
    RepositoryError::Backend(err.to_string())
}
