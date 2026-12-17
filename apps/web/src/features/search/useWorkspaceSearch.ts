import type { NoteSearchHitDto } from "@workspace-app/sdk";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../../app/auth/AuthProvider";
import { useFilesWorkspace } from "../files/FilesWorkspace";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import {
  SEARCH_MAX_QUERY_CHARS,
  searchFiles,
  searchProjects,
  searchTasks,
  searchTerms,
  type SearchHit,
} from "./search";

const NOTE_SEARCH_DEBOUNCE_MS = 200;

export interface WorkspaceSearch {
  /** True while the note search request is in flight (other groups are instant). */
  loadingNotes: boolean;
  noteError: string | null;
  notes: SearchHit[];
  projects: SearchHit[];
  tasks: SearchHit[];
  files: SearchHit[];
  /** More notes matched than were returned. */
  moreNotes: boolean;
}

function noteHit(note: NoteSearchHitDto): SearchHit {
  return {
    kind: "note",
    key: `note:${note.id}`,
    title: note.title || "Untitled",
    detail: note.snippet?.trim() ?? "",
    to: `/notes/${note.id}`,
  };
}

/**
 * Searches the signed-in workspace: notes through the API (debounced, bodies included) and
 * projects, tasks and files from the data the app already holds.
 */
export function useWorkspaceSearch(query: string, noteLimit = 8): WorkspaceSearch {
  const { api, workspace, status: authStatus } = useAuth();
  const { projects } = useProjectsWorkspace();
  const { files } = useFilesWorkspace();
  const trimmed = query.trim().slice(0, SEARCH_MAX_QUERY_CHARS);
  const workspaceId = workspace?.id ?? null;
  const active = authStatus === "authenticated" && workspaceId !== null && trimmed.length > 0;

  const [notes, setNotes] = useState<{ query: string; hits: SearchHit[]; more: boolean } | null>(
    null,
  );
  const [error, setError] = useState<{ query: string; message: string } | null>(null);

  useEffect(() => {
    if (!active || workspaceId === null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .searchNotes(workspaceId, trimmed, { limit: noteLimit })
        .then((result) => {
          if (cancelled) return;
          setError(null);
          setNotes({ query: trimmed, hits: result.notes.map(noteHit), more: result.has_more });
        })
        .catch((failure: unknown) => {
          if (cancelled) return;
          setNotes(null);
          setError({
            query: trimmed,
            message: failure instanceof Error ? failure.message : "Note search failed.",
          });
        });
    }, NOTE_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, api, noteLimit, trimmed, workspaceId]);

  return useMemo(() => {
    if (!active || searchTerms(trimmed).length === 0) {
      return {
        loadingNotes: false,
        noteError: null,
        notes: [],
        projects: [],
        tasks: [],
        files: [],
        moreNotes: false,
      };
    }
    const noteResult = notes?.query === trimmed ? notes : null;
    const noteFailure = error?.query === trimmed ? error.message : null;
    return {
      loadingNotes: noteResult === null && noteFailure === null,
      noteError: noteFailure,
      notes: noteResult?.hits ?? [],
      projects: searchProjects(projects, trimmed),
      tasks: searchTasks(projects, trimmed),
      files: searchFiles(files, trimmed),
      moreNotes: noteResult?.more ?? false,
    };
  }, [active, error, files, notes, projects, trimmed]);
}
