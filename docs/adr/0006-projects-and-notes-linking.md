# 0006 — Projects and Notes linking (Option A: link relation + default folder on create)

- Status: Accepted (UI behavior implemented in preview; persistence schema applies in Phase 1–2)
- Date: 2026-12-16

## Context

The workspace provides three distinct organizational layers:

1. **Workspace** — top-level isolated container (data, search, optional sync boundary).
2. **Notes folders** — free-form, evergreen knowledge hierarchy (e.g. `Research/`, `Architecture/`, `Archive/`).
3. **Projects** — bounded initiatives with status, priority, target dates, milestones, scoped Kanban boards, and linked docs/files.

Two alternatives were evaluated for connecting Notes to Projects:

- **Option A (Chosen):** Notes stay in a single canonical library; projects link notes via a many-to-many relation, and creating a note from a project defaults its folder to `Projects / <Project Name>`.
- **Option B (Rejected):** Every project owns a mandatory mirrored folder under `Notes / Projects / <Project Name>` that forcibly moves/deletes notes when projects change. This conflicts with notes shared across projects, user-curated folders (`Research/`, `Archive/`), and preserving knowledge after archiving a project.

## Decision

### 1. Single source of truth for notes

- Every note is stored once as canonical Markdown text (`.md`) in the Notes library with an optional `folder_id`.
- Projects **never** duplicate note records or force a note to stay inside a project-specific folder.

### 2. Backend persistence schema (Phase 1–2 SQLite, IndexedDB, later D1)

Use an explicit join table instead of relying on a single `note.project_id` column so one note can be linked to zero, one, or multiple projects:

```sql
CREATE TABLE project_note (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  note_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, note_id)
);

CREATE INDEX idx_project_note_note_id ON project_note(note_id);
```

Invariants enforced in `crates/core` and storage adapters:

- **Workspace ownership:** `project.workspace_id` and `note.workspace_id` must match before inserting a link.
- **Non-destructive project deletion/archiving:** archiving a project keeps links intact; deleting a project cascades only `project_note` rows and never deletes notes from the library.
- **Non-destructive folder moves:** moving a note to another folder (e.g. `Research/` or `Archive/`) preserves all `project_note` links.
- **Sync and export:** include `project_note` pairs in workspace export manifests and outbox change records so links survive backup/restore and multi-device sync.

### 3. Default folder convenience when creating from a Project

- Creating a note from `Projects → <Project> → Notes` resolves or creates the folder path `Projects / <Project Name>` in the workspace folder tree (reusing existing case-insensitive matches) as the default `folder_id`, creates the note, and atomically inserts the `(project_id, note_id)` link.
- Renaming a project later does **not** forcibly rename or move existing user folders/notes; users remain in control of their folder tree.

### 4. Bidirectional UI visibility

- **In `Projects → <Project> → Notes`:** lists linked notes, allows linking/unlinking any existing note without moving it, provides `+ New note` (using the default project folder), and opens notes directly in `/notes`.
- **In `/notes`:** displays clickable linked-project badges (`<KEY> <Project Name>`) in the document header and Outline panel so users can jump back to any associated project.

## Consequences

- Knowledge outlives completed or deleted projects without broken references or duplicate files.
- Backend migrations in Phase 1–2 must introduce the `project_note` join table (plus matching IndexedDB index on `note_id` and `project_id`) and expose atomic `create_note_for_project` / `link_note_to_project` / `unlink_note_from_project` commands through the typed `WorkspaceClient` boundary.
