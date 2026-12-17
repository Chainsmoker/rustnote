import type { NotesSnapshotDto } from "@workspace-app/sdk";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useMatch, useNavigate } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { NotesActionDialog, type NotesActionValues } from "./NotesActionDialog";
import { NotesContextMenu } from "./NotesContextMenu";
import type { DraftNoteFolder, NotesMenuTarget } from "./NotesExplorer";
import { fromFolderDto, fromNoteDto, type NoteItem, type NotesRequest } from "./note-items";
import "./Notes.css";

type Note = Extract<NoteItem, { kind: "note" }>;

const AUTOSAVE_DEBOUNCE_MS = 350;

export interface ArchivedNoteItem {
  item: Note;
  archivedAt: string;
}

export interface TrashedNoteItem {
  item: Note;
  deletedAt: string;
}

export type NotesLoadStatus = "idle" | "loading" | "ready" | "error";

export type NoteSaveState =
  { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

interface NotesWorkspaceValue {
  status: NotesLoadStatus;
  loadError: string | null;
  saveState: NoteSaveState;
  items: NoteItem[];
  archivedItems: ArchivedNoteItem[];
  trashedItems: TrashedNoteItem[];
  note: Note | undefined;
  expanded: Set<string>;
  treeOpen: boolean;
  menu: NotesMenuTarget | null;
  draftFolder: DraftNoteFolder | null;
  pendingTitleEditId: string | null;
  retryLoad: () => void;
  retrySave: () => void;
  toggleTree: () => void;
  toggleFolder: (id: string) => void;
  selectNote: (id: string) => void;
  openMenu: (target: NotesMenuTarget) => void;
  beginAction: (action: NotesRequest, onCreated?: (createdId: string) => void) => void;
  submitDraftFolder: (name: string) => Promise<string | undefined>;
  cancelDraftFolder: () => void;
  clearPendingTitleEdit: () => void;
  ensureProjectFolder: (projectName: string) => Promise<string | null>;
  editNote: (id: string, body: string) => void;
  renameNote: (id: string, name: string) => void;
  toggleFavoriteNote: (id: string) => void;
  archiveNote: (id: string) => Promise<void>;
  unarchiveNote: (id: string) => void;
  restoreTrashedNote: (id: string) => void;
  permanentlyDeleteNote: (id: string) => void;
  emptyTrashedNotes: () => void;
}

const NotesContext = createContext<NotesWorkspaceValue | null>(null);

export function useNotesWorkspace() {
  const workspace = useContext(NotesContext);
  if (!workspace) throw new Error("NotesWorkspace is missing");
  return workspace;
}

function isNotesPath(pathname: string): boolean {
  return pathname === "/notes" || pathname.startsWith("/notes/");
}

function mapSnapshot(snapshot: NotesSnapshotDto): {
  items: NoteItem[];
  archivedItems: ArchivedNoteItem[];
  trashedItems: TrashedNoteItem[];
} {
  const items: NoteItem[] = [
    ...snapshot.folders.map(fromFolderDto),
    ...snapshot.notes.map(fromNoteDto),
  ];
  const archivedItems: ArchivedNoteItem[] = snapshot.archived_notes.map((dto) => ({
    item: fromNoteDto(dto),
    archivedAt: dto.archived_at ?? dto.updated_at,
  }));
  const trashedItems: TrashedNoteItem[] = snapshot.trashed_notes.map((dto) => ({
    item: fromNoteDto(dto),
    deletedAt: dto.deleted_at ?? dto.updated_at,
  }));
  return { items, archivedItems, trashedItems };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function nextUntitledNoteName(items: NoteItem[], parentId: string | null): string {
  const siblings = new Set(
    items
      .filter((item) => item.kind === "note" && item.parentId === parentId)
      .map((item) => item.name.toLowerCase()),
  );
  if (!siblings.has("untitled")) return "Untitled";
  let n = 2;
  while (siblings.has(`untitled ${n}`)) n += 1;
  return `Untitled ${n}`;
}

export function NotesWorkspace({ children }: { children: ReactNode }) {
  const { api, status: authStatus, workspace } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const workspaceId = workspace?.id ?? null;

  const [status, setStatus] = useState<NotesLoadStatus>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveState, setSaveState] = useState<NoteSaveState>({ kind: "idle" });

  const [items, setItems] = useState<NoteItem[]>([]);
  const [archivedItems, setArchivedItems] = useState<ArchivedNoteItem[]>([]);
  const [trashedItems, setTrashedItems] = useState<TrashedNoteItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [treeOpen, setTreeOpen] = useState(isNotesPath(pathname));
  const [menu, setMenu] = useState<NotesMenuTarget | null>(null);
  const [request, setRequest] = useState<NotesRequest | null>(null);
  const [draftFolder, setDraftFolder] = useState<DraftNoteFolder | null>(null);
  const [pendingTitleEditId, setPendingTitleEditId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const workspaceIdRef = useRef<string | null>(workspaceId);
  const itemsRef = useRef<NoteItem[]>(items);
  const afterCreate = useRef<((createdId: string) => void) | undefined>(undefined);
  const modalAnchor = useRef<HTMLElement | null>(null);

  const pendingSavesRef = useRef<Map<string, { body: string; timer: number }>>(new Map());
  const failedBodyRef = useRef<Map<string, string>>(new Map());
  const inFlightSavesRef = useRef(0);

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // `/notes/:noteId` is the deep link for one note. The URL drives the selection when it
  // changes; programmatic selection changes (for example after a delete) rewrite the URL.
  const urlNoteId = useMatch("/notes/:noteId")?.params.noteId ?? null;
  const urlNoteIdRef = useRef<string | null>(urlNoteId);
  useEffect(() => {
    urlNoteIdRef.current = urlNoteId;
    if (!urlNoteId) return;
    const exists = itemsRef.current.some(
      (entry) => entry.id === urlNoteId && entry.kind === "note",
    );
    if (exists) setSelectedId((current) => (current === urlNoteId ? current : urlNoteId));
  }, [urlNoteId]);
  useEffect(() => {
    if (urlNoteIdRef.current && selectedId && urlNoteIdRef.current !== selectedId) {
      void navigate(`/notes/${selectedId}`, { replace: true });
    }
  }, [selectedId, navigate]);

  const note = items.find((item): item is Note => item.id === selectedId && item.kind === "note");
  const dismissMenu = useCallback(() => setMenu(null), []);

  const persistNoteBody = useCallback(
    async (id: string, body: string) => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return;
      inFlightSavesRef.current += 1;
      setSaveState({ kind: "saving" });
      try {
        const updated = await api.updateNote(wsId, id, { body_md: body });
        failedBodyRef.current.delete(id);
        setItems((current) =>
          current.map((entry) =>
            entry.id === id && entry.kind === "note" && entry.body === body
              ? { ...entry, updatedAt: updated.updated_at }
              : entry,
          ),
        );
      } catch (err) {
        failedBodyRef.current.set(id, body);
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to save note.") });
      } finally {
        inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1);
        if (
          inFlightSavesRef.current === 0 &&
          pendingSavesRef.current.size === 0 &&
          failedBodyRef.current.size === 0
        ) {
          setSaveState({ kind: "saved" });
        }
      }
    },
    [api],
  );

  const flushPendingSaves = useCallback(
    async (targetId?: string) => {
      const entries = targetId
        ? (() => {
            const found = pendingSavesRef.current.get(targetId);
            return found ? ([[targetId, found]] as const) : [];
          })()
        : [...pendingSavesRef.current.entries()];

      const tasks: Array<Promise<void>> = [];
      for (const [id, entry] of entries) {
        window.clearTimeout(entry.timer);
        pendingSavesRef.current.delete(id);
        tasks.push(persistNoteBody(id, entry.body));
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    },
    [persistNoteBody],
  );

  const cancelPendingSave = useCallback((id: string) => {
    const entry = pendingSavesRef.current.get(id);
    if (entry) {
      window.clearTimeout(entry.timer);
      pendingSavesRef.current.delete(id);
    }
    failedBodyRef.current.delete(id);
  }, []);

  // Load workspace notes snapshot whenever authenticated workspace changes.
  useEffect(() => {
    let cancelled = false;

    if (authStatus !== "authenticated" || !workspaceId) {
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      setStatus("loading");
      setLoadError(null);
      try {
        const snapshot = await api.getNotesSnapshot(workspaceId);
        if (cancelled) return;
        const mapped = mapSnapshot(snapshot);
        itemsRef.current = mapped.items;
        setItems(mapped.items);
        setArchivedItems(mapped.archivedItems);
        setTrashedItems(mapped.trashedItems);
        setSelectedId((current) => {
          const linked = urlNoteIdRef.current;
          if (linked && mapped.items.some((e) => e.id === linked && e.kind === "note")) {
            return linked;
          }
          if (current && mapped.items.some((e) => e.id === current && e.kind === "note")) {
            return current;
          }
          return mapped.items.find((e) => e.kind === "note")?.id ?? null;
        });
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        setLoadError(errorMessage(err, "Failed to load workspace notes."));
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [api, authStatus, workspaceId, loadAttempt]);

  // Flush pending debounced edits when leaving or hiding the page.
  useEffect(() => {
    const pendingSaves = pendingSavesRef.current;
    const flushNow = () => {
      void flushPendingSaves();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      for (const entry of pendingSaves.values()) {
        window.clearTimeout(entry.timer);
      }
      pendingSaves.clear();
    };
  }, [flushPendingSaves]);

  const reloadSnapshot = useCallback(
    async (wsId: string) => {
      const snapshot = await api.getNotesSnapshot(wsId);
      const mapped = mapSnapshot(snapshot);
      itemsRef.current = mapped.items;
      setItems(mapped.items);
      setArchivedItems(mapped.archivedItems);
      setTrashedItems(mapped.trashedItems);
      return mapped;
    },
    [api],
  );

  function retryLoad() {
    setLoadAttempt((n) => n + 1);
  }

  function retrySave() {
    const failed = [...failedBodyRef.current.entries()];
    for (const [id, body] of failed) {
      void persistNoteBody(id, body);
    }
  }

  function openMenu(target: NotesMenuTarget) {
    setMenu((current) => (!target.point && current?.anchor === target.anchor ? null : target));
  }

  const revealFolder = useCallback(
    (parentId: string | null, sourceItems: NoteItem[] = itemsRef.current) => {
      const ancestors: string[] = [];
      let id = parentId;
      while (id !== null) {
        ancestors.push(id);
        id = sourceItems.find((item) => item.id === id)?.parentId ?? null;
      }
      if (ancestors.length > 0) {
        setExpanded((current) => new Set([...current, ...ancestors]));
      }
    },
    [],
  );

  const selectNote = useCallback(
    (id: string) => {
      if (selectedId && selectedId !== id) {
        void flushPendingSaves(selectedId);
      }
      setSelectedId(id);
      if (pathname !== `/notes/${id}`) void navigate(`/notes/${id}`);
    },
    [flushPendingSaves, navigate, pathname, selectedId],
  );

  const createNoteImmediately = useCallback(
    async (parentId: string | null, onCreated?: (createdId: string) => void) => {
      const wsId = workspaceIdRef.current;
      if (!wsId) {
        setSaveState({ kind: "error", message: "Sign in to manage notes and folders." });
        return;
      }
      const title = nextUntitledNoteName(itemsRef.current, parentId);
      try {
        const created = fromNoteDto(
          await api.createNote(wsId, { title, body_md: "", folder_id: parentId }),
        );
        const nextItems = [...itemsRef.current, created];
        itemsRef.current = nextItems;
        setItems(nextItems);
        revealFolder(parentId, nextItems);
        setTreeOpen(true);
        setSaveState({ kind: "saved" });
        setPendingTitleEditId(created.id);
        selectNote(created.id);
        onCreated?.(created.id);
        setAnnouncement(`Created ${created.name}.`);
      } catch (err) {
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to create note.") });
      }
    },
    [api, revealFolder, selectNote],
  );

  function beginAction(action: NotesRequest, onCreated?: (createdId: string) => void) {
    setMenu(null);
    if (action.action === "new-folder") {
      if (action.parentId !== null) revealFolder(action.parentId);
      setTreeOpen(true);
      setDraftFolder({ parentId: action.parentId });
      return;
    }
    if (action.action === "new-note") {
      setDraftFolder(null);
      void createNoteImmediately(action.parentId, onCreated);
      return;
    }
    if (action.action === "archive") {
      setDraftFolder(null);
      void archiveNote(action.item.id);
      return;
    }
    if (action.action === "favorite") {
      setDraftFolder(null);
      toggleFavoriteNote(action.item.id);
      return;
    }
    afterCreate.current = onCreated;
    modalAnchor.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRequest(action);
  }

  async function submitDraftFolder(name: string): Promise<string | undefined> {
    if (!draftFolder) return undefined;
    const trimmed = name.trim();
    if (!trimmed) return "Enter a name.";
    const duplicate = itemsRef.current.some(
      (item) =>
        item.parentId === draftFolder.parentId &&
        item.kind === "folder" &&
        item.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      return "A folder with that name already exists in this folder.";
    }
    const wsId = workspaceIdRef.current;
    if (!wsId) return "Sign in to manage notes and folders.";
    try {
      const created = fromFolderDto(
        await api.createFolder(wsId, { name: trimmed, parent_id: draftFolder.parentId }),
      );
      const nextItems = [...itemsRef.current, created];
      itemsRef.current = nextItems;
      setItems(nextItems);
      revealFolder(draftFolder.parentId, nextItems);
      setTreeOpen(true);
      setDraftFolder(null);
      setAnnouncement(`Created ${created.name}.`);
      return undefined;
    } catch (err) {
      return errorMessage(err, "Could not create folder.");
    }
  }

  function cancelDraftFolder() {
    setDraftFolder(null);
  }

  const clearPendingTitleEdit = useCallback(() => {
    setPendingTitleEditId(null);
  }, []);

  async function ensureProjectFolder(projectName: string): Promise<string | null> {
    const wsId = workspaceIdRef.current;
    if (!wsId) return null;
    const trimmed = projectName.trim() || "Project";
    let current = itemsRef.current;

    let projectsRoot = current.find(
      (item) =>
        item.kind === "folder" && item.parentId === null && item.name.toLowerCase() === "projects",
    );
    if (!projectsRoot) {
      const createdRoot = fromFolderDto(
        await api.createFolder(wsId, { name: "Projects", parent_id: null }),
      );
      current = [...current, createdRoot];
      itemsRef.current = current;
      setItems(current);
      projectsRoot = createdRoot;
    }

    const existingChild = current.find(
      (item) =>
        item.kind === "folder" &&
        item.parentId === projectsRoot.id &&
        item.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (existingChild) {
      setExpanded((prev) => new Set([...prev, projectsRoot.id, existingChild.id]));
      return existingChild.id;
    }

    const createdChild = fromFolderDto(
      await api.createFolder(wsId, { name: trimmed, parent_id: projectsRoot.id }),
    );
    const next = [...current, createdChild];
    itemsRef.current = next;
    setItems(next);
    setExpanded((prev) => new Set([...prev, projectsRoot.id, createdChild.id]));
    return createdChild.id;
  }

  function closeAction() {
    setRequest(null);
    if (!modalAnchor.current?.isConnected) document.getElementById("main")?.focus();
  }

  function toggleFolder(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function applyAction({ name, parentId }: NotesActionValues): Promise<void> {
    if (!request) return;
    const wsId = workspaceIdRef.current;
    if (!wsId) {
      throw new Error("Sign in to manage notes and folders.");
    }

    if ("parentId" in request) {
      if (request.action === "new-folder") {
        const created = fromFolderDto(await api.createFolder(wsId, { name, parent_id: parentId }));
        const nextItems = [...itemsRef.current, created];
        itemsRef.current = nextItems;
        setItems(nextItems);
        revealFolder(parentId, nextItems);
        setTreeOpen(true);
        setAnnouncement(`Created ${created.name}.`);
        return;
      }

      const created = fromNoteDto(
        await api.createNote(wsId, { title: name, body_md: "", folder_id: parentId }),
      );
      const nextItems = [...itemsRef.current, created];
      itemsRef.current = nextItems;
      setItems(nextItems);
      revealFolder(parentId, nextItems);
      setTreeOpen(true);
      setSaveState({ kind: "saved" });
      selectNote(created.id);
      afterCreate.current?.(created.id);
      setAnnouncement(`Created ${created.name}.`);
      return;
    }

    const { item } = request;
    switch (request.action) {
      case "rename": {
        if (item.kind === "folder") {
          const updated = fromFolderDto(await api.renameFolder(wsId, item.id, name));
          setItems((current) => current.map((entry) => (entry.id === item.id ? updated : entry)));
          setAnnouncement(`Renamed to ${updated.name}.`);
        } else {
          await flushPendingSaves(item.id);
          const updated = fromNoteDto(await api.updateNote(wsId, item.id, { title: name }));
          setItems((current) => current.map((entry) => (entry.id === item.id ? updated : entry)));
          setAnnouncement(`Renamed to ${updated.name}.`);
        }
        break;
      }
      case "move": {
        if (item.kind === "folder") {
          const updated = fromFolderDto(await api.moveFolder(wsId, item.id, parentId));
          const nextItems = itemsRef.current.map((entry) =>
            entry.id === item.id ? updated : entry,
          );
          itemsRef.current = nextItems;
          setItems(nextItems);
          revealFolder(parentId, nextItems);
          setAnnouncement(`Moved ${updated.name}.`);
        } else {
          await flushPendingSaves(item.id);
          const updated = fromNoteDto(await api.updateNote(wsId, item.id, { folder_id: parentId }));
          const nextItems = itemsRef.current.map((entry) =>
            entry.id === item.id ? updated : entry,
          );
          itemsRef.current = nextItems;
          setItems(nextItems);
          revealFolder(parentId, nextItems);
          setAnnouncement(`Moved ${updated.name}.`);
        }
        break;
      }
      case "delete": {
        if (item.kind === "folder") {
          await flushPendingSaves();
          const outcome = await api.deleteFolder(wsId, item.id);
          const deletedFolders = new Set(outcome.deleted_folder_ids);
          const trashedNotes = new Set(outcome.trashed_note_ids);
          const mapped = await reloadSnapshot(wsId);
          setExpanded((current) => new Set([...current].filter((id) => !deletedFolders.has(id))));
          if (selectedId && trashedNotes.has(selectedId)) {
            setSelectedId(mapped.items.find((entry) => entry.kind === "note")?.id ?? null);
          }
          setAnnouncement(`Deleted ${item.name}.`);
        } else {
          cancelPendingSave(item.id);
          const trashed = await api.trashNote(wsId, item.id);
          const mappedNote = fromNoteDto(trashed);
          const remaining = itemsRef.current.filter((entry) => entry.id !== item.id);
          itemsRef.current = remaining;
          setItems(remaining);
          setTrashedItems((current) => [
            { item: mappedNote, deletedAt: trashed.deleted_at ?? trashed.updated_at },
            ...current,
          ]);
          if (selectedId === item.id) {
            setSelectedId(remaining.find((entry) => entry.kind === "note")?.id ?? null);
          }
          setAnnouncement(`Deleted ${item.name}.`);
        }
        break;
      }
    }
  }

  function editNote(id: string, body: string) {
    const now = new Date().toISOString();
    setItems((current) =>
      current.map((item) =>
        item.id === id && item.kind === "note" ? { ...item, body, updatedAt: now } : item,
      ),
    );
    const existing = pendingSavesRef.current.get(id);
    if (existing) {
      window.clearTimeout(existing.timer);
    }
    setSaveState({ kind: "saving" });
    const timer = window.setTimeout(() => {
      pendingSavesRef.current.delete(id);
      void persistNoteBody(id, body);
    }, AUTOSAVE_DEBOUNCE_MS);
    pendingSavesRef.current.set(id, { body, timer });
  }

  function renameNote(id: string, name: string) {
    const trimmed = name.trim();
    const wsId = workspaceIdRef.current;
    if (!trimmed || !wsId) return;
    const now = new Date().toISOString();
    setItems((current) =>
      current.map((item) =>
        item.id === id && item.kind === "note" ? { ...item, name: trimmed, updatedAt: now } : item,
      ),
    );
    void (async () => {
      try {
        const updated = await api.updateNote(wsId, id, { title: trimmed });
        setItems((current) =>
          current.map((entry) =>
            entry.id === id && entry.kind === "note"
              ? { ...entry, name: updated.title, updatedAt: updated.updated_at }
              : entry,
          ),
        );
      } catch (err) {
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to rename note.") });
      }
    })();
  }

  function toggleFavoriteNote(id: string) {
    const wsId = workspaceIdRef.current;
    const target = itemsRef.current.find(
      (item): item is Note => item.id === id && item.kind === "note",
    );
    if (!target || !wsId) return;
    const nextFavorite = !target.favorite;
    setItems((current) =>
      current.map((item) =>
        item.id === id && item.kind === "note" ? { ...item, favorite: nextFavorite } : item,
      ),
    );
    void (async () => {
      try {
        await api.updateNote(wsId, id, { favorite: nextFavorite });
      } catch (err) {
        setItems((current) =>
          current.map((item) =>
            item.id === id && item.kind === "note" ? { ...item, favorite: !nextFavorite } : item,
          ),
        );
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to update favorite.") });
      }
    })();
  }

  async function archiveNote(id: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    await flushPendingSaves(id);
    try {
      const archivedDto = await api.archiveNote(wsId, id);
      if (workspaceIdRef.current !== wsId) return;
      const mappedNote = fromNoteDto(archivedDto);
      const remaining = itemsRef.current.filter((entry) => entry.id !== id);
      itemsRef.current = remaining;
      setItems(remaining);
      setArchivedItems((current) => [
        { item: mappedNote, archivedAt: archivedDto.archived_at ?? archivedDto.updated_at },
        ...current.filter((entry) => entry.item.id !== id),
      ]);
      if (selectedId === id) {
        setSelectedId(remaining.find((entry) => entry.kind === "note")?.id ?? null);
      }
      setAnnouncement(`Archived ${mappedNote.name}.`);
    } catch (err) {
      setSaveState({ kind: "error", message: errorMessage(err, "Failed to archive note.") });
    }
  }

  function unarchiveNote(id: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    void (async () => {
      try {
        const restored = fromNoteDto(await api.unarchiveNote(wsId, id));
        if (workspaceIdRef.current !== wsId) return;
        setArchivedItems((current) => current.filter((entry) => entry.item.id !== id));
        const next = [restored, ...itemsRef.current.filter((entry) => entry.id !== id)];
        itemsRef.current = next;
        setItems(next);
        setAnnouncement(`Restored ${restored.name} from archive.`);
      } catch (err) {
        setSaveState({
          kind: "error",
          message: errorMessage(err, "Failed to restore archived note."),
        });
      }
    })();
  }

  function restoreTrashedNote(id: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    void (async () => {
      try {
        const restored = fromNoteDto(await api.restoreNote(wsId, id));
        setTrashedItems((current) => current.filter((entry) => entry.item.id !== id));
        const next = [restored, ...itemsRef.current.filter((entry) => entry.id !== id)];
        itemsRef.current = next;
        setItems(next);
        setAnnouncement(`Restored ${restored.name}.`);
      } catch (err) {
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to restore note.") });
      }
    })();
  }

  function permanentlyDeleteNote(id: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    void (async () => {
      try {
        await api.permanentlyDeleteNote(wsId, id);
        setTrashedItems((current) => current.filter((entry) => entry.item.id !== id));
      } catch (err) {
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to delete note.") });
      }
    })();
  }

  function emptyTrashedNotes() {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    void (async () => {
      try {
        await api.emptyTrash(wsId);
        setTrashedItems([]);
      } catch (err) {
        setSaveState({ kind: "error", message: errorMessage(err, "Failed to empty trash.") });
      }
    })();
  }

  const exposedItems = authStatus === "authenticated" ? items : [];
  const exposedArchived = authStatus === "authenticated" ? archivedItems : [];
  const exposedTrashed = authStatus === "authenticated" ? trashedItems : [];
  const exposedNote = authStatus === "authenticated" ? note : undefined;
  const exposedStatus: NotesLoadStatus = authStatus === "authenticated" ? status : "idle";

  return (
    <NotesContext.Provider
      value={{
        status: exposedStatus,
        loadError,
        saveState,
        items: exposedItems,
        archivedItems: exposedArchived,
        trashedItems: exposedTrashed,
        note: exposedNote,
        expanded,
        treeOpen,
        menu,
        draftFolder,
        pendingTitleEditId,
        retryLoad,
        retrySave,
        toggleFolder,
        selectNote,
        openMenu,
        beginAction,
        submitDraftFolder,
        cancelDraftFolder,
        clearPendingTitleEdit,
        ensureProjectFolder,
        editNote,
        renameNote,
        toggleFavoriteNote,
        archiveNote,
        unarchiveNote,
        restoreTrashedNote,
        permanentlyDeleteNote,
        emptyTrashedNotes,
        toggleTree: () => {
          dismissMenu();
          setTreeOpen((open) => !open);
        },
      }}
    >
      {children}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {menu && (
        <NotesContextMenu
          target={menu}
          onDismiss={dismissMenu}
          onAction={(action) =>
            beginAction(action, action.action === "new-note" ? menu.onOpenNote : undefined)
          }
        />
      )}
      {request && (
        <NotesActionDialog
          request={request}
          items={exposedItems}
          onConfirm={applyAction}
          onClose={closeAction}
        />
      )}
    </NotesContext.Provider>
  );
}
