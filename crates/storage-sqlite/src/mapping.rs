use std::str::FromStr;

use rusqlite::Row;
use workspace_core::{
    DomainError, EntityName, Folder, FolderId, Note, NoteBody, NoteId, ProjectId, Revision,
    Timestamp, Workspace, WorkspaceId,
};

use crate::error::StorageError;

pub(crate) fn revision_to_sql(rev: Revision) -> Result<i64, StorageError> {
    i64::try_from(rev.get()).map_err(|_| StorageError::Domain(DomainError::RevisionOverflow))
}

fn parse_field<T>(raw: String, field: &str) -> Result<T, StorageError>
where
    T: FromStr,
    T::Err: std::fmt::Display,
{
    raw.parse::<T>()
        .map_err(|e| StorageError::CorruptData(format!("invalid {field}: {e}")))
}

fn parse_opt_field<T>(raw: Option<String>, field: &str) -> Result<Option<T>, StorageError>
where
    T: FromStr,
    T::Err: std::fmt::Display,
{
    raw.map(|value| parse_field(value, field)).transpose()
}

fn parse_revision(raw: i64, field: &str) -> Result<Revision, StorageError> {
    let value = u64::try_from(raw)
        .map_err(|_| StorageError::CorruptData(format!("negative {field}: {raw}")))?;
    Revision::new(value).map_err(|e| StorageError::CorruptData(format!("invalid {field}: {e}")))
}

pub(crate) fn workspace_from_row(row: &Row<'_>) -> Result<Workspace, StorageError> {
    let id_raw: String = row.get("id")?;
    let name_raw: String = row.get("name")?;
    let created_raw: String = row.get("created_at")?;
    let updated_raw: String = row.get("updated_at")?;
    let revision_raw: i64 = row.get("revision")?;

    Ok(Workspace {
        id: parse_field::<WorkspaceId>(id_raw, "workspaces.id")?,
        name: EntityName::new(name_raw)
            .map_err(|e| StorageError::CorruptData(format!("invalid workspaces.name: {e}")))?,
        created_at: parse_field::<Timestamp>(created_raw, "workspaces.created_at")?,
        updated_at: parse_field::<Timestamp>(updated_raw, "workspaces.updated_at")?,
        revision: parse_revision(revision_raw, "workspaces.revision")?,
    })
}

pub(crate) fn folder_from_row(row: &Row<'_>) -> Result<Folder, StorageError> {
    let id_raw: String = row.get("id")?;
    let ws_raw: String = row.get("workspace_id")?;
    let parent_raw: Option<String> = row.get("parent_id")?;
    let project_raw: Option<String> = row.get("project_id")?;
    let name_raw: String = row.get("name")?;
    let rank: i64 = row.get("rank")?;
    let created_raw: String = row.get("created_at")?;
    let updated_raw: String = row.get("updated_at")?;
    let revision_raw: i64 = row.get("revision")?;

    Ok(Folder {
        id: parse_field::<FolderId>(id_raw, "folders.id")?,
        workspace_id: parse_field::<WorkspaceId>(ws_raw, "folders.workspace_id")?,
        parent_id: parse_opt_field::<FolderId>(parent_raw, "folders.parent_id")?,
        project_id: parse_opt_field::<ProjectId>(project_raw, "folders.project_id")?,
        name: EntityName::new(name_raw)
            .map_err(|e| StorageError::CorruptData(format!("invalid folders.name: {e}")))?,
        rank,
        deleted_at: None,
        created_at: parse_field::<Timestamp>(created_raw, "folders.created_at")?,
        updated_at: parse_field::<Timestamp>(updated_raw, "folders.updated_at")?,
        revision: parse_revision(revision_raw, "folders.revision")?,
    })
}

pub(crate) fn note_from_row(row: &Row<'_>) -> Result<Note, StorageError> {
    let id_raw: String = row.get("id")?;
    let ws_raw: String = row.get("workspace_id")?;
    let folder_raw: Option<String> = row.get("folder_id")?;
    let project_raw: Option<String> = row.get("project_id")?;
    let title_raw: String = row.get("title")?;
    let body_raw: String = row.get("body_md")?;
    let favorite_raw: i64 = row.get("favorite")?;
    let deleted_raw: Option<String> = row.get("deleted_at")?;
    let created_raw: String = row.get("created_at")?;
    let updated_raw: String = row.get("updated_at")?;
    let revision_raw: i64 = row.get("revision")?;

    let favorite = match favorite_raw {
        0 => false,
        1 => true,
        other => {
            return Err(StorageError::CorruptData(format!(
                "invalid notes.favorite boolean: {other}"
            )));
        }
    };

    Ok(Note {
        id: parse_field::<NoteId>(id_raw, "notes.id")?,
        workspace_id: parse_field::<WorkspaceId>(ws_raw, "notes.workspace_id")?,
        folder_id: parse_opt_field::<FolderId>(folder_raw, "notes.folder_id")?,
        project_id: parse_opt_field::<ProjectId>(project_raw, "notes.project_id")?,
        title: EntityName::new(title_raw)
            .map_err(|e| StorageError::CorruptData(format!("invalid notes.title: {e}")))?,
        body_md: NoteBody::new(body_raw)
            .map_err(|e| StorageError::CorruptData(format!("invalid notes.body_md: {e}")))?,
        favorite,
        archived_at: None,
        deleted_at: parse_opt_field::<Timestamp>(deleted_raw, "notes.deleted_at")?,
        created_at: parse_field::<Timestamp>(created_raw, "notes.created_at")?,
        updated_at: parse_field::<Timestamp>(updated_raw, "notes.updated_at")?,
        revision: parse_revision(revision_raw, "notes.revision")?,
    })
}
