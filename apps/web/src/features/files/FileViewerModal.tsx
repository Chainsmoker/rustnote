import { Badge, Button, IconButton, type BadgeTone } from "@workspace-app/ui";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  FolderOpen,
  HardDrive,
  Info,
  Link2,
  Maximize2,
  Minus,
  Plus,
  RotateCw,
  Search,
  Star,
  Table2,
  Tag,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { computeNoteStats } from "../notes/markdown-blocks";
import { MarkdownPreview } from "../notes/MarkdownPreview";
import { folderPath, type NoteItem } from "../notes/note-items";
import { FileIcon } from "./FileVisual";
import {
  buildPreviewFromBlob,
  fileTypeLabels,
  formatFileSize,
  formatModified,
  type ExplorerFile,
  type FileAttachedNote,
  type FilePreview,
} from "./file-types";

export type { FileAttachedNote };

type NoteEntry = Extract<NoteItem, { kind: "note" }>;

const cellCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const statusToneMap: Record<string, BadgeTone> = {
  ready: "success",
  done: "success",
  approved: "success",
  active: "accent",
  review: "warning",
  pending: "warning",
  "in progress": "accent",
  archived: "neutral",
  blocked: "danger",
};

function renderSpreadsheetCell(column: string, value: string) {
  const col = column.trim().toLowerCase();
  const normalized = value.trim().toLowerCase();
  if (col === "status" && statusToneMap[normalized]) {
    return (
      <Badge tone={statusToneMap[normalized]} className="file-sheet-pill">
        {value}
      </Badge>
    );
  }
  if (col === "format" || col === "type" || col === "ext") {
    return <Badge className="font-mono">{value}</Badge>;
  }
  return value;
}

function getCopyableContent(preview?: FilePreview): string | null {
  if (!preview) return null;
  if (preview.kind === "text") return preview.body;
  if (preview.kind === "table") {
    return [preview.columns.join("\t"), ...preview.rows.map((r) => r.join("\t"))].join("\n");
  }
  return null;
}

function CollapsibleNoteBody({ format, body }: { format: "md" | "txt"; body: string }) {
  const isLong = body.length > 220 || body.split("\n").length > 5;
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="file-note-body-wrap">
      <div
        className={format === "md" ? "file-note-card-md" : "file-note-card-txt-wrap"}
        data-clamped={isLong && !expanded}
      >
        {format === "md" ? (
          <MarkdownPreview markdown={body} />
        ) : (
          <pre className="file-note-card-txt">{body}</pre>
        )}
      </div>
      {isLong && (
        <button
          type="button"
          className="file-note-expand-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? (
            <>
              <ChevronUp size={13} aria-hidden /> Show less
            </>
          ) : (
            <>
              <ChevronDown size={13} aria-hidden /> Show full note
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function FileViewerModal({
  file,
  files,
  location,
  loadContent,
  workspaceNotes = [],
  onOpenWorkspaceNote,
  onToggleFavorite,
  onToggleLinkedNote,
  onAddAttachedNote,
  onDeleteAttachedNote,
  onSelectFile,
  onClose,
  readOnly = false,
}: {
  file: ExplorerFile;
  files: ExplorerFile[];
  location: string;
  loadContent: (fileId: string, download?: boolean) => Promise<Blob>;
  workspaceNotes?: NoteItem[];
  onOpenWorkspaceNote?: (noteId: string) => void;
  onToggleFavorite?: () => Promise<void> | void;
  onToggleLinkedNote?: (noteId: string) => Promise<void> | void;
  onAddAttachedNote?: (note: {
    title: string;
    format: "md" | "txt";
    body: string;
  }) => Promise<void> | void;
  onDeleteAttachedNote?: (noteId: string) => Promise<void> | void;
  onSelectFile: (file: ExplorerFile) => void;
  onClose: () => void;
  readOnly?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const objectUrlsRef = useRef<string[]>([]);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [loadedPreviews, setLoadedPreviews] = useState<Record<string, FilePreview | null>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});

  // Per-reader controls
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [mdView, setMdView] = useState<"preview" | "source">("preview");
  const [docScale, setDocScale] = useState(100);
  const [sheetQuery, setSheetQuery] = useState("");
  const [sheetSort, setSheetSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null);

  // Details sidebar Notes controls
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkQuery, setLinkQuery] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);
  const [noteFormat, setNoteFormat] = useState<"md" | "txt">("md");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");

  const activePreview: FilePreview | undefined =
    file.preview ?? loadedPreviews[file.id] ?? undefined;
  const isLoadingPreview = !file.preview && !(file.id in loadedPreviews);
  const previewError = previewErrors[file.id] ?? "";

  const currentIndex = files.findIndex((f) => f.id === file.id);
  const prevFile = currentIndex > 0 ? files[currentIndex - 1] : undefined;
  const nextFile =
    currentIndex >= 0 && currentIndex < files.length - 1 ? files[currentIndex + 1] : undefined;

  const allWorkspaceNotes = useMemo(
    () => workspaceNotes.filter((item): item is NoteEntry => item.kind === "note"),
    [workspaceNotes],
  );
  const filteredLinkOptions = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    if (!q) return allWorkspaceNotes;
    return allWorkspaceNotes.filter((n) => n.name.toLowerCase().includes(q));
  }, [allWorkspaceNotes, linkQuery]);

  const linkedWorkspaceNotes = useMemo(
    () => allWorkspaceNotes.filter((note) => file.linkedNoteIds.includes(note.id)),
    [allWorkspaceNotes, file.linkedNoteIds],
  );
  const totalNotesCount = linkedWorkspaceNotes.length + file.attachedNotes.length;
  const copyable = getCopyableContent(activePreview);

  const textStats = useMemo(
    () => (activePreview?.kind === "text" ? computeNoteStats(activePreview.body) : null),
    [activePreview],
  );

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, []);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    if (file.preview || file.id in loadedPreviews) return;
    let cancelled = false;
    void loadContent(file.id, false)
      .then(async (blob) => {
        const built = await buildPreviewFromBlob(file, blob);
        if (cancelled) {
          if (built.objectUrl) URL.revokeObjectURL(built.objectUrl);
          return;
        }
        if (built.objectUrl) {
          objectUrlsRef.current.push(built.objectUrl);
        }
        setLoadedPreviews((prev) => ({ ...prev, [file.id]: built.preview ?? null }));
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "Could not load preview.";
        setPreviewErrors((prev) => ({ ...prev, [file.id]: msg }));
        setLoadedPreviews((prev) => ({ ...prev, [file.id]: null }));
      });
    return () => {
      cancelled = true;
    };
  }, [file, loadContent, loadedPreviews]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (event.key === "ArrowLeft" && prevFile) {
        event.preventDefault();
        onSelectFile(prevFile);
      } else if (event.key === "ArrowRight" && nextFile) {
        event.preventDefault();
        onSelectFile(nextFile);
      }
    };
    dialog.addEventListener("keydown", onKeyDown);
    return () => dialog.removeEventListener("keydown", onKeyDown);
  }, [nextFile, onSelectFile, prevFile]);

  const close = () => ref.current?.close();

  function switchFile(target: ExplorerFile) {
    setZoom(100);
    setRotation(0);
    setImageDims(null);
    setMdView("preview");
    setDocScale(100);
    setSheetQuery("");
    setSheetSort(null);
    setLinkPickerOpen(false);
    setLinkQuery("");
    setComposerOpen(false);
    onSelectFile(target);
  }

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    try {
      const blob = await loadContent(file.id, true);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Download failed.";
      setPreviewErrors((prev) => ({ ...prev, [file.id]: msg }));
    } finally {
      setDownloading(false);
    }
  }

  async function handleCopy() {
    if (!copyable) return;
    try {
      await navigator.clipboard.writeText(copyable);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable.
    }
  }

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!noteBody.trim() || !onAddAttachedNote) return;
    const fallbackTitle = noteFormat === "md" ? "Untitled note.md" : "Quick note.txt";
    await onAddAttachedNote({
      title: noteTitle.trim() || fallbackTitle,
      format: noteFormat,
      body: noteBody.trim(),
    });
    setNoteTitle("");
    setNoteBody("");
    setComposerOpen(false);
  }

  function toggleSortColumn(colIndex: number) {
    setSheetSort((prev) => {
      if (!prev || prev.col !== colIndex) return { col: colIndex, dir: "asc" };
      if (prev.dir === "asc") return { col: colIndex, dir: "desc" };
      return null;
    });
  }

  const processedRows = useMemo(() => {
    if (activePreview?.kind !== "table") return [];
    const q = sheetQuery.trim().toLowerCase();
    const base = q
      ? activePreview.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : [...activePreview.rows];
    if (!sheetSort) return base;
    return base.sort((a, b) => {
      const cmp = cellCollator.compare(a[sheetSort.col] ?? "", b[sheetSort.col] ?? "");
      return sheetSort.dir === "asc" ? cmp : -cmp;
    });
  }, [activePreview, sheetQuery, sheetSort]);

  return (
    <dialog ref={ref} className="file-viewer-dialog" aria-labelledby={headingId} onClose={onClose}>
      <div className="file-viewer-shell">
        <header className="file-viewer-topbar">
          <div className="file-viewer-identity">
            <span className="file-viewer-icon-badge" data-kind={file.kind}>
              <FileIcon kind={file.kind} size={17} />
            </span>
            <div className="min-w-0">
              <h2 id={headingId} tabIndex={-1} data-initial-focus className="truncate">
                {file.name}
              </h2>
              <p className="file-viewer-sub">
                <span>{fileTypeLabels[file.kind]}</span>
                <span aria-hidden>·</span>
                <span>{formatFileSize(file.size)}</span>
                {imageDims && (
                  <>
                    <span aria-hidden>·</span>
                    <span>
                      {imageDims.w} × {imageDims.h}
                    </span>
                  </>
                )}
                {files.length > 1 && currentIndex >= 0 && (
                  <>
                    <span aria-hidden>·</span>
                    <span>
                      {currentIndex + 1} / {files.length}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="file-viewer-reader-tools">
            {activePreview?.kind === "image" && (
              <div className="file-viewer-pill-group" role="group" aria-label="Image controls">
                <IconButton
                  label="Zoom out"
                  className="size-7"
                  disabled={zoom <= 50}
                  onClick={() => setZoom((z) => Math.max(50, z - 25))}
                >
                  <ZoomOut size={15} aria-hidden />
                </IconButton>
                <button
                  type="button"
                  className="file-viewer-zoom-readout"
                  title="Reset zoom"
                  onClick={() => {
                    setZoom(100);
                    setRotation(0);
                  }}
                >
                  {zoom}%
                </button>
                <IconButton
                  label="Zoom in"
                  className="size-7"
                  disabled={zoom >= 250}
                  onClick={() => setZoom((z) => Math.min(250, z + 25))}
                >
                  <ZoomIn size={15} aria-hidden />
                </IconButton>
                <IconButton
                  label="Rotate 90 degrees"
                  className="size-7"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                >
                  <RotateCw size={14} aria-hidden />
                </IconButton>
              </div>
            )}

            {file.kind === "markdown" && activePreview?.kind === "text" && (
              <div className="file-viewer-pill-group" role="group" aria-label="Markdown view mode">
                <button
                  type="button"
                  aria-pressed={mdView === "preview"}
                  className="file-viewer-mode-btn"
                  data-active={mdView === "preview"}
                  onClick={() => setMdView("preview")}
                >
                  <Eye size={13} aria-hidden /> Preview
                </button>
                <button
                  type="button"
                  aria-pressed={mdView === "source"}
                  className="file-viewer-mode-btn"
                  data-active={mdView === "source"}
                  onClick={() => setMdView("source")}
                >
                  <FileCode2 size={13} aria-hidden /> Source
                </button>
              </div>
            )}

            {file.kind === "document" && activePreview?.kind === "text" && (
              <div className="file-viewer-pill-group" role="group" aria-label="Text size">
                <IconButton
                  label="Decrease text size"
                  className="size-7"
                  disabled={docScale <= 85}
                  onClick={() => setDocScale((s) => Math.max(85, s - 15))}
                >
                  <Minus size={14} aria-hidden />
                </IconButton>
                <span className="file-viewer-zoom-readout">{docScale}%</span>
                <IconButton
                  label="Increase text size"
                  className="size-7"
                  disabled={docScale >= 145}
                  onClick={() => setDocScale((s) => Math.min(145, s + 15))}
                >
                  <Plus size={14} aria-hidden />
                </IconButton>
              </div>
            )}

            {activePreview?.kind === "table" && (
              <label className="file-viewer-sheet-search">
                <Search size={14} aria-hidden className="file-viewer-sheet-search-icon" />
                <span className="sr-only">Filter spreadsheet rows</span>
                <input
                  type="search"
                  placeholder="Filter rows…"
                  value={sheetQuery}
                  onChange={(event) => setSheetQuery(event.target.value)}
                />
                {sheetQuery && (
                  <button
                    type="button"
                    aria-label="Clear row filter"
                    className="file-viewer-sheet-clear"
                    onClick={() => setSheetQuery("")}
                  >
                    <X size={13} aria-hidden />
                  </button>
                )}
              </label>
            )}
          </div>

          <div className="file-viewer-actions">
            {files.length > 1 && (
              <div className="file-viewer-nav-pair">
                <IconButton
                  label="Previous file"
                  disabled={!prevFile}
                  onClick={() => {
                    if (prevFile) switchFile(prevFile);
                  }}
                >
                  <ChevronLeft size={17} aria-hidden />
                </IconButton>
                <IconButton
                  label="Next file"
                  disabled={!nextFile}
                  onClick={() => {
                    if (nextFile) switchFile(nextFile);
                  }}
                >
                  <ChevronRight size={17} aria-hidden />
                </IconButton>
              </div>
            )}

            {copyable && (
              <Button size="sm" variant="secondary" onClick={() => void handleCopy()}>
                {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                <span className="max-sm:hidden">{copied ? "Copied" : "Copy"}</span>
              </Button>
            )}

            <Button
              size="sm"
              variant="secondary"
              disabled={downloading}
              onClick={() => void handleDownload()}
            >
              <Download size={14} aria-hidden />
              <span className="max-sm:hidden">{downloading ? "Downloading…" : "Download"}</span>
            </Button>

            {!readOnly && onToggleFavorite && (
              <IconButton
                label={file.favorite ? "Remove from favorites" : "Add to favorites"}
                aria-pressed={Boolean(file.favorite)}
                onClick={() => void onToggleFavorite()}
              >
                <Star
                  size={16}
                  aria-hidden
                  className={file.favorite ? "fill-current text-warning" : undefined}
                />
              </IconButton>
            )}

            {!readOnly && (
              <button
                type="button"
                aria-pressed={detailsOpen}
                className="file-viewer-toggle-btn"
                data-active={detailsOpen}
                onClick={() => setDetailsOpen((open) => !open)}
              >
                <Info size={14} aria-hidden />
                <span>Details</span>
                {totalNotesCount > 0 && (
                  <span className="file-viewer-details-count">{totalNotesCount}</span>
                )}
              </button>
            )}

            <IconButton label="Close" onClick={close}>
              <X aria-hidden size={18} />
            </IconButton>
          </div>
        </header>

        <div className="file-viewer-workspace">
          <div className="file-viewer-main">
            <div className="file-viewer-stage" data-kind={file.kind}>
              {isLoadingPreview && (
                <div className="file-viewer-unsupported" role="status">
                  <div className="file-viewer-unsupported-icon">
                    <FileIcon kind={file.kind} size={36} />
                  </div>
                  <h3>{file.name}</h3>
                  <p>Loading file preview…</p>
                </div>
              )}

              {!isLoadingPreview && !activePreview && (
                <div className="file-viewer-unsupported">
                  <div className="file-viewer-unsupported-icon">
                    <FileIcon kind={file.kind} size={36} />
                  </div>
                  <h3>{file.name}</h3>
                  <p>{previewError || "Preview is unavailable for this file type."}</p>
                  <div className="file-viewer-unsupported-meta">
                    <Badge>{fileTypeLabels[file.kind]}</Badge>
                    <span>{formatFileSize(file.size)}</span>
                  </div>
                  <Button variant="primary" onClick={() => void handleDownload()}>
                    <Download size={15} aria-hidden /> Download file
                  </Button>
                </div>
              )}

              {activePreview?.kind === "image" && (
                <div className="file-viewer-image-stage">
                  <img
                    src={activePreview.src}
                    alt={activePreview.alt}
                    className="file-viewer-image"
                    style={{ transform: `scale(${zoom / 100}) rotate(${rotation}deg)` }}
                    onLoad={(event) => {
                      const img = event.currentTarget;
                      if (img.naturalWidth > 0) {
                        setImageDims({ w: img.naturalWidth, h: img.naturalHeight });
                      }
                    }}
                  />
                </div>
              )}

              {activePreview?.kind === "text" && file.kind === "markdown" && (
                <article className="file-viewer-paper">
                  {textStats && (
                    <div className="file-viewer-paper-meta">
                      <span>Markdown document</span>
                      <span>
                        {textStats.words} words · ~{Math.max(1, textStats.readingMinutes)} min read
                      </span>
                    </div>
                  )}
                  {mdView === "preview" ? (
                    <MarkdownPreview markdown={activePreview.body} />
                  ) : (
                    <pre className="file-viewer-source">{activePreview.body}</pre>
                  )}
                </article>
              )}

              {activePreview?.kind === "text" && file.kind !== "markdown" && (
                <article
                  className="file-viewer-paper file-viewer-doc"
                  style={{ fontSize: `${(15 * docScale) / 100}px` }}
                >
                  <header className="file-viewer-doc-head">
                    <div className="file-viewer-doc-head-top">
                      <Badge>{fileTypeLabels[file.kind]}</Badge>
                      {textStats && (
                        <span className="text-[12px] text-muted">{textStats.words} words</span>
                      )}
                    </div>
                    <h3>{activePreview.title}</h3>
                  </header>
                  <div className="file-viewer-doc-body">
                    {activePreview.body.split("\n\n").map((block, idx) => (
                      <p key={idx}>{block}</p>
                    ))}
                  </div>
                </article>
              )}

              {activePreview?.kind === "table" && (
                <div className="file-viewer-sheet-card">
                  <div className="file-viewer-sheet-header">
                    <div className="file-viewer-sheet-title">
                      <Table2 size={15} aria-hidden className="text-success" />
                      <strong>{file.name}</strong>
                      <Badge>{activePreview.columns.length} cols</Badge>
                      <Badge>
                        {processedRows.length}
                        {sheetQuery ? ` / ${activePreview.rows.length}` : ""} rows
                      </Badge>
                    </div>
                    <div className="file-viewer-sheet-header-right">
                      {sheetSort && (
                        <button
                          type="button"
                          className="file-viewer-sheet-reset"
                          onClick={() => setSheetSort(null)}
                        >
                          Reset sort
                        </button>
                      )}
                      <span className="text-[12px] text-muted">Click headers to sort</span>
                    </div>
                  </div>

                  <div className="file-viewer-sheet-frame">
                    <table className="file-viewer-sheet-table" aria-label={file.name}>
                      <thead>
                        <tr>
                          <th scope="col" className="file-viewer-row-num">
                            #
                          </th>
                          {activePreview.columns.map((column, colIdx) => {
                            const sorted = sheetSort?.col === colIdx ? sheetSort.dir : null;
                            return (
                              <th
                                key={column}
                                scope="col"
                                aria-sort={
                                  sorted === "asc"
                                    ? "ascending"
                                    : sorted === "desc"
                                      ? "descending"
                                      : "none"
                                }
                              >
                                <button
                                  type="button"
                                  className="file-sheet-sort-btn"
                                  onClick={() => toggleSortColumn(colIdx)}
                                >
                                  <span className="file-sheet-col-letter" aria-hidden>
                                    {String.fromCharCode(65 + colIdx)}
                                  </span>
                                  <span>{column}</span>
                                  {sorted === "asc" ? (
                                    <ArrowUp size={13} aria-hidden className="text-accent" />
                                  ) : sorted === "desc" ? (
                                    <ArrowDown size={13} aria-hidden className="text-accent" />
                                  ) : (
                                    <ArrowUpDown
                                      size={12}
                                      aria-hidden
                                      className="file-sheet-sort-idle"
                                    />
                                  )}
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {processedRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={activePreview.columns.length + 1}
                              className="file-viewer-sheet-empty"
                            >
                              No rows match &ldquo;{sheetQuery}&rdquo;
                            </td>
                          </tr>
                        ) : (
                          processedRows.map((row, rowIdx) => (
                            <tr key={`${row[0] ?? "row"}-${rowIdx}`}>
                              <td className="file-viewer-row-num">{rowIdx + 1}</td>
                              {row.map((value, colIdx) => {
                                const colName = activePreview.columns[colIdx] ?? "";
                                return (
                                  <td key={colName || colIdx}>
                                    {renderSpreadsheetCell(colName, value)}
                                  </td>
                                );
                              })}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <footer className="file-viewer-sheet-footer">
                    <span>UTF-8 · Comma-separated values</span>
                    <span>
                      {processedRows.length} visible · {formatFileSize(file.size)}
                    </span>
                  </footer>
                </div>
              )}
            </div>

            {files.length > 1 && (
              <nav className="file-viewer-filmstrip" aria-label="Folder files">
                <div className="file-viewer-filmstrip-list">
                  {files.map((item) => {
                    const active = item.id === file.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        className="file-viewer-film-chip"
                        data-active={active}
                        onClick={() => switchFile(item)}
                      >
                        <FileIcon kind={item.kind} size={14} />
                        <span className="truncate">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
                <span className="file-viewer-kbd-hint max-md:hidden">← / → switch · Esc close</span>
              </nav>
            )}
          </div>

          {!readOnly && detailsOpen && (
            <section className="file-viewer-drawer" aria-label="File details and notes">
              <div className="file-drawer-section">
                <h3>File details</h3>
                <dl className="file-drawer-meta-grid">
                  <div className="file-meta-tile">
                    <dt>
                      <Tag size={11} aria-hidden /> Type
                    </dt>
                    <dd>{fileTypeLabels[file.kind]}</dd>
                  </div>
                  <div className="file-meta-tile">
                    <dt>
                      <HardDrive size={11} aria-hidden /> Size
                    </dt>
                    <dd>{formatFileSize(file.size)}</dd>
                  </div>
                  <div className="file-meta-tile">
                    <dt>
                      <CalendarDays size={11} aria-hidden /> Modified
                    </dt>
                    <dd>
                      <time dateTime={file.modified}>{formatModified(file.modified)}</time>
                    </dd>
                  </div>
                  <div className="file-meta-tile">
                    <dt>
                      <FolderOpen size={11} aria-hidden /> Location
                    </dt>
                    <dd className="truncate" title={location}>
                      {location}
                    </dd>
                  </div>
                  {imageDims && (
                    <div className="file-meta-tile file-meta-tile-wide">
                      <dt>
                        <Maximize2 size={11} aria-hidden /> Dimensions
                      </dt>
                      <dd className="font-mono">
                        {imageDims.w} × {imageDims.h} px
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              <div className="file-drawer-section file-drawer-notes">
                <div className="file-drawer-notes-head">
                  <h3>
                    Notes <span className="file-drawer-count">{totalNotesCount}</span>
                  </h3>
                  <div className="file-drawer-note-btns">
                    <button
                      type="button"
                      className="file-drawer-chip-btn"
                      data-active={linkPickerOpen}
                      aria-pressed={linkPickerOpen}
                      onClick={() => {
                        setLinkPickerOpen((v) => !v);
                        setComposerOpen(false);
                      }}
                    >
                      <Link2 size={13} aria-hidden /> Link
                    </button>
                    <button
                      type="button"
                      className="file-drawer-chip-btn"
                      data-active={composerOpen}
                      aria-pressed={composerOpen}
                      onClick={() => {
                        setComposerOpen((v) => !v);
                        setLinkPickerOpen(false);
                      }}
                    >
                      <Plus size={13} aria-hidden /> New
                    </button>
                  </div>
                </div>

                {linkPickerOpen && (
                  <div
                    className="file-drawer-panel"
                    role="region"
                    aria-label="Link workspace notes"
                  >
                    <div className="file-drawer-composer-top">
                      <span className="file-drawer-panel-title">Link existing notes</span>
                      <button
                        type="button"
                        className="file-drawer-done-btn"
                        onClick={() => setLinkPickerOpen(false)}
                      >
                        Done
                      </button>
                    </div>
                    <label className="file-drawer-mini-search">
                      <Search size={13} aria-hidden />
                      <span className="sr-only">Filter notes to link</span>
                      <input
                        type="search"
                        value={linkQuery}
                        onChange={(event) => setLinkQuery(event.target.value)}
                        placeholder="Filter notes…"
                      />
                    </label>
                    <div className="file-drawer-link-list">
                      {filteredLinkOptions.map((note) => {
                        const checked = file.linkedNoteIds.includes(note.id);
                        const pathLabel =
                          folderPath(workspaceNotes, note.parentId).join(" / ") || "Notes";
                        return (
                          <label
                            key={note.id}
                            className="file-drawer-link-row"
                            data-checked={checked}
                          >
                            <input
                              type="checkbox"
                              className="md-task-checkbox"
                              checked={checked}
                              onChange={() => void onToggleLinkedNote?.(note.id)}
                            />
                            <span className="min-w-0 flex-1 truncate">{note.name}</span>
                            <span className="file-drawer-link-path">{pathLabel}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {composerOpen && (
                  <form
                    className="file-drawer-panel file-drawer-composer"
                    onSubmit={(e) => void handleAddNote(e)}
                  >
                    <div className="file-drawer-composer-top">
                      <span className="file-drawer-panel-title">New file note</span>
                      <div className="file-format-toggle" role="group" aria-label="New note format">
                        <button
                          type="button"
                          aria-pressed={noteFormat === "md"}
                          data-active={noteFormat === "md"}
                          onClick={() => setNoteFormat("md")}
                        >
                          .md
                        </button>
                        <button
                          type="button"
                          aria-pressed={noteFormat === "txt"}
                          data-active={noteFormat === "txt"}
                          onClick={() => setNoteFormat("txt")}
                        >
                          .txt
                        </button>
                      </div>
                    </div>

                    <label className="sr-only" htmlFor="file-note-title">
                      Note title
                    </label>
                    <input
                      id="file-note-title"
                      value={noteTitle}
                      onChange={(event) => setNoteTitle(event.target.value)}
                      placeholder={noteFormat === "md" ? "Review summary.md" : "Quick note.txt"}
                      maxLength={80}
                    />

                    <label className="sr-only" htmlFor="file-note-body">
                      Note content
                    </label>
                    <textarea
                      id="file-note-body"
                      rows={4}
                      value={noteBody}
                      onChange={(event) => setNoteBody(event.target.value)}
                      placeholder={
                        noteFormat === "md"
                          ? "Write Markdown (shown as final preview)…"
                          : "Write plain text note…"
                      }
                      required
                    />

                    <div className="file-drawer-composer-actions">
                      <Button size="sm" variant="ghost" onClick={() => setComposerOpen(false)}>
                        Cancel
                      </Button>
                      <Button size="sm" type="submit" variant="primary" disabled={!noteBody.trim()}>
                        Save note
                      </Button>
                    </div>
                  </form>
                )}

                {totalNotesCount === 0 ? (
                  <p className="file-drawer-empty">
                    No notes attached yet. Link an existing note or add a `.md` / `.txt` note.
                  </p>
                ) : (
                  <div className="file-drawer-notes-list">
                    {linkedWorkspaceNotes.map((note) => {
                      const pathLabel =
                        folderPath(workspaceNotes, note.parentId).join(" / ") || "Notes";
                      return (
                        <article key={`linked-${note.id}`} className="file-note-card">
                          <header className="file-note-card-head">
                            <div className="file-note-card-title-group">
                              <div className="file-note-card-title">
                                <FileText size={13} aria-hidden className="text-accent" />
                                <strong className="truncate">{note.name}</strong>
                                <Badge className="font-mono">.md</Badge>
                              </div>
                              <span className="file-note-card-sub">{pathLabel}</span>
                            </div>
                            <div className="file-note-card-actions">
                              {onOpenWorkspaceNote && (
                                <IconButton
                                  label={`Open ${note.name} in Notes`}
                                  className="size-7"
                                  onClick={() => {
                                    close();
                                    onOpenWorkspaceNote(note.id);
                                  }}
                                >
                                  <ExternalLink size={13} aria-hidden />
                                </IconButton>
                              )}
                              <IconButton
                                label={`Unlink ${note.name}`}
                                className="size-7"
                                onClick={() => void onToggleLinkedNote?.(note.id)}
                              >
                                <X size={13} aria-hidden />
                              </IconButton>
                            </div>
                          </header>
                          <CollapsibleNoteBody format="md" body={note.body} />
                        </article>
                      );
                    })}

                    {file.attachedNotes.map((note) => (
                      <article key={note.id} className="file-note-card">
                        <header className="file-note-card-head">
                          <div className="file-note-card-title-group">
                            <div className="file-note-card-title">
                              <FileText size={13} aria-hidden className="text-muted" />
                              <strong className="truncate">{note.title}</strong>
                              <Badge className="font-mono">.{note.format}</Badge>
                            </div>
                            <span className="file-note-card-sub">Attached to file</span>
                          </div>
                          <IconButton
                            label={`Delete ${note.title}`}
                            className="size-7"
                            onClick={() => void onDeleteAttachedNote?.(note.id)}
                          >
                            <Trash2 size={13} aria-hidden />
                          </IconButton>
                        </header>
                        <CollapsibleNoteBody format={note.format} body={note.body} />
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}
