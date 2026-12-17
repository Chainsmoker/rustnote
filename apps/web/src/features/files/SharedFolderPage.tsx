import { WorkspaceApiError } from "@workspace-app/sdk";
import { Badge, Button, IconButton } from "@workspace-app/ui";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  LayoutGrid,
  List,
  Lock,
  Moon,
  Search,
  Sun,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { useTheme } from "../../app/theme/ThemeProvider";
import { EmptyState } from "../../components/Page";
import { FileViewerModal } from "./FileViewerModal";
import { FileIcon, FileVisual } from "./FileVisual";
import {
  fileExtensionLabel,
  fileTypeLabels,
  formatFileSize,
  formatModified,
  folderTrail,
  mapFolderDto,
  mapPublicFileDto,
  sortEntries,
  type ExplorerFile,
  type ExplorerFolder,
  type FileKind,
  type FileView,
  type SortOrder,
} from "./file-types";
import "./Files.css";

function grantStorageKey(token: string): string {
  return `workspace.share.grant.${token}`;
}

function readSavedGrant(token: string): string | null {
  try {
    return window.sessionStorage.getItem(grantStorageKey(token));
  } catch {
    return null;
  }
}

function writeSavedGrant(token: string, grant: string | null): void {
  try {
    if (grant) window.sessionStorage.setItem(grantStorageKey(token), grant);
    else window.sessionStorage.removeItem(grantStorageKey(token));
  } catch {
    // Session storage may be unavailable.
  }
}

/**
 * Standalone public/password-protected shared folder viewer mounted at `/share/:token`.
 * Renders outside `AppShell` and exposes only the shared folder subtree.
 */
export function SharedFolderPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { api } = useAuth();
  const { resolved, setPreference } = useTheme();

  const [grantToken, setGrantToken] = useState<string | null>(() => readSavedGrant(token));
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "unavailable"; message: string }
    | { kind: "password_required"; folderName: string; expiresAt: string | null }
    | {
        kind: "unlocked";
        rootFolder: ExplorerFolder;
        folders: ExplorerFolder[];
        files: ExplorerFile[];
        expiresAt: string | null;
      }
  >(() =>
    token ? { kind: "loading" } : { kind: "unavailable", message: "Share link not found." },
  );

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [sort, setSort] = useState<SortOrder>("name");
  const [view, setView] = useState<FileView>("grid");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const requestedThumbsRef = useRef<Set<string>>(new Set());
  const thumbUrlsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void api
      .getPublicShare(token, grantToken)
      .then((res) => {
        if (cancelled) return;
        if (res.status === "password_required") {
          writeSavedGrant(token, null);
          setGrantToken(null);
          setState({
            kind: "password_required",
            folderName: res.folder_name,
            expiresAt: res.expires_at,
          });
        } else {
          const rootFolder = mapFolderDto(res.root_folder);
          setCurrentFolderId((cur) => cur ?? rootFolder.id);
          setState({
            kind: "unlocked",
            rootFolder,
            folders: res.folders.map(mapFolderDto),
            files: res.files.map(mapPublicFileDto),
            expiresAt: res.expires_at,
          });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const message =
          err instanceof WorkspaceApiError
            ? err.status === 404
              ? "This magic link has expired or been revoked."
              : err.message
            : "Could not load shared folder.";
        setState({ kind: "unavailable", message });
      });
    return () => {
      cancelled = true;
    };
  }, [api, grantToken, token]);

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

  useEffect(() => {
    if (state.kind !== "unlocked") return;
    for (const file of state.files) {
      if (file.kind !== "image" || requestedThumbsRef.current.has(file.id)) continue;
      requestedThumbsRef.current.add(file.id);
      void api
        .fetchSharedFileContent(token, file.id, grantToken, false)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          setThumbUrls((prev) => ({ ...prev, [file.id]: url }));
        })
        .catch(() => {
          requestedThumbsRef.current.delete(file.id);
        });
    }
  }, [api, grantToken, state, token]);

  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unlocking || !password) return;
    setUnlockError("");
    setUnlocking(true);
    try {
      const res = await api.unlockPublicShare(token, password);
      if (res.status === "unlocked") {
        const nextGrant = res.grant_token ?? null;
        writeSavedGrant(token, nextGrant);
        setGrantToken(nextGrant);
        const rootFolder = mapFolderDto(res.root_folder);
        setCurrentFolderId(rootFolder.id);
        setState({
          kind: "unlocked",
          rootFolder,
          folders: res.folders.map(mapFolderDto),
          files: res.files.map(mapPublicFileDto),
          expiresAt: res.expires_at,
        });
      }
    } catch (err) {
      setUnlockError(err instanceof WorkspaceApiError ? err.message : "Incorrect password.");
    } finally {
      setUnlocking(false);
    }
  }

  const activeFolderId =
    state.kind === "unlocked"
      ? currentFolderId && state.folders.some((f) => f.id === currentFolderId)
        ? currentFolderId
        : state.rootFolder.id
      : null;

  const trail = useMemo(() => {
    if (state.kind !== "unlocked" || !activeFolderId) return [];
    return folderTrail(state.folders, activeFolderId, state.rootFolder.id);
  }, [activeFolderId, state]);

  const decoratedFiles = useMemo(() => {
    if (state.kind !== "unlocked") return [];
    return state.files.map((f) => {
      const src = thumbUrls[f.id];
      return src && f.kind === "image"
        ? { ...f, preview: { kind: "image" as const, src, alt: f.name } }
        : f;
    });
  }, [state, thumbUrls]);

  const nameFilter = query.trim().toLowerCase();

  const visibleFolders = useMemo(() => {
    if (state.kind !== "unlocked" || !activeFolderId) return [];
    return state.folders
      .filter((f) => f.parentId === activeFolderId && f.name.toLowerCase().includes(nameFilter))
      .sort((a, b) => sortEntries(a, b, sort));
  }, [activeFolderId, nameFilter, sort, state]);

  const visibleFiles = useMemo(() => {
    if (state.kind !== "unlocked" || !activeFolderId) return [];
    return decoratedFiles
      .filter(
        (f) =>
          f.parentId === activeFolderId &&
          f.name.toLowerCase().includes(nameFilter) &&
          (type === "all" || type === f.kind),
      )
      .sort((a, b) => sortEntries(a, b, sort));
  }, [activeFolderId, decoratedFiles, nameFilter, sort, state.kind, type]);

  const previewFile = useMemo(
    () => (previewId ? (decoratedFiles.find((f) => f.id === previewId) ?? null) : null),
    [decoratedFiles, previewId],
  );

  async function handleDownload(file: ExplorerFile) {
    const blob = await api.fetchSharedFileContent(token, file.id, grantToken, true);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(url);
  }

  const locationLabel = trail.map((f) => f.name).join(" / ");

  return (
    <div className="share-screen">
      <header className="share-topbar">
        <div className="share-brand">
          <span className="share-mark" aria-hidden="true" />
          <span className="share-brand-name">Workspace</span>
          <Badge>Shared folder</Badge>
        </div>

        <IconButton
          label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={() => setPreference(resolved === "dark" ? "light" : "dark")}
        >
          {resolved === "dark" ? (
            <Sun className="size-4" strokeWidth={1.75} />
          ) : (
            <Moon className="size-4" strokeWidth={1.75} />
          )}
        </IconButton>
      </header>

      <main className="share-main">
        {state.kind === "loading" && (
          <div className="share-center-card" role="status">
            <h1 className="share-center-title">Loading shared folder…</h1>
            <p className="share-center-sub">Verifying magic link access.</p>
          </div>
        )}

        {state.kind === "unavailable" && (
          <div className="share-center-card">
            <h1 className="share-center-title">Link unavailable</h1>
            <p className="share-center-sub">{state.message}</p>
          </div>
        )}

        {state.kind === "password_required" && (
          <div className="share-center-card share-gate-card">
            <div className="share-gate-badge" aria-hidden="true">
              <Lock size={18} />
            </div>
            <h1 className="share-center-title">{state.folderName}</h1>
            <p className="share-center-sub">
              This shared folder is protected with a password.
              {state.expiresAt ? ` Expires ${formatModified(state.expiresAt)}.` : ""}
            </p>

            <form className="share-gate-form" onSubmit={(e) => void handleUnlock(e)}>
              <div className="share-gate-field">
                <label htmlFor="share-password-input">Password</label>
                <div className="share-password-wrap">
                  <input
                    id="share-password-input"
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    placeholder="Enter folder password"
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setUnlockError("");
                    }}
                  />
                  <button
                    type="button"
                    className="share-secret-toggle"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? (
                      <EyeOff size={15} aria-hidden />
                    ) : (
                      <Eye size={15} aria-hidden />
                    )}
                  </button>
                </div>
              </div>

              {unlockError && (
                <p role="alert" className="share-gate-error">
                  {unlockError}
                </p>
              )}

              <Button type="submit" variant="primary" disabled={unlocking} className="w-full">
                {unlocking ? "Unlocking…" : "Unlock folder"}
              </Button>
            </form>
          </div>
        )}

        {state.kind === "unlocked" && (
          <div className="files-page share-explorer">
            <header className="share-explorer-head">
              <div>
                <div className="share-explorer-title-row">
                  <h1>{state.rootFolder.name}</h1>
                  <Badge tone={grantToken ? "warning" : "accent"}>
                    {grantToken ? (
                      <>
                        <Lock size={11} aria-hidden /> Unlocked
                      </>
                    ) : (
                      <>
                        <Globe size={11} aria-hidden /> Public link
                      </>
                    )}
                  </Badge>
                </div>
                <p className="share-explorer-sub">
                  Read-only shared folder · {state.files.length}{" "}
                  {state.files.length === 1 ? "file" : "files"}
                  {state.expiresAt ? ` · Expires ${formatModified(state.expiresAt)}` : ""}
                </p>
              </div>
            </header>

            <div className="files-toolbar">
              <nav aria-label="Shared folder location" className="files-location">
                <ol>
                  {trail.map((folder, index) => (
                    <li key={folder.id}>
                      {index === 0 ? (
                        <FolderOpen aria-hidden size={16} />
                      ) : (
                        <ChevronRight aria-hidden size={13} />
                      )}
                      {folder.id === activeFolderId ? (
                        <span aria-current="location">{folder.name}</span>
                      ) : (
                        <button type="button" onClick={() => setCurrentFolderId(folder.id)}>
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
                    {(Object.entries(fileTypeLabels) as Array<[FileKind, string]>).map(
                      ([kind, label]) => (
                        <option key={kind} value={kind}>
                          {label}
                        </option>
                      ),
                    )}
                  </select>
                  <ChevronDown aria-hidden size={13} />
                </label>
                <label className="files-control files-select files-sort">
                  <ArrowDownUp aria-hidden size={14} />
                  <span className="sr-only">Sort files</span>
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value as SortOrder)}
                  >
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
                    aria-pressed={view === "grid"}
                    onClick={() => setView("grid")}
                  >
                    <LayoutGrid aria-hidden size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label="List view"
                    aria-pressed={view === "list"}
                    onClick={() => setView("list")}
                  >
                    <List aria-hidden size={17} />
                  </button>
                </div>
              </div>
            </div>

            {view === "grid" && visibleFolders.length > 0 && (
              <section className="files-section" aria-labelledby="share-folders-title">
                <h2 id="share-folders-title">
                  Folders <span>{visibleFolders.length}</span>
                </h2>
                <ul className="files-folder-grid">
                  {visibleFolders.map((folder) => {
                    const count =
                      state.folders.filter((f) => f.parentId === folder.id).length +
                      state.files.filter((f) => f.parentId === folder.id).length;
                    return (
                      <li key={folder.id} className="files-folder-shell">
                        <button
                          type="button"
                          className="files-folder-card"
                          onClick={() => setCurrentFolderId(folder.id)}
                        >
                          <span className="files-folder-icon">
                            <FileIcon kind="folder" size={20} />
                          </span>
                          <span className="files-folder-label">
                            <strong className="truncate">{folder.name}</strong>
                            <small>
                              {count} {count === 1 ? "item" : "items"}
                            </small>
                          </span>
                          <ChevronRight aria-hidden className="files-folder-chevron" size={15} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {visibleFiles.length > 0 || (view === "list" && visibleFolders.length > 0) ? (
              <section className="files-section" aria-labelledby="share-items-title">
                <h2 id="share-items-title">
                  {view === "list" ? "Items" : "Files"}
                  <span>{visibleFiles.length + (view === "list" ? visibleFolders.length : 0)}</span>
                </h2>
                {view === "grid" ? (
                  <ul className="files-card-grid">
                    {visibleFiles.map((file) => (
                      <li key={file.id} className="files-card">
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
                            </div>
                          </div>
                          <IconButton
                            label={`Download ${file.name}`}
                            className="files-card-menu-btn size-7"
                            onClick={() => void handleDownload(file)}
                          >
                            <Download size={14} aria-hidden />
                          </IconButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="files-table-frame">
                    <table className="files-table" aria-label="Items in this shared folder">
                      <thead>
                        <tr>
                          <th scope="col">Name</th>
                          <th scope="col">Type</th>
                          <th scope="col">Size</th>
                          <th scope="col">Modified</th>
                          <th scope="col" className="files-table-actions-col">
                            <span className="sr-only">Download</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleFolders.map((folder) => (
                          <tr key={folder.id}>
                            <td>
                              <button
                                type="button"
                                className="files-open-folder"
                                onClick={() => setCurrentFolderId(folder.id)}
                              >
                                <FileIcon kind="folder" />
                                <span className="truncate">{folder.name}</span>
                              </button>
                            </td>
                            <td>Folder</td>
                            <td>—</td>
                            <td>
                              <time dateTime={folder.modified}>
                                {formatModified(folder.modified)}
                              </time>
                            </td>
                            <td className="files-table-actions-cell" />
                          </tr>
                        ))}
                        {visibleFiles.map((file) => (
                          <tr key={file.id}>
                            <td>
                              <div className="files-table-name">
                                <FileIcon kind={file.kind} />
                                <button
                                  type="button"
                                  className="files-open-entry"
                                  aria-haspopup="dialog"
                                  onClick={() => setPreviewId(file.id)}
                                >
                                  <span className="truncate">{file.name}</span>
                                </button>
                              </div>
                            </td>
                            <td>{fileTypeLabels[file.kind]}</td>
                            <td>{formatFileSize(file.size)}</td>
                            <td>
                              <time dateTime={file.modified}>{formatModified(file.modified)}</time>
                            </td>
                            <td className="files-table-actions-cell">
                              <IconButton
                                label={`Download ${file.name}`}
                                className="size-7"
                                onClick={() => void handleDownload(file)}
                              >
                                <Download size={14} aria-hidden />
                              </IconButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : (
              <EmptyState
                icon={<HardDrive aria-hidden size={20} />}
                title={
                  query || type !== "all" ? "No matching files" : "This shared folder is empty"
                }
              >
                {query || type !== "all"
                  ? "Try a different name or file type."
                  : "No files or subfolders have been added yet."}
              </EmptyState>
            )}
          </div>
        )}
      </main>

      {previewFile && (
        <FileViewerModal
          readOnly
          file={previewFile}
          files={visibleFiles}
          location={locationLabel}
          loadContent={(fileId, download) =>
            api.fetchSharedFileContent(token, fileId, grantToken, download)
          }
          onSelectFile={(next) => setPreviewId(next.id)}
          onClose={() => setPreviewId(null)}
        />
      )}
    </div>
  );
}
