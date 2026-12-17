use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read, Write};

use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::board::{ProjectDetails, ProjectsSnapshot};
use crate::files::{FileAsset, FileFolder, FileKind, MAX_UPLOAD_BYTES};
use crate::folder::Folder;
use crate::ids::{FileFolderId, FileId, FolderId, NoteId};
use crate::note::Note;
use crate::ports::{FilesSnapshot, NotesSnapshot};
use crate::text::EntityName;
use crate::timestamp::Timestamp;
use crate::workspace::Workspace;

pub const EXPORT_FORMAT_NAME: &str = "workspace-export";
pub const EXPORT_FORMAT_VERSION: u32 = 1;
pub const MAX_IMPORT_ZIP_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_IMPORT_ENTRIES: usize = 2_000;
pub const MAX_IMPORT_UNCOMPRESSED_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_EXPORT_TOTAL_BYTES: usize = 64 * 1024 * 1024;

/// Summary counts and R2 byte usage for a workspace (`Data & storage` settings).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceStorageStats {
    pub notes_count: u64,
    pub trashed_notes_count: u64,
    pub folders_count: u64,
    pub projects_count: u64,
    pub trashed_projects_count: u64,
    pub files_count: u64,
    pub trashed_files_count: u64,
    pub files_bytes: u64,
    pub max_upload_bytes: u64,
    /// Total bytes of files the workspace may keep (including trashed ones).
    pub max_files_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportCounts {
    pub folders: usize,
    pub notes: usize,
    pub projects: usize,
    pub file_folders: usize,
    pub files: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportManifest {
    pub format: String,
    pub version: u32,
    pub contract_version: String,
    pub exported_at: Timestamp,
    pub workspace: Workspace,
    pub counts: ExportCounts,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportedFileEntry {
    pub asset: FileAsset,
    pub archive_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceExportBundle {
    pub folders: Vec<Folder>,
    pub notes: Vec<Note>,
    pub projects: Vec<ProjectDetails>,
    pub file_folders: Vec<FileFolder>,
    pub files: Vec<ExportedFileEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportAttachment {
    pub file_id: FileId,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportMode {
    Preview,
    #[default]
    Apply,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportSourceFormat {
    WorkspaceExport,
    MarkdownBundle,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportWorkspaceReport {
    pub mode: ImportMode,
    pub source_format: ImportSourceFormat,
    pub folders_imported: usize,
    pub notes_imported: usize,
    pub projects_imported: usize,
    pub files_imported: usize,
    pub skipped_entries: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultFolderDraft {
    pub path: String,
    pub parent_path: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultNoteDraft {
    pub title: String,
    pub body_md: String,
    pub folder_path: Option<String>,
    pub favorite: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedImportAttachment {
    pub old_file_id: FileId,
    pub name: String,
    pub mime_type: String,
    pub folder_id: Option<FileFolderId>,
    pub favorite: bool,
    pub archived: bool,
    pub linked_note_ids: Vec<NoteId>,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedImportBundle {
    pub source_format: ImportSourceFormat,
    pub folders: Vec<Folder>,
    pub notes: Vec<Note>,
    pub projects: Vec<ProjectDetails>,
    pub file_folders: Vec<FileFolder>,
    pub files: Vec<ParsedImportAttachment>,
    pub vault_folders: Vec<VaultFolderDraft>,
    pub vault_notes: Vec<VaultNoteDraft>,
    pub skipped_entries: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ArchiveError {
    #[error("ZIP archive is invalid or corrupted: {0}")]
    InvalidZip(String),
    #[error("ZIP archive exceeds maximum size ({max_bytes} bytes)")]
    ArchiveTooLarge { max_bytes: usize },
    #[error("ZIP archive exceeds maximum entry count ({max_entries})")]
    TooManyEntries { max_entries: usize },
    #[error("ZIP archive entry exceeds allowed uncompressed limits")]
    ZipBomb,
    #[error("unsafe ZIP entry path rejected: {path}")]
    UnsafePath { path: String },
    #[error("unsupported or malformed export manifest: {0}")]
    InvalidManifest(String),
    #[error("serialization failed: {0}")]
    Serialization(String),
}

fn sanitize_path_segment(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == ' ' || c == '-');
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        fallback.to_owned()
    } else {
        trimmed.chars().take(80).collect()
    }
}

fn short_id_suffix(id_str: &str) -> &str {
    let len = id_str.len();
    if len <= 8 { id_str } else { &id_str[len - 8..] }
}

fn build_note_folder_paths(folders: &[Folder]) -> HashMap<FolderId, String> {
    let by_id: HashMap<FolderId, &Folder> = folders.iter().map(|f| (f.id, f)).collect();
    let mut cache: HashMap<FolderId, String> = HashMap::new();
    for folder in folders {
        let mut chain = Vec::new();
        let mut cursor = Some(folder.id);
        let mut seen = HashSet::new();
        while let Some(id) = cursor {
            if !seen.insert(id) {
                break;
            }
            if let Some(f) = by_id.get(&id) {
                chain.push(sanitize_path_segment(f.name.as_str(), "folder"));
                cursor = f.parent_id;
            } else {
                break;
            }
        }
        chain.reverse();
        cache.insert(folder.id, chain.join("/"));
    }
    cache
}

fn build_file_folder_paths(folders: &[FileFolder]) -> HashMap<FileFolderId, String> {
    let by_id: HashMap<FileFolderId, &FileFolder> = folders.iter().map(|f| (f.id, f)).collect();
    let mut cache: HashMap<FileFolderId, String> = HashMap::new();
    for folder in folders {
        let mut chain = Vec::new();
        let mut cursor = Some(folder.id);
        let mut seen = HashSet::new();
        while let Some(id) = cursor {
            if !seen.insert(id) {
                break;
            }
            if let Some(f) = by_id.get(&id) {
                chain.push(sanitize_path_segment(f.name.as_str(), "folder"));
                cursor = f.parent_id;
            } else {
                break;
            }
        }
        chain.reverse();
        cache.insert(folder.id, chain.join("/"));
    }
    cache
}

fn yaml_quote(value: &str) -> String {
    let escaped = value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "");
    format!("\"{escaped}\"")
}

fn render_note_markdown_file(note: &Note) -> String {
    let mut out = String::from("---\n");
    out.push_str(&format!("id: {}\n", yaml_quote(&note.id.to_string())));
    out.push_str(&format!("title: {}\n", yaml_quote(note.title.as_str())));
    if let Some(folder_id) = note.folder_id {
        out.push_str(&format!(
            "folder_id: {}\n",
            yaml_quote(&folder_id.to_string())
        ));
    }
    if let Some(project_id) = note.project_id {
        out.push_str(&format!(
            "project_id: {}\n",
            yaml_quote(&project_id.to_string())
        ));
    }
    out.push_str(&format!("favorite: {}\n", note.favorite));
    if let Some(archived_at) = note.archived_at {
        out.push_str(&format!(
            "archived_at: {}\n",
            yaml_quote(&archived_at.to_rfc3339())
        ));
    }
    out.push_str(&format!(
        "created_at: {}\n",
        yaml_quote(&note.created_at.to_rfc3339())
    ));
    out.push_str(&format!(
        "updated_at: {}\n",
        yaml_quote(&note.updated_at.to_rfc3339())
    ));
    out.push_str("---\n\n");
    out.push_str(note.body_md.as_str());
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out
}

/// Builds a portable ZIP archive containing `manifest.json`, UTF-8 Markdown notes
/// with YAML frontmatter, structured workspace metadata (`data/workspace.json`),
/// and binary file attachments (`files/...`).
pub fn build_workspace_export_zip(
    workspace: &Workspace,
    notes_snap: &NotesSnapshot,
    projects_snap: &ProjectsSnapshot,
    files_snap: &FilesSnapshot,
    attachments: &[ExportAttachment],
    exported_at: Timestamp,
) -> Result<Vec<u8>, ArchiveError> {
    let all_notes: Vec<Note> = notes_snap
        .notes
        .iter()
        .chain(notes_snap.archived_notes.iter())
        .cloned()
        .collect();
    let all_files: Vec<FileAsset> = files_snap
        .files
        .iter()
        .chain(files_snap.archived_files.iter())
        .cloned()
        .collect();
    let all_projects: Vec<ProjectDetails> = projects_snap.projects.clone();

    let note_folder_paths = build_note_folder_paths(&notes_snap.folders);
    let file_folder_paths = build_file_folder_paths(&files_snap.folders);
    let attachment_map: HashMap<FileId, &[u8]> = attachments
        .iter()
        .map(|a| (a.file_id, a.bytes.as_slice()))
        .collect();

    let mut total_payload_bytes: usize = 0;
    let mut exported_files = Vec::with_capacity(all_files.len());
    for asset in &all_files {
        let Some(bytes) = attachment_map.get(&asset.id) else {
            continue;
        };
        total_payload_bytes = total_payload_bytes.saturating_add(bytes.len());
        if total_payload_bytes > MAX_EXPORT_TOTAL_BYTES {
            return Err(ArchiveError::ArchiveTooLarge {
                max_bytes: MAX_EXPORT_TOTAL_BYTES,
            });
        }
        let id_str = asset.id.to_string();
        let safe_name = sanitize_path_segment(asset.name.as_str(), "attachment");
        let file_name = format!("{}-{safe_name}", short_id_suffix(&id_str));
        let archive_path = match asset.folder_id.and_then(|fid| file_folder_paths.get(&fid)) {
            Some(dir) if !dir.is_empty() => format!("files/{dir}/{file_name}"),
            _ => format!("files/{file_name}"),
        };
        exported_files.push(ExportedFileEntry {
            asset: asset.clone(),
            archive_path,
        });
    }

    let manifest = ExportManifest {
        format: EXPORT_FORMAT_NAME.to_owned(),
        version: EXPORT_FORMAT_VERSION,
        contract_version: crate::CONTRACT_VERSION.to_owned(),
        exported_at,
        workspace: workspace.clone(),
        counts: ExportCounts {
            folders: notes_snap.folders.len(),
            notes: all_notes.len(),
            projects: all_projects.len(),
            file_folders: files_snap.folders.len(),
            files: exported_files.len(),
        },
    };

    let bundle = WorkspaceExportBundle {
        folders: notes_snap.folders.clone(),
        notes: all_notes.clone(),
        projects: all_projects,
        file_folders: files_snap.folders.clone(),
        files: exported_files,
    };

    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| ArchiveError::Serialization(e.to_string()))?;
    let bundle_bytes = serde_json::to_vec_pretty(&bundle)
        .map_err(|e| ArchiveError::Serialization(e.to_string()))?;

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        writer
            .start_file("manifest.json", options)
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
        writer
            .write_all(&manifest_bytes)
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;

        writer
            .start_file("data/workspace.json", options)
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
        writer
            .write_all(&bundle_bytes)
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;

        for note in &all_notes {
            let id_str = note.id.to_string();
            let safe_title = sanitize_path_segment(note.title.as_str(), "note");
            let file_name = format!("{safe_title}--{}.md", short_id_suffix(&id_str));
            let path = match note.folder_id.and_then(|fid| note_folder_paths.get(&fid)) {
                Some(dir) if !dir.is_empty() => format!("notes/{dir}/{file_name}"),
                _ => format!("notes/{file_name}"),
            };
            writer
                .start_file(path, options)
                .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
            let md = render_note_markdown_file(note);
            writer
                .write_all(md.as_bytes())
                .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
        }

        for entry in &bundle.files {
            if let Some(bytes) = attachment_map.get(&entry.asset.id) {
                writer
                    .start_file(&entry.archive_path, options)
                    .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
                writer
                    .write_all(bytes)
                    .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
            }
        }

        writer
            .finish()
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
    }

    Ok(cursor.into_inner())
}

/// Validates a ZIP entry name, rejecting path traversal (`..`, `.`), absolute paths,
/// backslashes, Windows drive letters, and control characters.
pub fn validate_zip_entry_path(
    raw: &str,
    allow_trailing_slash: bool,
) -> Result<String, ArchiveError> {
    if raw.is_empty()
        || raw.starts_with('/')
        || raw.starts_with('\\')
        || raw.contains('\\')
        || raw.chars().any(char::is_control)
    {
        return Err(ArchiveError::UnsafePath {
            path: raw.to_owned(),
        });
    }
    let bytes = raw.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(ArchiveError::UnsafePath {
            path: raw.to_owned(),
        });
    }
    let trimmed = if allow_trailing_slash {
        raw.trim_end_matches('/')
    } else {
        raw
    };
    if trimmed.is_empty() {
        return Err(ArchiveError::UnsafePath {
            path: raw.to_owned(),
        });
    }
    let mut normalized = Vec::new();
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(ArchiveError::UnsafePath {
                path: raw.to_owned(),
            });
        }
        normalized.push(segment);
    }
    Ok(normalized.join("/"))
}

fn read_bounded_entry<R: Read>(
    mut reader: R,
    max_entry_bytes: usize,
    total_read: &mut usize,
) -> Result<Vec<u8>, ArchiveError> {
    let mut buf = Vec::new();
    let limit = (max_entry_bytes as u64).saturating_add(1);
    reader
        .by_ref()
        .take(limit)
        .read_to_end(&mut buf)
        .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
    if buf.len() > max_entry_bytes {
        return Err(ArchiveError::ZipBomb);
    }
    *total_read = total_read.saturating_add(buf.len());
    if *total_read > MAX_IMPORT_UNCOMPRESSED_BYTES {
        return Err(ArchiveError::ZipBomb);
    }
    Ok(buf)
}

fn unquote_yaml_value(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        let inner = &trimmed[1..trimmed.len() - 1];
        inner
            .replace("\\n", "\n")
            .replace("\\\"", "\"")
            .replace("\\\\", "\\")
    } else if trimmed.len() >= 2 && trimmed.starts_with('\'') && trimmed.ends_with('\'') {
        trimmed[1..trimmed.len() - 1].replace("''", "'")
    } else {
        trimmed.to_owned()
    }
}

fn parse_markdown_frontmatter(raw: &str) -> (Option<String>, bool, String) {
    let normalized = raw.replace("\r\n", "\n");
    if let Some(rest) = normalized.strip_prefix("---\n")
        && let Some(end_idx) = rest.find("\n---")
    {
        let header = &rest[..end_idx];
        let after = &rest[end_idx + 4..];
        let body = after
            .strip_prefix('\n')
            .unwrap_or(after)
            .trim_start_matches('\n')
            .to_owned();
        let mut title = None;
        let mut favorite = false;
        for line in header.lines() {
            if let Some((key, val)) = line.split_once(':') {
                let k = key.trim();
                let v = unquote_yaml_value(val);
                if k == "title" && !v.is_empty() {
                    title = Some(v);
                } else if k == "favorite" {
                    favorite = v.eq_ignore_ascii_case("true");
                }
            }
        }
        return (title, favorite, body);
    }
    (None, false, normalized)
}

/// Safely reads and validates an uploaded ZIP archive into a portable import bundle.
///
/// Rejects oversized archives, path traversal, symlinks, zip bombs (measured by actual
/// decompressed byte stream, not untrusted headers), and malformed manifests.
pub fn parse_workspace_import_zip(bytes: &[u8]) -> Result<ParsedImportBundle, ArchiveError> {
    if bytes.len() > MAX_IMPORT_ZIP_BYTES {
        return Err(ArchiveError::ArchiveTooLarge {
            max_bytes: MAX_IMPORT_ZIP_BYTES,
        });
    }

    let cursor = Cursor::new(bytes);
    let mut archive =
        ZipArchive::new(cursor).map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;

    if archive.len() > MAX_IMPORT_ENTRIES {
        return Err(ArchiveError::TooManyEntries {
            max_entries: MAX_IMPORT_ENTRIES,
        });
    }

    let mut total_uncompressed = 0_usize;
    let mut entries: HashMap<String, Vec<u8>> = HashMap::new();

    for idx in 0..archive.len() {
        let entry = archive
            .by_index(idx)
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?;
        let raw_name = entry
            .name()
            .map_err(|e| ArchiveError::InvalidZip(e.to_string()))?
            .into_owned();
        if entry
            .unix_mode()
            .is_some_and(|mode| (mode & 0o170000) == 0o120000)
        {
            return Err(ArchiveError::UnsafePath { path: raw_name });
        }
        let is_dir = entry.is_dir();
        let clean_path = validate_zip_entry_path(&raw_name, is_dir)?;
        if is_dir {
            continue;
        }
        if entries.contains_key(&clean_path) {
            return Err(ArchiveError::InvalidZip(format!(
                "duplicate entry path: {clean_path}"
            )));
        }
        let data = read_bounded_entry(entry, MAX_UPLOAD_BYTES as usize, &mut total_uncompressed)?;
        entries.insert(clean_path, data);
    }

    if let Some(manifest_bytes) = entries.get("manifest.json") {
        let manifest: ExportManifest = serde_json::from_slice(manifest_bytes)
            .map_err(|e| ArchiveError::InvalidManifest(e.to_string()))?;
        if manifest.format != EXPORT_FORMAT_NAME || manifest.version != EXPORT_FORMAT_VERSION {
            return Err(ArchiveError::InvalidManifest(format!(
                "unsupported format {} v{}",
                manifest.format, manifest.version
            )));
        }
        let bundle_bytes = entries
            .get("data/workspace.json")
            .ok_or_else(|| ArchiveError::InvalidManifest("missing data/workspace.json".into()))?;
        let bundle: WorkspaceExportBundle = serde_json::from_slice(bundle_bytes)
            .map_err(|e| ArchiveError::InvalidManifest(e.to_string()))?;

        let mut warnings = Vec::new();
        let mut skipped_entries = 0_usize;
        let mut attachments = Vec::with_capacity(bundle.files.len());
        for exported in &bundle.files {
            let clean_attachment_path = validate_zip_entry_path(&exported.archive_path, false)?;
            match entries.get(&clean_attachment_path) {
                Some(file_bytes) => {
                    attachments.push(ParsedImportAttachment {
                        old_file_id: exported.asset.id,
                        name: exported.asset.name.as_str().to_owned(),
                        mime_type: exported.asset.mime_type.clone(),
                        folder_id: exported.asset.folder_id,
                        favorite: exported.asset.favorite,
                        archived: exported.asset.archived_at.is_some(),
                        linked_note_ids: exported.asset.linked_note_ids.clone(),
                        bytes: file_bytes.clone(),
                    });
                }
                None => {
                    skipped_entries += 1;
                    warnings.push(format!(
                        "Skipped missing attachment {}",
                        exported.archive_path
                    ));
                }
            }
        }

        return Ok(ParsedImportBundle {
            source_format: ImportSourceFormat::WorkspaceExport,
            folders: bundle.folders,
            notes: bundle.notes,
            projects: bundle.projects,
            file_folders: bundle.file_folders,
            files: attachments,
            vault_folders: Vec::new(),
            vault_notes: Vec::new(),
            skipped_entries,
            warnings,
        });
    }

    // Fallback: plain Markdown vault bundle (.md files).
    let mut folder_paths: Vec<String> = Vec::new();
    let mut seen_folders: HashSet<String> = HashSet::new();
    let mut vault_notes: Vec<VaultNoteDraft> = Vec::new();
    let mut skipped_entries = 0_usize;
    let mut warnings = Vec::new();

    let mut paths: Vec<String> = entries.keys().cloned().collect();
    paths.sort();

    for path in paths {
        if path.starts_with("__MACOSX/")
            || path.rsplit('/').next().is_some_and(|n| n.starts_with('.'))
        {
            skipped_entries += 1;
            continue;
        }
        let lower = path.to_ascii_lowercase();
        if !lower.ends_with(".md") && !lower.ends_with(".markdown") {
            skipped_entries += 1;
            warnings.push(format!("Skipped non-Markdown entry {path}"));
            continue;
        }
        let Some(raw_bytes) = entries.get(&path) else {
            continue;
        };
        let Ok(raw_text) = std::str::from_utf8(raw_bytes) else {
            skipped_entries += 1;
            warnings.push(format!("Skipped non-UTF-8 Markdown file {path}"));
            continue;
        };

        let segments: Vec<&str> = path.split('/').collect();
        let file_name = segments.last().copied().unwrap_or("Untitled.md");
        let stem = file_name
            .strip_suffix(".markdown")
            .or_else(|| file_name.strip_suffix(".md"))
            .unwrap_or(file_name);

        let mut current_path = String::new();
        for dir in &segments[..segments.len().saturating_sub(1)] {
            if !current_path.is_empty() {
                current_path.push('/');
            }
            current_path.push_str(dir);
            if seen_folders.insert(current_path.clone()) {
                folder_paths.push(current_path.clone());
            }
        }
        let folder_path = if segments.len() > 1 {
            Some(current_path)
        } else {
            None
        };

        let (fm_title, favorite, body_md) = parse_markdown_frontmatter(raw_text);
        let fallback_title = EntityName::new(stem)
            .map(|n| n.as_str().to_owned())
            .unwrap_or_else(|_| "Imported note".to_owned());
        let title = fm_title
            .and_then(|t| EntityName::new(t).ok())
            .map(|n| n.as_str().to_owned())
            .unwrap_or(fallback_title);

        vault_notes.push(VaultNoteDraft {
            title,
            body_md,
            folder_path,
            favorite,
        });
    }

    let vault_folders = folder_paths
        .into_iter()
        .map(|full| {
            let (parent_path, name) = match full.rsplit_once('/') {
                Some((parent, leaf)) => (Some(parent.to_owned()), leaf.to_owned()),
                None => (None, full.clone()),
            };
            VaultFolderDraft {
                path: full,
                parent_path,
                name,
            }
        })
        .collect();

    if vault_notes.is_empty() {
        return Err(ArchiveError::InvalidManifest(
            "archive contains neither manifest.json nor Markdown notes".into(),
        ));
    }

    Ok(ParsedImportBundle {
        source_format: ImportSourceFormat::MarkdownBundle,
        folders: Vec::new(),
        notes: Vec::new(),
        projects: Vec::new(),
        file_folders: Vec::new(),
        files: Vec::new(),
        vault_folders,
        vault_notes,
        skipped_entries,
        warnings,
    })
}

/// Resolves a file kind from uploaded filename (re-exported convenience for import).
pub fn classify_imported_file(name: &str, mime_type: &str) -> FileKind {
    FileKind::detect(name, mime_type)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{BoardColumn, StatusCategory, Task, TaskSubtask};
    use crate::ids::{AccountId, BoardColumnId, MilestoneId, ProjectId, SubtaskId, TaskId};
    use crate::project::{
        Priority, Project, ProjectKey, ProjectMilestone, ProjectStatus, SummaryText, TagName,
    };
    use crate::revision::Revision;
    use crate::text::{MarkdownText, NoteBody};
    use crate::timestamp::DateOnly;

    fn ts(raw: &str) -> Timestamp {
        raw.parse().unwrap()
    }

    fn ws() -> Workspace {
        Workspace {
            id: "0193b6a2-0000-7000-8000-000000000001".parse().unwrap(),
            name: EntityName::new("My workspace").unwrap(),
            created_at: ts("2026-12-01T00:00:00Z"),
            updated_at: ts("2026-12-01T00:00:00Z"),
            revision: Revision::INITIAL,
        }
    }

    #[test]
    fn export_and_import_round_trip_preserves_notes_projects_files_and_links() {
        let workspace = ws();
        let folder_id: FolderId = "0193b6a2-0000-7000-8000-000000000010".parse().unwrap();
        let note_id: crate::NoteId = "0193b6a2-0000-7000-8000-000000000011".parse().unwrap();
        let proj_id: ProjectId = "0193b6a2-0000-7000-8000-000000000020".parse().unwrap();
        let col_id: BoardColumnId = "0193b6a2-0000-7000-8000-000000000021".parse().unwrap();
        let task_id: TaskId = "0193b6a2-0000-7000-8000-000000000022".parse().unwrap();
        let sub_id: SubtaskId = "0193b6a2-0000-7000-8000-000000000023".parse().unwrap();
        let mile_id: MilestoneId = "0193b6a2-0000-7000-8000-000000000024".parse().unwrap();
        let ff_id: FileFolderId = "0193b6a2-0000-7000-8000-000000000030".parse().unwrap();
        let file_id: FileId = "0193b6a2-0000-7000-8000-000000000031".parse().unwrap();
        let t0 = ts("2026-12-01T00:00:00Z");

        let folder = Folder {
            id: folder_id,
            workspace_id: workspace.id,
            parent_id: None,
            project_id: None,
            name: EntityName::new("Architecture").unwrap(),
            rank: 1000,
            deleted_at: None,
            created_at: t0,
            updated_at: t0,
            revision: Revision::INITIAL,
        };
        let note = Note {
            id: note_id,
            workspace_id: workspace.id,
            folder_id: Some(folder_id),
            project_id: Some(proj_id),
            title: EntityName::new("Design spec").unwrap(),
            body_md: NoteBody::new("# Spec\n\nExported verbatim.").unwrap(),
            favorite: true,
            archived_at: None,
            deleted_at: None,
            created_at: t0,
            updated_at: t0,
            revision: Revision::INITIAL,
        };
        let project = Project {
            id: proj_id,
            workspace_id: workspace.id,
            key: ProjectKey::new("WRK").unwrap(),
            name: EntityName::new("Workspace MVP").unwrap(),
            summary: SummaryText::new("Ship v0.1").unwrap(),
            description_md: MarkdownText::new("Core workspace").unwrap(),
            status: ProjectStatus::Active,
            priority: Priority::High,
            target_date: Some(DateOnly::from_ymd(2026, 12, 31).unwrap()),
            tags: Vec::new(),
            favorite: true,
            next_task_seq: 2,
            archived_at: None,
            deleted_at: None,
            created_at: t0,
            updated_at: t0,
            revision: Revision::INITIAL,
        };
        let details = ProjectDetails {
            project,
            columns: vec![BoardColumn {
                id: col_id,
                project_id: proj_id,
                name: EntityName::new("To do").unwrap(),
                category: StatusCategory::Todo,
                rank: 1000,
                created_at: t0,
                updated_at: t0,
                revision: Revision::INITIAL,
            }],
            tasks: vec![Task {
                id: task_id,
                workspace_id: workspace.id,
                project_id: proj_id,
                column_id: col_id,
                identifier: "WRK-1".into(),
                title: EntityName::new("Export ZIP").unwrap(),
                description_md: MarkdownText::default(),
                priority: Priority::Urgent,
                due_date: None,
                rank: 1000,
                tags: vec![TagName::new("backup").unwrap()],
                subtasks: vec![TaskSubtask {
                    id: sub_id,
                    task_id,
                    title: EntityName::new("Write tests").unwrap(),
                    done: true,
                    rank: 1000,
                    created_at: t0,
                    updated_at: t0,
                    revision: Revision::INITIAL,
                }],
                created_at: t0,
                updated_at: t0,
                revision: Revision::INITIAL,
            }],
            milestones: vec![ProjectMilestone {
                id: mile_id,
                project_id: proj_id,
                title: EntityName::new("v0.1").unwrap(),
                due_date: None,
                done: false,
                rank: 1000,
                created_at: t0,
                updated_at: t0,
                revision: Revision::INITIAL,
            }],
            linked_note_ids: vec![note_id],
            linked_file_ids: vec![file_id],
        };
        let ff = FileFolder {
            id: ff_id,
            workspace_id: workspace.id,
            parent_id: None,
            name: EntityName::new("Docs").unwrap(),
            created_at: t0,
            updated_at: t0,
            revision: Revision::INITIAL,
        };
        let asset = FileAsset {
            id: file_id,
            workspace_id: workspace.id,
            folder_id: Some(ff_id),
            name: EntityName::new("diagram.txt").unwrap(),
            mime_type: "text/plain".into(),
            kind: FileKind::Document,
            size_bytes: 11,
            sha256: "0".repeat(64),
            favorite: false,
            archived_at: None,
            deleted_at: None,
            created_at: t0,
            updated_at: t0,
            revision: Revision::INITIAL,
            linked_note_ids: vec![note_id],
            attached_notes: Vec::new(),
        };

        let zip_bytes = build_workspace_export_zip(
            &workspace,
            &NotesSnapshot {
                folders: vec![folder],
                notes: vec![note],
                archived_notes: Vec::new(),
                trashed_notes: Vec::new(),
            },
            &ProjectsSnapshot {
                projects: vec![details],
                trashed_projects: Vec::new(),
            },
            &FilesSnapshot {
                folders: vec![ff],
                files: vec![asset],
                archived_files: Vec::new(),
                trashed_files: Vec::new(),
                shares: Vec::new(),
                total_bytes: 11,
            },
            &[ExportAttachment {
                file_id,
                bytes: b"hello world".to_vec(),
            }],
            t0,
        )
        .unwrap();

        let parsed = parse_workspace_import_zip(&zip_bytes).unwrap();
        assert_eq!(parsed.source_format, ImportSourceFormat::WorkspaceExport);
        assert_eq!(parsed.folders.len(), 1);
        assert_eq!(parsed.notes.len(), 1);
        assert_eq!(parsed.notes[0].title.as_str(), "Design spec");
        assert_eq!(parsed.projects.len(), 1);
        assert_eq!(parsed.files.len(), 1);
        assert_eq!(parsed.files[0].bytes, b"hello world");
        let _account = AccountId::new("0193b6a2-0000-7000-8000-000000000099".parse().unwrap());
    }

    #[test]
    fn import_rejects_path_traversal_entries() {
        for bad in [
            "../secret.md",
            "/etc/passwd",
            "dir\\evil.md",
            "C:boot.ini",
            "a/../b.md",
        ] {
            assert!(
                matches!(
                    validate_zip_entry_path(bad, false),
                    Err(ArchiveError::UnsafePath { .. })
                ),
                "{bad}"
            );
        }
        let mut buf = Cursor::new(Vec::new());
        {
            let mut w = ZipWriter::new(&mut buf);
            w.start_file("../escape.md", SimpleFileOptions::default())
                .unwrap();
            w.write_all(b"evil").unwrap();
            w.finish().unwrap();
        }
        let err = parse_workspace_import_zip(buf.get_ref()).unwrap_err();
        assert!(matches!(err, ArchiveError::UnsafePath { .. }));
    }

    #[test]
    fn import_rejects_zip_bombs_exceeding_uncompressed_limit() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut w = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            w.start_file("bomb.md", opts).unwrap();
            // Slightly over MAX_UPLOAD_BYTES (25 MiB) compresses to ~25 KiB of zeros.
            let zeros = vec![b'a'; (MAX_UPLOAD_BYTES as usize) + 1024];
            w.write_all(&zeros).unwrap();
            w.finish().unwrap();
        }
        let err = parse_workspace_import_zip(buf.get_ref()).unwrap_err();
        assert_eq!(err, ArchiveError::ZipBomb);
    }

    #[test]
    fn import_parses_plain_markdown_bundle_with_frontmatter() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut w = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            w.start_file("Research/interview.md", opts).unwrap();
            w.write_all(b"---\ntitle: \"User Interview\"\nfavorite: true\n---\n\nKey takeaway.\n")
                .unwrap();
            w.start_file("__MACOSX/._interview.md", opts).unwrap();
            w.write_all(b"noise").unwrap();
            w.finish().unwrap();
        }
        let parsed = parse_workspace_import_zip(buf.get_ref()).unwrap();
        assert_eq!(parsed.source_format, ImportSourceFormat::MarkdownBundle);
        assert_eq!(parsed.vault_folders.len(), 1);
        assert_eq!(parsed.vault_folders[0].name, "Research");
        assert_eq!(parsed.vault_notes.len(), 1);
        assert_eq!(parsed.vault_notes[0].title, "User Interview");
        assert!(parsed.vault_notes[0].favorite);
        assert_eq!(parsed.vault_notes[0].body_md.trim(), "Key takeaway.");
        assert_eq!(parsed.skipped_entries, 1);
    }
}
