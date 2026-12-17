import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  WorkspaceApiError,
  type FileAssetDto,
  type FilesSnapshotDto,
  type FolderShareDto,
} from "@workspace-app/sdk";
import { useAuth } from "../../app/auth/AuthProvider";
import { mapFileDto, mapFolderDto, type ExplorerFile, type ExplorerFolder } from "./file-types";

export interface ArchivedFileItem {
  item: ExplorerFile;
  archivedAt: string;
}

export interface TrashedFileItem {
  item: ExplorerFile;
  trashedAt: string;
}

export interface FilesWorkspaceValue {
  status: "idle" | "loading" | "ready" | "error";
  loadError: string | null;
  actionError: string | null;
  clearActionError: () => void;
  folders: ExplorerFolder[];
  files: ExplorerFile[];
  archivedFiles: ArchivedFileItem[];
  trashedFiles: TrashedFileItem[];
  shares: FolderShareDto[];
  setFolders: Dispatch<SetStateAction<ExplorerFolder[]>>;
  setFiles: Dispatch<SetStateAction<ExplorerFile[]>>;
  setShares: Dispatch<SetStateAction<FolderShareDto[]>>;
  retryLoad: () => void;
  refreshSnapshot: () => Promise<void>;
  archiveFile: (id: string) => Promise<string | null>;
  unarchiveFile: (id: string) => Promise<string | null>;
  trashFile: (id: string) => Promise<string | null>;
  restoreFile: (id: string) => Promise<string | null>;
  permanentlyDeleteFile: (id: string) => Promise<string | null>;
  emptyTrashedFiles: () => Promise<string | null>;
  toggleFavoriteFile: (id: string) => Promise<string | null>;
}

const FilesContext = createContext<FilesWorkspaceValue | null>(null);

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof WorkspaceApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function toArchivedEntry(dto: FileAssetDto): ArchivedFileItem {
  return {
    item: mapFileDto(dto),
    archivedAt: dto.archived_at ?? dto.updated_at,
  };
}

function toTrashedEntry(dto: FileAssetDto): TrashedFileItem {
  return {
    item: mapFileDto(dto),
    trashedAt: dto.deleted_at ?? dto.updated_at,
  };
}

function mapSnapshot(snap: FilesSnapshotDto) {
  return {
    folders: snap.folders.map(mapFolderDto),
    files: snap.files.map(mapFileDto),
    archivedFiles: snap.archived_files.map(toArchivedEntry),
    trashedFiles: snap.trashed_files.map(toTrashedEntry),
    shares: snap.shares,
  };
}

export function FilesWorkspace({ children }: { children: ReactNode }) {
  const { api, status: authStatus, workspace } = useAuth();
  const workspaceId = authStatus === "authenticated" ? (workspace?.id ?? null) : null;

  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [folders, setFolders] = useState<ExplorerFolder[]>([]);
  const [files, setFiles] = useState<ExplorerFile[]>([]);
  const [archivedFiles, setArchivedFiles] = useState<ArchivedFileItem[]>([]);
  const [trashedFiles, setTrashedFiles] = useState<TrashedFileItem[]>([]);
  const [shares, setShares] = useState<FolderShareDto[]>([]);
  const [reloadNonce, setReloadNonce] = useState(0);

  const workspaceIdRef = useRef<string | null>(workspaceId);
  const filesRef = useRef<ExplorerFile[]>(files);
  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const applySnapshot = useCallback((snap: FilesSnapshotDto) => {
    const mapped = mapSnapshot(snap);
    setFolders(mapped.folders);
    setFiles(mapped.files);
    setArchivedFiles(mapped.archivedFiles);
    setTrashedFiles(mapped.trashedFiles);
    setShares(mapped.shares);
    setLoadError(null);
    setLoadStatus("ready");
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void api
      .getFilesSnapshot(workspaceId)
      .then((snap) => {
        if (cancelled) return;
        applySnapshot(snap);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(errorMessage(err, "Could not load workspace files."));
        setLoadStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [api, applySnapshot, reloadNonce, workspaceId]);

  const retryLoad = useCallback(() => {
    if (!workspaceIdRef.current) return;
    setLoadStatus("loading");
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  const refreshSnapshot = useCallback(async () => {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    try {
      const snap = await api.getFilesSnapshot(wsId);
      if (workspaceIdRef.current !== wsId) return;
      applySnapshot(snap);
    } catch (err) {
      setLoadError(errorMessage(err, "Could not load workspace files."));
      setLoadStatus("error");
    }
  }, [api, applySnapshot]);

  const clearActionError = useCallback(() => setActionError(null), []);

  const archiveFile = useCallback(
    async (id: string): Promise<string | null> => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return null;
      setActionError(null);
      try {
        const dto = await api.archiveFile(wsId, id);
        if (workspaceIdRef.current !== wsId) return null;
        const entry = toArchivedEntry(dto);
        setFiles((prev) => prev.filter((item) => item.id !== id));
        setArchivedFiles((prev) => [entry, ...prev.filter((item) => item.item.id !== id)]);
        return null;
      } catch (err) {
        const msg = errorMessage(err, "Could not archive file.");
        setActionError(msg);
        return msg;
      }
    },
    [api],
  );

  const unarchiveFile = useCallback(
    async (id: string): Promise<string | null> => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return null;
      setActionError(null);
      try {
        const dto = await api.unarchiveFile(wsId, id);
        if (workspaceIdRef.current !== wsId) return null;
        const restored = mapFileDto(dto);
        setArchivedFiles((prev) => prev.filter((entry) => entry.item.id !== id));
        setFiles((prev) => [restored, ...prev.filter((item) => item.id !== id)]);
        return null;
      } catch (err) {
        const msg = errorMessage(err, "Could not restore archived file.");
        setActionError(msg);
        return msg;
      }
    },
    [api],
  );

  const trashFile = useCallback(
    async (id: string): Promise<string | null> => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return null;
      setActionError(null);
      try {
        const dto = await api.trashFile(wsId, id);
        if (workspaceIdRef.current !== wsId) return null;
        const entry = toTrashedEntry(dto);
        setFiles((prev) => prev.filter((item) => item.id !== id));
        setArchivedFiles((prev) => prev.filter((item) => item.item.id !== id));
        setTrashedFiles((prev) => [entry, ...prev.filter((item) => item.item.id !== id)]);
        return null;
      } catch (err) {
        const msg = errorMessage(err, "Could not move file to Trash.");
        setActionError(msg);
        return msg;
      }
    },
    [api],
  );

  const restoreFile = useCallback(
    async (id: string): Promise<string | null> => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return null;
      setActionError(null);
      try {
        const dto = await api.restoreFile(wsId, id);
        if (workspaceIdRef.current !== wsId) return null;
        const restored = mapFileDto(dto);
        setTrashedFiles((prev) => prev.filter((entry) => entry.item.id !== id));
        setArchivedFiles((prev) => prev.filter((entry) => entry.item.id !== id));
        setFiles((prev) => [restored, ...prev.filter((item) => item.id !== id)]);
        return null;
      } catch (err) {
        const msg = errorMessage(err, "Could not restore file from Trash.");
        setActionError(msg);
        return msg;
      }
    },
    [api],
  );

  const permanentlyDeleteFile = useCallback(
    async (id: string): Promise<string | null> => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return null;
      setActionError(null);
      try {
        await api.deleteFile(wsId, id);
        if (workspaceIdRef.current !== wsId) return null;
        setTrashedFiles((prev) => prev.filter((entry) => entry.item.id !== id));
        return null;
      } catch (err) {
        const msg = errorMessage(err, "Could not permanently delete file.");
        setActionError(msg);
        return msg;
      }
    },
    [api],
  );

  const emptyTrashedFiles = useCallback(async (): Promise<string | null> => {
    const wsId = workspaceIdRef.current;
    if (!wsId) return null;
    setActionError(null);
    try {
      await api.emptyFileTrash(wsId);
      if (workspaceIdRef.current !== wsId) return null;
      setTrashedFiles([]);
      return null;
    } catch (err) {
      const msg = errorMessage(err, "Could not empty trashed files.");
      setActionError(msg);
      return msg;
    }
  }, [api]);

  const toggleFavoriteFile = useCallback(
    async (id: string): Promise<string | null> => {
      const wsId = workspaceIdRef.current;
      const target = filesRef.current.find((item) => item.id === id);
      if (!wsId || !target) return null;
      const nextFavorite = !target.favorite;
      setActionError(null);
      setFiles((prev) =>
        prev.map((item) => (item.id === id ? { ...item, favorite: nextFavorite } : item)),
      );
      try {
        const updated = mapFileDto(await api.updateFile(wsId, id, { favorite: nextFavorite }));
        if (workspaceIdRef.current !== wsId) return null;
        setFiles((prev) => prev.map((item) => (item.id === id ? updated : item)));
        return null;
      } catch (err) {
        setFiles((prev) =>
          prev.map((item) => (item.id === id ? { ...item, favorite: !nextFavorite } : item)),
        );
        const msg = errorMessage(err, "Could not update favorite.");
        setActionError(msg);
        return msg;
      }
    },
    [api],
  );

  const value = useMemo<FilesWorkspaceValue>(() => {
    if (!workspaceId) {
      return {
        status: "idle",
        loadError: null,
        actionError: null,
        clearActionError,
        folders: [],
        files: [],
        archivedFiles: [],
        trashedFiles: [],
        shares: [],
        setFolders,
        setFiles,
        setShares,
        retryLoad,
        refreshSnapshot,
        archiveFile,
        unarchiveFile,
        trashFile,
        restoreFile,
        permanentlyDeleteFile,
        emptyTrashedFiles,
        toggleFavoriteFile,
      };
    }

    return {
      status: loadStatus,
      loadError,
      actionError,
      clearActionError,
      folders,
      files,
      archivedFiles,
      trashedFiles,
      shares,
      setFolders,
      setFiles,
      setShares,
      retryLoad,
      refreshSnapshot,
      archiveFile,
      unarchiveFile,
      trashFile,
      restoreFile,
      permanentlyDeleteFile,
      emptyTrashedFiles,
      toggleFavoriteFile,
    };
  }, [
    actionError,
    archiveFile,
    archivedFiles,
    clearActionError,
    emptyTrashedFiles,
    files,
    folders,
    loadError,
    loadStatus,
    permanentlyDeleteFile,
    refreshSnapshot,
    restoreFile,
    retryLoad,
    shares,
    toggleFavoriteFile,
    trashFile,
    trashedFiles,
    unarchiveFile,
    workspaceId,
  ]);

  return <FilesContext.Provider value={value}>{children}</FilesContext.Provider>;
}

export function useFilesWorkspace(): FilesWorkspaceValue {
  const ctx = useContext(FilesContext);
  if (!ctx) {
    throw new Error("useFilesWorkspace must be used inside FilesWorkspace");
  }
  return ctx;
}
