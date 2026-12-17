import {
  WorkspaceApiError,
  type CreateFolderShareInput,
  type FolderShareDto,
  type UpdateFolderShareInput,
} from "@workspace-app/sdk";
import { Badge, Button, IconButton } from "@workspace-app/ui";
import {
  Archive,
  ArrowDownUp,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  Lock,
  MoreHorizontal,
  Pencil,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Navigate, useSearchParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader } from "../../components/Page";
import { useNotesWorkspace } from "../notes/NotesWorkspace";
import { useFilesWorkspace } from "./FilesWorkspace";
import {
  DeleteEntryDialog,
  MoveEntryDialog,
  RenameEntryDialog,
  ShareFolderDialog,
} from "./FilesDialogs";
import { FileViewerModal } from "./FileViewerModal";
import { FileIcon, FileVisual } from "./FileVisual";
import {
  fileExtensionLabel,
  fileTypeLabels,
  formatFileSize,
  formatModified,
  isFolderDescendantOrSelf,
  mapFileDto,
  mapFolderDto,
  sortEntries,
  type ExplorerFile,
  type ExplorerFolder,
  type FileKind,
  type FileView,
  type SortOrder,
} from "./file-types";
import "./Files.css";

type DragPayload = { kind: "file" | "folder"; id: string };

type ActiveModal =
  | { kind: "rename"; entryKind: "folder" | "file"; id: string; name: string }
  | {
      kind: "move";
      entryKind: "folder" | "file";
      id: string;
      name: string;
      parentId: string | null;
    }
  | { kind: "delete"; entryKind: "folder" | "file"; id: string; name: string; itemCount?: number }
  | { kind: "share"; folder: ExplorerFolder };

interface EntryMenuState {
  entryKind: "folder" | "file";
  id: string;
  name: string;
  anchor: HTMLElement;
}

const DRAG_MIME = "application/x-workspace-entry";

function hasOsFiles(transfer: DataTransfer | null): boolean {
  if (!transfer) return false;
  return Array.from(transfer.types).includes("Files");
}

function readInternalDrag(
  transfer: DataTransfer | null,
  fallback: DragPayload | null,
): DragPayload | null {
  if (transfer) {
    const raw = transfer.getData(DRAG_MIME);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<DragPayload>;
        if ((parsed.kind === "file" || parsed.kind === "folder") && typeof parsed.id === "string") {
          return { kind: parsed.kind, id: parsed.id };
        }
      } catch {
        // Ignore malformed drag payloads.
      }
    }
  }
  return fallback;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof WorkspaceApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function FilesPage() {
  const { api, status: authStatus, workspace } = useAuth();
  const { items: workspaceNotes, selectNote } = useNotesWorkspace();
  const {
    status: loadStatus,
    loadError,
    folders,
    files,
    shares,
    setFolders,
    setFiles,
    setShares,
    retryLoad,
    refreshSnapshot,
    archiveFile,
    trashFile,
    toggleFavoriteFile,
  } = useFilesWorkspace();

  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const requestedThumbsRef = useRef<Set<string>>(new Set());
  const thumbUrlsRef = useRef<Record<string, string>>({});

  const [view, setView] = useState<FileView>("grid");
  const [sort, setSort] = useState<SortOrder>("name");
  const [type, setType] = useState("all");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [modal, setModal] = useState<ActiveModal | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("New folder");
  const [newFolderError, setNewFolderError] = useState("");
  const [creatingFolderBusy, setCreatingFolderBusy] = useState(false);
  const [menu, setMenu] = useState<EntryMenuState | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // Drag & drop state
  const [draggingEntry, setDraggingEntry] = useState<DragPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // folderId | "__workspace__"
  const workspaceDragDepthRef = useRef(0);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const inlineFolderInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [params, setParams] = useSearchParams();
  const folderId = params.get("folder");
  const query = params.get("q") ?? "";
  const previewParam = params.get("preview");
  const activePreviewId = previewId ?? previewParam;

  const workspaceId = workspace?.id ?? null;

  useEffect(() => {
    thumbUrlsRef.current = thumbUrls;
  }, [thumbUrls]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(thumbUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  // Lazily fetch thumbnail previews for image files from authenticated R2 endpoint.
  useEffect(() => {
    if (!workspaceId || loadStatus !== "ready") return;
    for (const file of files) {
      if (file.kind !== "image" || requestedThumbsRef.current.has(file.id)) continue;
      requestedThumbsRef.current.add(file.id);
      void api
        .fetchFileContent(workspaceId, file.id, false)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          setThumbUrls((prev) => ({ ...prev, [file.id]: url }));
        })
        .catch(() => {
          requestedThumbsRef.current.delete(file.id);
        });
    }
  }, [api, files, loadStatus, workspaceId]);

  // Dismiss entry menu on outside click / Escape.
  useEffect(() => {
    if (!menu) return;
    const el = menuRef.current;
    el?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (!el?.contains(e.target as Node) && !menu.anchor.contains(e.target as Node)) {
        setMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        const anchor = menu.anchor;
        setMenu(null);
        anchor.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menu]);

  useEffect(() => {
    if (!creatingFolder) return;
    const input = inlineFolderInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [creatingFolder, view]);

  function startInlineFolder() {
    setCreatingFolder(true);
    setNewFolderName("New folder");
    setNewFolderError("");
  }

  function cancelInlineFolder() {
    setCreatingFolder(false);
    setNewFolderError("");
  }

  async function submitInlineFolder() {
    if (creatingFolderBusy) return;
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setNewFolderError("Enter a folder name.");
      inlineFolderInputRef.current?.focus();
      return;
    }
    setCreatingFolderBusy(true);
    const err = await handleCreateFolder(trimmed);
    setCreatingFolderBusy(false);
    if (err) {
      setNewFolderError(err);
      inlineFolderInputRef.current?.focus();
    } else {
      setCreatingFolder(false);
      setNewFolderError("");
    }
  }

  const trail = useMemo(() => {
    const result: ExplorerFolder[] = [];
    let current = folders.find((f) => f.id === folderId);
    while (current) {
      result.unshift(current);
      const pid = current.parentId;
      current = folders.find((f) => f.id === pid);
    }
    return result;
  }, [folders, folderId]);

  const currentFolder = trail.at(-1);
  const parentId = currentFolder?.id ?? null;
  const currentLocation = useRef<HTMLSpanElement>(null);
  const previousFolder = useRef(parentId);
  const location = ["All files", ...trail.map((folder) => folder.name)].join(" / ");
  const nameFilter = query.trim().toLowerCase();

  useEffect(() => {
    if (previousFolder.current === parentId) return;
    previousFolder.current = parentId;
    currentLocation.current?.focus();
  }, [parentId]);

  const decoratedFiles = useMemo(
    () =>
      files.map((f) => {
        const src = thumbUrls[f.id];
        return src && f.kind === "image"
          ? { ...f, preview: { kind: "image" as const, src, alt: f.name } }
          : f;
      }),
    [files, thumbUrls],
  );

  const visibleFolders = useMemo(
    () =>
      folders
        .filter((f) => f.parentId === parentId && f.name.toLowerCase().includes(nameFilter))
        .sort((a, b) => sortEntries(a, b, sort)),
    [folders, nameFilter, parentId, sort],
  );

  const visibleFiles = useMemo(
    () =>
      decoratedFiles
        .filter(
          (f) =>
            f.parentId === parentId &&
            f.name.toLowerCase().includes(nameFilter) &&
            (type === "all" || type === f.kind),
        )
        .sort((a, b) => sortEntries(a, b, sort)),
    [decoratedFiles, nameFilter, parentId, sort, type],
  );

  const storageSummary = useMemo(() => {
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    return { count: files.length, totalBytes };
  }, [files]);

  const kindCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0 };
    for (const file of files) {
      if (file.parentId !== parentId) continue;
      counts.all = (counts.all ?? 0) + 1;
      counts[file.kind] = (counts[file.kind] ?? 0) + 1;
    }
    return counts;
  }, [files, parentId]);

  const sharesByFolder = useMemo(() => {
    const map = new Map<string, FolderShareDto[]>();
    for (const share of shares) {
      if (share.revoked_at !== null) continue;
      const list = map.get(share.folder_id) ?? [];
      list.push(share);
      map.set(share.folder_id, list);
    }
    return map;
  }, [shares]);

  const previewFile = useMemo(
    () => (activePreviewId ? (decoratedFiles.find((f) => f.id === activePreviewId) ?? null) : null),
    [activePreviewId, decoratedFiles],
  );

  function closePreview() {
    setPreviewId(null);
    if (params.has("preview")) {
      const next = new URLSearchParams(params);
      next.delete("preview");
      setParams(next, { replace: true });
    }
  }

  function openFolder(id: string | null) {
    setParams(id === null ? {} : { folder: id });
  }

  function setQuery(value: string) {
    const next = new URLSearchParams();
    if (parentId !== null) next.set("folder", parentId);
    if (value) next.set("q", value);
    setParams(next, { replace: true });
  }

  async function uploadRawFiles(rawFiles: File[], targetFolderId: string | null) {
    if (!workspaceId || rawFiles.length === 0) return;
    setActionError(null);
    setUploadingCount((c) => c + rawFiles.length);
    const uploaded: ExplorerFile[] = [];
    try {
      for (const rawFile of rawFiles) {
        const dto = await api.uploadFile(workspaceId, rawFile, targetFolderId);
        uploaded.push(mapFileDto(dto));
      }
      setFiles((prev) => [...uploaded, ...prev]);
      const targetName = targetFolderId
        ? (folders.find((f) => f.id === targetFolderId)?.name ?? "folder")
        : "All files";
      setAnnouncement(
        uploaded.length === 1
          ? `Uploaded ${uploaded[0]?.name} to ${targetName}.`
          : `Uploaded ${uploaded.length} files to ${targetName}.`,
      );
    } catch (err) {
      setActionError(errorMessage(err, "File upload failed."));
    } finally {
      setUploadingCount((c) => Math.max(0, c - rawFiles.length));
    }
  }

  async function handleUploadInput(event: ChangeEvent<HTMLInputElement>) {
    const rawFiles = Array.from(event.target.files ?? []);
    event.target.value = "";
    await uploadRawFiles(rawFiles, parentId);
  }

  async function handleCreateFolder(name: string): Promise<string | undefined> {
    if (!workspaceId) return "Workspace not loaded.";
    if (name === "." || name === ".." || /[/\\]/.test(name)) {
      return "Enter a name without slashes.";
    }
    try {
      const dto = await api.createFileFolder(workspaceId, { name, parent_id: parentId });
      setFolders((prev) => [...prev, mapFolderDto(dto)]);
      if (query || folderId !== parentId) setQuery("");
      setAnnouncement(`Created folder ${dto.name}.`);
      return undefined;
    } catch (err) {
      return errorMessage(err, "Could not create folder.");
    }
  }

  async function handleRename(
    entryKind: "folder" | "file",
    id: string,
    name: string,
  ): Promise<string | undefined> {
    if (!workspaceId) return "Workspace not loaded.";
    try {
      if (entryKind === "folder") {
        const dto = await api.renameFileFolder(workspaceId, id, name);
        const mapped = mapFolderDto(dto);
        setFolders((prev) => prev.map((f) => (f.id === id ? mapped : f)));
      } else {
        const dto = await api.updateFile(workspaceId, id, { name });
        const mapped = mapFileDto(dto);
        setFiles((prev) => prev.map((f) => (f.id === id ? mapped : f)));
      }
      setAnnouncement(`Renamed to ${name}.`);
      return undefined;
    } catch (err) {
      return errorMessage(err, "Rename failed.");
    }
  }

  async function handleMove(
    entryKind: "folder" | "file",
    id: string,
    targetFolderId: string | null,
  ): Promise<string | undefined> {
    if (!workspaceId) return "Workspace not loaded.";
    if (entryKind === "folder" && targetFolderId !== null) {
      if (isFolderDescendantOrSelf(folders, targetFolderId, id)) {
        return "A folder cannot be moved into itself or one of its subfolders.";
      }
    }
    setActionError(null);
    try {
      if (entryKind === "folder") {
        const dto = await api.moveFileFolder(workspaceId, id, targetFolderId);
        const mapped = mapFolderDto(dto);
        setFolders((prev) => prev.map((f) => (f.id === id ? mapped : f)));
      } else {
        const dto = await api.updateFile(workspaceId, id, { folder_id: targetFolderId });
        const mapped = mapFileDto(dto);
        setFiles((prev) => prev.map((f) => (f.id === id ? mapped : f)));
      }
      const destName = targetFolderId
        ? (folders.find((f) => f.id === targetFolderId)?.name ?? "folder")
        : "All files";
      setAnnouncement(`Moved into ${destName}.`);
      return undefined;
    } catch (err) {
      const msg = errorMessage(err, "Could not move item.");
      setActionError(msg);
      return msg;
    }
  }

  async function handleToggleFavoriteFile(file: ExplorerFile) {
    setMenu(null);
    setActionError(null);
    const wasFavorite = Boolean(file.favorite);
    const err = await toggleFavoriteFile(file.id);
    if (err) {
      setActionError(err);
      return;
    }
    setAnnouncement(
      wasFavorite ? `Removed “${file.name}” from favorites.` : `Added “${file.name}” to favorites.`,
    );
  }

  async function handleArchiveFile(file: ExplorerFile) {
    setMenu(null);
    setActionError(null);
    const err = await archiveFile(file.id);
    if (err) {
      setActionError(err);
      return;
    }
    if (activePreviewId === file.id) closePreview();
    setAnnouncement(`Archived “${file.name}”.`);
  }

  async function handleDelete(
    entryKind: "folder" | "file",
    id: string,
  ): Promise<string | undefined> {
    if (!workspaceId) return "Workspace not loaded.";
    try {
      if (entryKind === "folder") {
        const outcome = await api.deleteFileFolder(workspaceId, id);
        const delFolders = new Set(outcome.deleted_folder_ids);
        const trashedIds = new Set(outcome.trashed_file_ids);
        setFolders((prev) => prev.filter((f) => !delFolders.has(f.id)));
        setFiles((prev) => prev.filter((f) => !trashedIds.has(f.id)));
        setShares((prev) => prev.filter((s) => !delFolders.has(s.folder_id)));
        if (parentId && delFolders.has(parentId)) {
          openFolder(null);
        }
        if (outcome.trashed_file_ids.length > 0) {
          void refreshSnapshot();
        }
        setAnnouncement(
          outcome.trashed_file_ids.length > 0
            ? "Folder deleted and contained files moved to Trash."
            : "Folder deleted.",
        );
      } else {
        const err = await trashFile(id);
        if (err) return err;
        if (activePreviewId === id) closePreview();
        setAnnouncement("Moved to Trash.");
      }
      return undefined;
    } catch (err) {
      return errorMessage(err, "Delete failed.");
    }
  }

  async function handleDownloadFile(file: ExplorerFile) {
    if (!workspaceId) return;
    try {
      const blob = await api.fetchFileContent(workspaceId, file.id, true);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(errorMessage(err, "Could not download file."));
    }
  }

  function canDropIntoFolder(targetFolderId: string | null, payload: DragPayload | null): boolean {
    if (!payload) return false;
    if (payload.kind === "file") {
      const file = files.find((f) => f.id === payload.id);
      return Boolean(file && file.parentId !== targetFolderId);
    }
    const folder = folders.find((f) => f.id === payload.id);
    if (!folder || folder.parentId === targetFolderId) return false;
    if (targetFolderId !== null && isFolderDescendantOrSelf(folders, targetFolderId, folder.id)) {
      return false;
    }
    return true;
  }

  function folderDropHandlers(targetFolderId: string | null, dropKey: string) {
    return {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        const osFiles = hasOsFiles(e.dataTransfer);
        const internal = draggingEntry;
        if (osFiles || canDropIntoFolder(targetFolderId, internal)) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = osFiles ? "copy" : "move";
          if (dropTarget !== dropKey) setDropTarget(dropKey);
        }
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget((cur) => (cur === dropKey ? null : cur));
        }
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        workspaceDragDepthRef.current = 0;
        setDropTarget(null);

        if (hasOsFiles(e.dataTransfer)) {
          const droppedFiles = Array.from(e.dataTransfer.files);
          void uploadRawFiles(droppedFiles, targetFolderId);
          return;
        }
        const payload = readInternalDrag(e.dataTransfer, draggingEntry);
        setDraggingEntry(null);
        if (payload && canDropIntoFolder(targetFolderId, payload)) {
          void handleMove(payload.kind, payload.id, targetFolderId);
        }
      },
    };
  }

  function startEntryDrag(e: DragEvent<HTMLElement>, payload: DragPayload) {
    setDraggingEntry(payload);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
    e.dataTransfer.setData("text/plain", payload.id);
  }

  function endEntryDrag() {
    setDraggingEntry(null);
    setDropTarget(null);
    workspaceDragDepthRef.current = 0;
  }

  function openEntryMenu(
    event: ReactMouseEvent<HTMLElement>,
    entryKind: "folder" | "file",
    id: string,
    name: string,
  ) {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ entryKind, id, name, anchor: event.currentTarget });
  }

  async function handleCreateShare(
    targetFolderId: string,
    input: CreateFolderShareInput,
  ): Promise<FolderShareDto | string> {
    if (!workspaceId) return "Workspace not loaded.";
    try {
      const created = await api.createFolderShare(workspaceId, targetFolderId, input);
      setShares((prev) => [created, ...prev]);
      return created;
    } catch (err) {
      return errorMessage(err, "Could not create magic link.");
    }
  }

  async function handleUpdateShare(
    shareId: string,
    input: UpdateFolderShareInput,
  ): Promise<string | undefined> {
    if (!workspaceId) return "Workspace not loaded.";
    try {
      const updated = await api.updateFolderShare(workspaceId, shareId, input);
      setShares((prev) => prev.map((s) => (s.id === shareId ? updated : s)));
      return undefined;
    } catch (err) {
      return errorMessage(err, "Could not update magic link.");
    }
  }

  async function handleRevokeShare(shareId: string): Promise<string | undefined> {
    if (!workspaceId) return "Workspace not loaded.";
    try {
      await api.revokeFolderShare(workspaceId, shareId);
      setShares((prev) => prev.filter((s) => s.id !== shareId));
      return undefined;
    } catch (err) {
      return errorMessage(err, "Could not revoke magic link.");
    }
  }

  if (authStatus === "unauthenticated") {
    return <Navigate to="/login?from=%2Ffiles" replace />;
  }

  const menuTargetFile =
    menu?.entryKind === "file" ? decoratedFiles.find((f) => f.id === menu.id) : undefined;
  const menuTargetFolder =
    menu?.entryKind === "folder" ? folders.find((f) => f.id === menu.id) : undefined;

  return (
    <Page className="files-page max-w-none">
      {/* Drag-and-drop upload surface; keyboard users use Upload file & action menus. */}
      {/* eslint-disable jsx-a11y/no-static-element-interactions, jsx-a11y/no-noninteractive-element-interactions */}
      <div
        className="files-drop-shell"
        data-drop-active={dropTarget === "__workspace__"}
        onDragEnter={(e) => {
          if (!hasOsFiles(e.dataTransfer)) return;
          workspaceDragDepthRef.current += 1;
          setDropTarget("__workspace__");
        }}
        onDragOver={(e) => {
          if (!hasOsFiles(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => {
          if (workspaceDragDepthRef.current > 0) {
            workspaceDragDepthRef.current -= 1;
            if (workspaceDragDepthRef.current === 0) {
              setDropTarget((cur) => (cur === "__workspace__" ? null : cur));
            }
          }
        }}
        onDrop={(e) => {
          workspaceDragDepthRef.current = 0;
          setDropTarget(null);
          if (!hasOsFiles(e.dataTransfer)) return;
          e.preventDefault();
          const dropped = Array.from(e.dataTransfer.files);
          void uploadRawFiles(dropped, parentId);
        }}
      >
        <PageHeader
          title="Files"
          description="Upload, organize with drag and drop, attach notes, and share folders with magic links."
          badge={
            uploadingCount > 0 ? (
              <Badge tone="accent">
                Uploading {uploadingCount} {uploadingCount === 1 ? "file" : "files"}…
              </Badge>
            ) : undefined
          }
          actions={
            <>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                className="sr-only"
                aria-label="Upload files"
                onChange={(event) => void handleUploadInput(event)}
              />
              {currentFolder && (
                <Button
                  variant="secondary"
                  onClick={() => setModal({ kind: "share", folder: currentFolder })}
                >
                  <Share2 aria-hidden size={15} /> Share folder
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={loadStatus !== "ready"}
                onClick={startInlineFolder}
              >
                <FolderPlus aria-hidden size={16} /> New folder
              </Button>
              <Button
                variant="primary"
                disabled={loadStatus !== "ready"}
                onClick={() => uploadInputRef.current?.click()}
              >
                <Upload aria-hidden size={15} /> Upload file
              </Button>
            </>
          }
        />

        {actionError && (
          <div className="files-banner-error" role="alert">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)}>
              Dismiss
            </button>
          </div>
        )}

        {dropTarget === "__workspace__" && (
          <div className="files-drop-banner" aria-live="polite">
            <Upload size={16} aria-hidden />
            <span>
              Drop files to upload to{" "}
              <strong>{currentFolder ? currentFolder.name : "All files"}</strong>
            </span>
          </div>
        )}

        <div className="files-toolbar">
          <nav aria-label="File location" className="files-location">
            <ol>
              <li
                className="files-crumb-drop"
                data-drop-target={dropTarget === "__crumb_root__"}
                {...folderDropHandlers(null, "__crumb_root__")}
              >
                <FolderOpen aria-hidden size={16} />
                {currentFolder ? (
                  <button type="button" onClick={() => openFolder(null)}>
                    All files
                  </button>
                ) : (
                  <span ref={currentLocation} tabIndex={-1} aria-current="location">
                    All files
                  </span>
                )}
              </li>
              {trail.map((folder) => (
                <li
                  key={folder.id}
                  className="files-crumb-drop"
                  data-drop-target={dropTarget === `crumb:${folder.id}`}
                  {...folderDropHandlers(folder.id, `crumb:${folder.id}`)}
                >
                  <ChevronRight aria-hidden size={13} />
                  {folder.id === parentId ? (
                    <span ref={currentLocation} tabIndex={-1} aria-current="location">
                      {folder.name}
                    </span>
                  ) : (
                    <button type="button" onClick={() => openFolder(folder.id)}>
                      {folder.name}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </nav>

          <div className="files-controls">
            <label className="files-control files-search">
              <Search aria-hidden size={15} />
              <span className="sr-only">Search this folder</span>
              <input
                type="search"
                placeholder="Search this folder…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <label className="files-control files-select">
              <span className="sr-only">File type</span>
              <select value={type} onChange={(event) => setType(event.target.value)}>
                <option value="all">All types</option>
                {Object.entries(fileTypeLabels).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden size={13} />
            </label>
            <label className="files-control files-select files-sort">
              <ArrowDownUp aria-hidden size={14} />
              <span className="sr-only">Sort files</span>
              <select value={sort} onChange={(event) => setSort(event.target.value as SortOrder)}>
                <option value="name">Name</option>
                <option value="newest">Newest</option>
                <option value="size">Largest</option>
              </select>
              <ChevronDown aria-hidden size={13} />
            </label>
            <div className="files-view" role="group" aria-label="File view">
              <button
                type="button"
                aria-label="Grid view"
                title="Grid view"
                aria-pressed={view === "grid"}
                onClick={() => setView("grid")}
              >
                <LayoutGrid aria-hidden size={16} />
              </button>
              <button
                type="button"
                aria-label="List view"
                title="List view"
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
              >
                <List aria-hidden size={17} />
              </button>
            </div>
          </div>
        </div>

        <div className="files-quick-strip">
          <div className="files-type-chips" role="group" aria-label="Quick file type filters">
            {(["all", ...Object.keys(fileTypeLabels)] as Array<"all" | FileKind>).map((kind) => {
              const count = kindCounts[kind] ?? 0;
              if (kind !== "all" && count === 0) return null;
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={type === kind}
                  className="files-type-chip"
                  data-active={type === kind}
                  onClick={() => setType(kind)}
                >
                  <span>{kind === "all" ? "All" : fileTypeLabels[kind]}</span>
                  <span className="files-chip-count">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="files-storage-pill">
            <HardDrive size={13} aria-hidden />
            <span>
              {formatFileSize(storageSummary.totalBytes)} · {storageSummary.count}{" "}
              {storageSummary.count === 1 ? "file" : "files"}
            </span>
          </div>
        </div>

        {authStatus === "loading" || loadStatus === "loading" ? (
          <EmptyState icon={<HardDrive aria-hidden size={20} />} title="Loading workspace files…">
            Syncing folders and files from Workspace API.
          </EmptyState>
        ) : loadStatus === "error" ? (
          <EmptyState icon={<HardDrive aria-hidden size={20} />} title="Could not load files">
            <p>{loadError ?? "Workspace API is unreachable."}</p>
            <Button variant="primary" onClick={retryLoad}>
              Retry
            </Button>
          </EmptyState>
        ) : (
          <>
            {view === "grid" && (visibleFolders.length > 0 || creatingFolder) && (
              <section className="files-section" aria-labelledby="file-folders-title">
                <h2 id="file-folders-title">
                  Folders <span>{visibleFolders.length}</span>
                </h2>
                <ul className="files-folder-grid">
                  {creatingFolder && (
                    <li className="files-folder-shell files-folder-draft">
                      <form
                        className="files-folder-draft-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void submitInlineFolder();
                        }}
                      >
                        <span className="files-folder-icon">
                          <FileIcon kind="folder" size={20} />
                        </span>
                        <div className="files-folder-draft-fields">
                          <input
                            ref={inlineFolderInputRef}
                            type="text"
                            aria-label="New folder name"
                            aria-invalid={Boolean(newFolderError)}
                            maxLength={120}
                            value={newFolderName}
                            disabled={creatingFolderBusy}
                            onChange={(event) => {
                              setNewFolderName(event.target.value);
                              setNewFolderError("");
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                cancelInlineFolder();
                              }
                            }}
                          />
                          {newFolderError && (
                            <p role="alert" className="files-inline-error">
                              {newFolderError}
                            </p>
                          )}
                        </div>
                        <div className="files-inline-actions">
                          <IconButton
                            type="submit"
                            label="Create folder"
                            className="size-7 text-accent"
                            disabled={creatingFolderBusy}
                          >
                            <Check size={15} aria-hidden />
                          </IconButton>
                          <IconButton
                            label="Cancel"
                            className="size-7"
                            disabled={creatingFolderBusy}
                            onClick={cancelInlineFolder}
                          >
                            <X size={15} aria-hidden />
                          </IconButton>
                        </div>
                      </form>
                    </li>
                  )}
                  {visibleFolders.map((folder) => {
                    const itemCount =
                      folders.filter((f) => f.parentId === folder.id).length +
                      files.filter((f) => f.parentId === folder.id).length;
                    const folderShares = sharesByFolder.get(folder.id) ?? [];
                    const dropKey = `folder:${folder.id}`;
                    return (
                      <li
                        key={folder.id}
                        className="files-folder-shell"
                        data-drop-target={dropTarget === dropKey}
                        draggable
                        onDragStart={(e) => startEntryDrag(e, { kind: "folder", id: folder.id })}
                        onDragEnd={endEntryDrag}
                        onContextMenu={(e) => openEntryMenu(e, "folder", folder.id, folder.name)}
                        {...folderDropHandlers(folder.id, dropKey)}
                      >
                        <button
                          type="button"
                          className="files-folder-card"
                          onClick={() => openFolder(folder.id)}
                        >
                          <span className="files-folder-icon">
                            <FileIcon kind="folder" size={20} />
                          </span>
                          <span className="files-folder-label">
                            <strong className="truncate">{folder.name}</strong>
                            <small>
                              {itemCount} {itemCount === 1 ? "item" : "items"}
                            </small>
                          </span>
                        </button>

                        <div className="files-folder-actions">
                          {folderShares.length > 0 && (
                            <button
                              type="button"
                              className="files-share-pill"
                              title="Manage folder magic links"
                              aria-label={`Shared links for ${folder.name}`}
                              onClick={() => setModal({ kind: "share", folder })}
                            >
                              {folderShares.some((s) => s.has_password) ? (
                                <Lock size={11} aria-hidden />
                              ) : (
                                <Globe size={11} aria-hidden />
                              )}
                              <span>Shared</span>
                            </button>
                          )}
                          <IconButton
                            label={`Actions for ${folder.name}`}
                            className="size-7"
                            aria-haspopup="menu"
                            aria-expanded={menu?.entryKind === "folder" && menu.id === folder.id}
                            onClick={(e) => openEntryMenu(e, "folder", folder.id, folder.name)}
                          >
                            <MoreHorizontal size={15} aria-hidden />
                          </IconButton>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {visibleFiles.length > 0 ||
            (view === "list" && (visibleFolders.length > 0 || creatingFolder)) ? (
              <section className="files-section" aria-labelledby="file-items-title">
                <h2 id="file-items-title">
                  {view === "list" ? "Items" : "Files"}
                  <span>{visibleFiles.length + (view === "list" ? visibleFolders.length : 0)}</span>
                </h2>
                {view === "grid" ? (
                  <ul className="files-card-grid">
                    {visibleFiles.map((file) => {
                      const noteCount = file.linkedNoteIds.length + file.attachedNotes.length;
                      return (
                        <li
                          key={file.id}
                          className="files-card"
                          draggable
                          onDragStart={(e) => startEntryDrag(e, { kind: "file", id: file.id })}
                          onDragEnd={endEntryDrag}
                          onContextMenu={(e) => openEntryMenu(e, "file", file.id, file.name)}
                        >
                          <div className="files-thumbnail" data-kind={file.kind} aria-hidden="true">
                            <FileVisual file={file} thumbnail />
                            <span className="files-ext-badge">{fileExtensionLabel(file.name)}</span>
                          </div>
                          <div className="files-card-details">
                            <FileIcon kind={file.kind} size={17} />
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                className="files-open-entry"
                                aria-haspopup="dialog"
                                onClick={() => setPreviewId(file.id)}
                              >
                                <span className="truncate" title={file.name}>
                                  {file.name}
                                </span>
                              </button>
                              <div className="files-card-meta-row">
                                <p>
                                  {formatFileSize(file.size)} · {formatModified(file.modified)}
                                </p>
                                {noteCount > 0 && (
                                  <span
                                    className="files-note-indicator"
                                    title={`${noteCount} notes`}
                                  >
                                    <FileText size={11} aria-hidden /> {noteCount}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="files-inline-actions shrink-0">
                              <IconButton
                                label={
                                  file.favorite
                                    ? `Remove ${file.name} from favorites`
                                    : `Add ${file.name} to favorites`
                                }
                                aria-pressed={Boolean(file.favorite)}
                                className="files-card-menu-btn size-7"
                                onClick={() => void handleToggleFavoriteFile(file)}
                              >
                                <Star
                                  size={14}
                                  aria-hidden
                                  className={
                                    file.favorite ? "fill-current text-warning" : undefined
                                  }
                                />
                              </IconButton>
                              <IconButton
                                label={`Actions for ${file.name}`}
                                className="files-card-menu-btn size-7"
                                aria-haspopup="menu"
                                aria-expanded={menu?.entryKind === "file" && menu.id === file.id}
                                onClick={(e) => openEntryMenu(e, "file", file.id, file.name)}
                              >
                                <MoreHorizontal size={15} aria-hidden />
                              </IconButton>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="files-table-frame">
                    <table className="files-table" aria-label="Items in this folder">
                      <thead>
                        <tr>
                          <th scope="col">Name</th>
                          <th scope="col">Type</th>
                          <th scope="col">Size</th>
                          <th scope="col">Modified</th>
                          <th scope="col" className="files-table-actions-col">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {creatingFolder && (
                          <tr className="files-table-draft-row">
                            <td colSpan={4}>
                              <form
                                id="files-inline-folder-form"
                                className="files-table-draft-form"
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  void submitInlineFolder();
                                }}
                              >
                                <FileIcon kind="folder" />
                                <input
                                  ref={inlineFolderInputRef}
                                  type="text"
                                  aria-label="New folder name"
                                  aria-invalid={Boolean(newFolderError)}
                                  maxLength={120}
                                  value={newFolderName}
                                  disabled={creatingFolderBusy}
                                  onChange={(event) => {
                                    setNewFolderName(event.target.value);
                                    setNewFolderError("");
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === "Escape") {
                                      event.preventDefault();
                                      cancelInlineFolder();
                                    }
                                  }}
                                />
                                {newFolderError && (
                                  <span role="alert" className="files-inline-error">
                                    {newFolderError}
                                  </span>
                                )}
                              </form>
                            </td>
                            <td className="files-table-actions-cell">
                              <div className="files-inline-actions justify-end">
                                <IconButton
                                  type="submit"
                                  form="files-inline-folder-form"
                                  label="Create folder"
                                  className="size-7 text-accent"
                                  disabled={creatingFolderBusy}
                                >
                                  <Check size={15} aria-hidden />
                                </IconButton>
                                <IconButton
                                  label="Cancel"
                                  className="size-7"
                                  disabled={creatingFolderBusy}
                                  onClick={cancelInlineFolder}
                                >
                                  <X size={15} aria-hidden />
                                </IconButton>
                              </div>
                            </td>
                          </tr>
                        )}
                        {visibleFolders.map((folder) => {
                          const folderShares = sharesByFolder.get(folder.id) ?? [];
                          const dropKey = `row-folder:${folder.id}`;
                          return (
                            <tr
                              key={folder.id}
                              data-drop-target={dropTarget === dropKey}
                              draggable
                              onDragStart={(e) =>
                                startEntryDrag(e, { kind: "folder", id: folder.id })
                              }
                              onDragEnd={endEntryDrag}
                              onContextMenu={(e) =>
                                openEntryMenu(e, "folder", folder.id, folder.name)
                              }
                              {...folderDropHandlers(folder.id, dropKey)}
                            >
                              <td>
                                <div className="files-table-name">
                                  <button
                                    type="button"
                                    className="files-open-folder"
                                    onClick={() => openFolder(folder.id)}
                                  >
                                    <FileIcon kind="folder" />
                                    <span className="truncate" title={folder.name}>
                                      {folder.name}
                                    </span>
                                  </button>
                                  {folderShares.length > 0 && (
                                    <Badge
                                      tone={
                                        folderShares.some((s) => s.has_password)
                                          ? "warning"
                                          : "accent"
                                      }
                                    >
                                      Shared
                                    </Badge>
                                  )}
                                </div>
                              </td>
                              <td>Folder</td>
                              <td>—</td>
                              <td>
                                <time dateTime={folder.modified}>
                                  {formatModified(folder.modified)}
                                </time>
                              </td>
                              <td className="files-table-actions-cell">
                                <IconButton
                                  label={`Actions for ${folder.name}`}
                                  className="size-7"
                                  aria-haspopup="menu"
                                  onClick={(e) =>
                                    openEntryMenu(e, "folder", folder.id, folder.name)
                                  }
                                >
                                  <MoreHorizontal size={15} aria-hidden />
                                </IconButton>
                              </td>
                            </tr>
                          );
                        })}
                        {visibleFiles.map((file) => (
                          <tr
                            key={file.id}
                            draggable
                            onDragStart={(e) => startEntryDrag(e, { kind: "file", id: file.id })}
                            onDragEnd={endEntryDrag}
                            onContextMenu={(e) => openEntryMenu(e, "file", file.id, file.name)}
                          >
                            <td>
                              <div className="files-table-name">
                                <FileIcon kind={file.kind} />
                                <button
                                  type="button"
                                  className="files-open-entry"
                                  aria-haspopup="dialog"
                                  onClick={() => setPreviewId(file.id)}
                                >
                                  <span className="truncate" title={file.name}>
                                    {file.name}
                                  </span>
                                </button>
                              </div>
                            </td>
                            <td>{fileTypeLabels[file.kind]}</td>
                            <td>{formatFileSize(file.size)}</td>
                            <td>
                              <time dateTime={file.modified}>{formatModified(file.modified)}</time>
                            </td>
                            <td className="files-table-actions-cell">
                              <div className="files-inline-actions justify-end">
                                <IconButton
                                  label={
                                    file.favorite
                                      ? `Remove ${file.name} from favorites`
                                      : `Add ${file.name} to favorites`
                                  }
                                  aria-pressed={Boolean(file.favorite)}
                                  className="size-7"
                                  onClick={() => void handleToggleFavoriteFile(file)}
                                >
                                  <Star
                                    size={14}
                                    aria-hidden
                                    className={
                                      file.favorite ? "fill-current text-warning" : undefined
                                    }
                                  />
                                </IconButton>
                                <IconButton
                                  label={`Actions for ${file.name}`}
                                  className="size-7"
                                  aria-haspopup="menu"
                                  onClick={(e) => openEntryMenu(e, "file", file.id, file.name)}
                                >
                                  <MoreHorizontal size={15} aria-hidden />
                                </IconButton>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : !creatingFolder && (visibleFolders.length === 0 || type !== "all") ? (
              <EmptyState
                icon={<FolderOpen aria-hidden size={20} />}
                title={query || type !== "all" ? "No matching files" : "This folder is empty"}
              >
                {query || type !== "all"
                  ? "Try a different name or file type."
                  : "Create a folder, click Upload file, or drag and drop files anywhere here."}
              </EmptyState>
            ) : null}
          </>
        )}

        <p role="status" className="sr-only">
          {announcement}
        </p>

        {menu && (
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${menu.name}`}
            className="files-context-menu"
            style={{
              top: `${Math.min(
                window.innerHeight - 220,
                menu.anchor.getBoundingClientRect().bottom + 6,
              )}px`,
              left: `${Math.min(
                window.innerWidth - 208,
                Math.max(12, menu.anchor.getBoundingClientRect().right - 196),
              )}px`,
            }}
          >
            {menu.entryKind === "folder" && menuTargetFolder && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    setModal({ kind: "share", folder: menuTargetFolder });
                  }}
                >
                  <Link2 size={14} aria-hidden /> Share magic link…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    setModal({
                      kind: "rename",
                      entryKind: "folder",
                      id: menuTargetFolder.id,
                      name: menuTargetFolder.name,
                    });
                  }}
                >
                  <Pencil size={14} aria-hidden /> Rename…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    setModal({
                      kind: "move",
                      entryKind: "folder",
                      id: menuTargetFolder.id,
                      name: menuTargetFolder.name,
                      parentId: menuTargetFolder.parentId,
                    });
                  }}
                >
                  <FolderInput size={14} aria-hidden /> Move to…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="files-menu-danger"
                  onClick={() => {
                    const count =
                      folders.filter((f) => f.parentId === menuTargetFolder.id).length +
                      files.filter((f) => f.parentId === menuTargetFolder.id).length;
                    setMenu(null);
                    setModal({
                      kind: "delete",
                      entryKind: "folder",
                      id: menuTargetFolder.id,
                      name: menuTargetFolder.name,
                      itemCount: count,
                    });
                  }}
                >
                  <Trash2 size={14} aria-hidden /> Delete…
                </button>
              </>
            )}

            {menu.entryKind === "file" && menuTargetFile && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    void handleDownloadFile(menuTargetFile);
                  }}
                >
                  <Download size={14} aria-hidden /> Download
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    setModal({
                      kind: "rename",
                      entryKind: "file",
                      id: menuTargetFile.id,
                      name: menuTargetFile.name,
                    });
                  }}
                >
                  <Pencil size={14} aria-hidden /> Rename…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    setModal({
                      kind: "move",
                      entryKind: "file",
                      id: menuTargetFile.id,
                      name: menuTargetFile.name,
                      parentId: menuTargetFile.parentId,
                    });
                  }}
                >
                  <FolderInput size={14} aria-hidden /> Move to…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleToggleFavoriteFile(menuTargetFile)}
                >
                  <Star
                    size={14}
                    aria-hidden
                    className={menuTargetFile.favorite ? "fill-current text-warning" : undefined}
                  />{" "}
                  {menuTargetFile.favorite ? "Remove from favorites" : "Add to favorites"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleArchiveFile(menuTargetFile)}
                >
                  <Archive size={14} aria-hidden /> Archive
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="files-menu-danger"
                  onClick={() => {
                    setMenu(null);
                    setModal({
                      kind: "delete",
                      entryKind: "file",
                      id: menuTargetFile.id,
                      name: menuTargetFile.name,
                    });
                  }}
                >
                  <Trash2 size={14} aria-hidden /> Delete…
                </button>
              </>
            )}
          </div>
        )}

        {previewFile && workspaceId && (
          <FileViewerModal
            file={previewFile}
            files={visibleFiles}
            location={location}
            workspaceNotes={workspaceNotes}
            onOpenWorkspaceNote={selectNote}
            onToggleFavorite={() => handleToggleFavoriteFile(previewFile)}
            loadContent={(fileId, download) => api.fetchFileContent(workspaceId, fileId, download)}
            onToggleLinkedNote={async (noteId) => {
              const previous = previewFile.linkedNoteIds;
              const optimistic = previous.includes(noteId)
                ? previous.filter((id) => id !== noteId)
                : [noteId, ...previous];
              setFiles((prev) =>
                prev.map((f) =>
                  f.id === previewFile.id ? { ...f, linkedNoteIds: optimistic } : f,
                ),
              );
              try {
                const linked = await api.toggleFileNoteLink(workspaceId, previewFile.id, noteId);
                setFiles((prev) =>
                  prev.map((f) => (f.id === previewFile.id ? { ...f, linkedNoteIds: linked } : f)),
                );
              } catch (err) {
                setFiles((prev) =>
                  prev.map((f) =>
                    f.id === previewFile.id ? { ...f, linkedNoteIds: previous } : f,
                  ),
                );
                setActionError(errorMessage(err, "Could not update note link."));
              }
            }}
            onAddAttachedNote={async (draft) => {
              const created = await api.addFileAttachedNote(workspaceId, previewFile.id, draft);
              setFiles((prev) =>
                prev.map((f) =>
                  f.id === previewFile.id
                    ? { ...f, attachedNotes: [created, ...f.attachedNotes] }
                    : f,
                ),
              );
            }}
            onDeleteAttachedNote={async (noteId) => {
              await api.deleteFileAttachedNote(workspaceId, previewFile.id, noteId);
              setFiles((prev) =>
                prev.map((f) =>
                  f.id === previewFile.id
                    ? { ...f, attachedNotes: f.attachedNotes.filter((n) => n.id !== noteId) }
                    : f,
                ),
              );
            }}
            onSelectFile={(next) => setPreviewId(next.id)}
            onClose={closePreview}
          />
        )}

        {modal?.kind === "rename" && (
          <RenameEntryDialog
            kind={modal.entryKind}
            initialName={modal.name}
            onRename={(next) => handleRename(modal.entryKind, modal.id, next)}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === "move" && (
          <MoveEntryDialog
            entryKind={modal.entryKind}
            entryId={modal.id}
            entryName={modal.name}
            currentParentId={modal.parentId}
            folders={folders}
            onMove={(targetId) => handleMove(modal.entryKind, modal.id, targetId)}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === "delete" && (
          <DeleteEntryDialog
            kind={modal.entryKind}
            name={modal.name}
            itemCount={modal.itemCount}
            onConfirm={() => handleDelete(modal.entryKind, modal.id)}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === "share" && (
          <ShareFolderDialog
            folder={modal.folder}
            shares={sharesByFolder.get(modal.folder.id) ?? []}
            onCreateShare={(input) => handleCreateShare(modal.folder.id, input)}
            onUpdateShare={handleUpdateShare}
            onRevokeShare={handleRevokeShare}
            onClose={() => setModal(null)}
          />
        )}
      </div>
      {/* eslint-enable jsx-a11y/no-static-element-interactions, jsx-a11y/no-noninteractive-element-interactions */}
    </Page>
  );
}
