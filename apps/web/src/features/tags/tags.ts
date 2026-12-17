import { extractNoteTags, type LinkableNote } from "../notes/note-links";
import type { WorkspaceProject } from "../projects/project-types";

export type TagEntryKind = "project" | "task" | "note";

export interface TagEntry {
  kind: TagEntryKind;
  /** Unique across kinds. */
  key: string;
  title: string;
  detail: string;
  /** In-app route that opens the item. */
  to: string;
}

export interface TagSummary {
  tag: string;
  entries: TagEntry[];
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").toLowerCase();
}

/**
 * Indexes every tag in the workspace: project and task tags (set in their dialogs) and
 * `#tags` written in note bodies. Tags compare case-insensitively. Archived projects and
 * their tasks are left out. Most used first, then alphabetical.
 */
export function collectTags(projects: WorkspaceProject[], notes: LinkableNote[]): TagSummary[] {
  const index = new Map<string, TagEntry[]>();
  const add = (rawTag: string, entry: TagEntry) => {
    const tag = normalizeTag(rawTag);
    if (!tag) return;
    const entries = index.get(tag) ?? [];
    if (!entries.some((existing) => existing.key === entry.key)) entries.push(entry);
    index.set(tag, entries);
  };

  for (const project of projects) {
    if (project.archived) continue;
    for (const tag of project.tags) {
      add(tag, {
        kind: "project",
        key: `project:${project.id}`,
        title: project.name,
        detail: project.summary || project.key,
        to: `/projects/${project.id}`,
      });
    }
    for (const column of project.columns) {
      for (const task of column.tasks) {
        for (const tag of task.tags) {
          add(tag, {
            kind: "task",
            key: `task:${task.id}`,
            title: task.title,
            detail: `${project.name} · ${column.name}`,
            to: `/projects/${project.id}/tasks/${task.id}`,
          });
        }
      }
    }
  }
  for (const note of notes) {
    for (const tag of extractNoteTags(note.body)) {
      add(tag, {
        kind: "note",
        key: `note:${note.id}`,
        title: note.name || "Untitled",
        detail: "Note",
        to: `/notes/${note.id}`,
      });
    }
  }

  return [...index.entries()]
    .map(([tag, entries]) => ({ tag, entries }))
    .sort((a, b) => b.entries.length - a.entries.length || a.tag.localeCompare(b.tag));
}
