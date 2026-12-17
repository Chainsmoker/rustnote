import type { ExplorerFile } from "../files/file-types";
import type { WorkspaceProject } from "../projects/project-types";

export type SearchKind = "note" | "project" | "task" | "file";

export interface SearchHit {
  kind: SearchKind;
  /** Stable key, unique across kinds. */
  key: string;
  title: string;
  /** Secondary line: location, status or the matching excerpt. */
  detail: string;
  /** In-app route that opens the result. */
  to: string;
}

export const SEARCH_MAX_QUERY_CHARS = 200;

/** Lower-cased whitespace-separated terms; every term must match (AND). */
export function searchTerms(query: string): string[] {
  return query.toLowerCase().trim().slice(0, SEARCH_MAX_QUERY_CHARS).split(/\s+/).filter(Boolean);
}

function matchesAll(terms: string[], ...fields: Array<string | undefined>): boolean {
  if (terms.length === 0) return false;
  const haystack = fields.filter(Boolean).join("\n").toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function searchProjects(projects: WorkspaceProject[], query: string): SearchHit[] {
  const terms = searchTerms(query);
  return projects
    .filter((project) => !project.archived)
    .filter((project) =>
      matchesAll(terms, project.name, project.key, project.summary, project.tags.join(" ")),
    )
    .map((project) => ({
      kind: "project" as const,
      key: `project:${project.id}`,
      title: project.name,
      detail: project.summary || project.key,
      to: `/projects/${project.id}`,
    }));
}

export function searchTasks(projects: WorkspaceProject[], query: string): SearchHit[] {
  const terms = searchTerms(query);
  const hits: SearchHit[] = [];
  for (const project of projects) {
    if (project.archived) continue;
    for (const column of project.columns) {
      for (const task of column.tasks) {
        if (
          !matchesAll(terms, task.title, task.identifier, task.description, task.tags.join(" "))
        ) {
          continue;
        }
        hits.push({
          kind: "task",
          key: `task:${task.id}`,
          title: task.title,
          detail: `${project.name} · ${column.name}`,
          to: `/projects/${project.id}/tasks/${task.id}`,
        });
      }
    }
  }
  return hits;
}

export function searchFiles(files: ExplorerFile[], query: string): SearchHit[] {
  const terms = searchTerms(query);
  return files
    .filter((file) => matchesAll(terms, file.name))
    .map((file) => ({
      kind: "file" as const,
      key: `file:${file.id}`,
      title: file.name,
      detail: file.mimeType,
      to: `/files?preview=${encodeURIComponent(file.id)}`,
    }));
}
