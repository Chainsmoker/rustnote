import { Badge, Button, IconButton } from "@workspace-app/ui";
import {
  Bold,
  Check,
  CheckSquare,
  Code,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileText,
  FolderKanban,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  LayoutList,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Minus,
  MoreHorizontal,
  Plus,
  Quote,
  Star,
  Strikethrough,
  Table,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import { BlockEditor } from "./BlockEditor";
import {
  applyMarkdownFormat,
  computeNoteStats,
  extractHeadings,
  toggleCheckboxAtIndex,
  type FormatAction,
} from "./markdown-blocks";
import { MarkdownPreview } from "./MarkdownPreview";
import { folderPath } from "./note-items";
import { backlinksFor, extractNoteTags, findNoteByTitle, type LinkableNote } from "./note-links";
import { useNotesWorkspace } from "./NotesWorkspace";

type ViewMode = "blocks" | "markdown" | "split" | "preview";

const VIEW_MODES: Array<{ id: ViewMode; label: string; icon: LucideIcon }> = [
  { id: "blocks", label: "Blocks", icon: LayoutList },
  { id: "markdown", label: "Markdown", icon: FileCode2 },
  { id: "split", label: "Split", icon: Columns2 },
  { id: "preview", label: "Preview", icon: Eye },
];

const FORMAT_GROUPS: Array<Array<{ action: FormatAction; label: string; icon: LucideIcon }>> = [
  [
    { action: "h1", label: "Heading 1", icon: Heading1 },
    { action: "h2", label: "Heading 2", icon: Heading2 },
    { action: "h3", label: "Heading 3", icon: Heading3 },
  ],
  [
    { action: "bold", label: "Bold (Ctrl+B)", icon: Bold },
    { action: "italic", label: "Italic (Ctrl+I)", icon: Italic },
    { action: "strike", label: "Strikethrough", icon: Strikethrough },
    { action: "code", label: "Inline code", icon: Code },
    { action: "link", label: "Insert link", icon: Link2 },
  ],
  [
    { action: "bullet", label: "Bullet list", icon: List },
    { action: "numbered", label: "Numbered list", icon: ListOrdered },
    { action: "todo", label: "Checklist", icon: CheckSquare },
    { action: "quote", label: "Blockquote", icon: Quote },
  ],
  [
    { action: "codeblock", label: "Code block", icon: Code2 },
    { action: "table", label: "Insert table", icon: Table },
    { action: "divider", label: "Horizontal divider", icon: Minus },
  ],
];

function NoteTitleInput({
  name,
  autoFocusSelect,
  onAutoFocused,
  onCommit,
  onEnterCommit,
}: {
  name: string;
  autoFocusSelect: boolean;
  onAutoFocused: () => void;
  onCommit: (nextName: string) => void;
  onEnterCommit: () => void;
}) {
  const [editingValue, setEditingValue] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<number | null>(null);
  const displayValue = editingValue ?? name;

  useEffect(() => {
    if (!autoFocusSelect) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
    onAutoFocused();
  }, [autoFocusSelect, onAutoFocused]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  function flushCommit(value: string) {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const trimmed = value.trim();
    if (trimmed && trimmed !== name) {
      onCommit(trimmed);
    }
    setEditingValue(null);
  }

  return (
    <input
      ref={inputRef}
      id="notes-editor-title"
      type="text"
      className="notes-title-input"
      aria-label="Note title"
      maxLength={120}
      placeholder="Untitled"
      value={displayValue}
      onChange={(event) => {
        const next = event.target.value;
        setEditingValue(next);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          const trimmed = next.trim();
          if (trimmed && trimmed !== name) {
            onCommit(trimmed);
          }
        }, 350);
      }}
      onBlur={() => flushCommit(displayValue)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          flushCommit(displayValue);
          onEnterCommit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          setEditingValue(null);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

export function NotesPage() {
  const { status: authStatus } = useAuth();
  const {
    status,
    loadError,
    saveState,
    items,
    note,
    menu,
    pendingTitleEditId,
    retryLoad,
    retrySave,
    openMenu,
    beginAction,
    editNote,
    renameNote,
    clearPendingTitleEdit,
    toggleFavoriteNote,
    selectNote,
  } = useNotesWorkspace();
  const { projects } = useProjectsWorkspace();
  const [mode, setMode] = useState<ViewMode>("blocks");
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const path = note ? folderPath(items, note.parentId) : [];
  const body = note?.kind === "note" ? note.body : "";
  const linkedProjects = useMemo(
    () => (note?.kind === "note" ? projects.filter((p) => p.linkedNoteIds.includes(note.id)) : []),
    [note, projects],
  );

  const noteEntries = useMemo<LinkableNote[]>(
    () =>
      items.flatMap((item) =>
        item.kind === "note" ? [{ id: item.id, name: item.name, body: item.body }] : [],
      ),
    [items],
  );
  const resolveNoteLink = useCallback(
    (title: string) => findNoteByTitle(noteEntries, title)?.id ?? null,
    [noteEntries],
  );
  const backlinks = useMemo(
    () =>
      note?.kind === "note"
        ? backlinksFor(noteEntries, { id: note.id, name: note.name, body: note.body })
        : [],
    [note, noteEntries],
  );
  const noteTags = useMemo(() => extractNoteTags(body), [body]);

  const headings = useMemo(() => extractHeadings(body), [body]);
  const stats = useMemo(() => computeNoteStats(body), [body]);
  const taskProgress = stats.tasksTotal
    ? Math.round((stats.tasksDone / stats.tasksTotal) * 100)
    : 0;

  function handleFormat(action: FormatAction) {
    if (!note || note.kind !== "note") return;
    const el = textareaRef.current;
    const start = el?.selectionStart ?? note.body.length;
    const end = el?.selectionEnd ?? note.body.length;
    const result = applyMarkdownFormat(note.body, start, end, action);
    editNote(note.id, result.text);
    window.requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(result.start, result.end);
    });
  }

  function handleMarkdownKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key === "b") {
      event.preventDefault();
      handleFormat("bold");
    } else if (key === "i") {
      event.preventDefault();
      handleFormat("italic");
    } else if (key === "e") {
      event.preventDefault();
      handleFormat("code");
    }
  }

  function handleToggleTask(taskIndex: number) {
    if (!note || note.kind !== "note") return;
    editNote(note.id, toggleCheckboxAtIndex(note.body, taskIndex));
  }

  async function handleCopyMarkdown() {
    if (!note || note.kind !== "note") return;
    try {
      await navigator.clipboard.writeText(`# ${note.name}\n\n${note.body}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable.
    }
  }

  function handleDownloadMarkdown() {
    if (!note || note.kind !== "note") return;
    const slug =
      note.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "note";
    const blob = new Blob([`# ${note.name}\n\n${note.body}\n`], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slug}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function jumpToHeading(slug: string) {
    const el = document.getElementById(`note-heading-${slug}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function focusEditorBody() {
    if (textareaRef.current) {
      textareaRef.current.focus();
      return;
    }
    const blockInput = document.querySelector<HTMLElement>(
      ".notes-document textarea, .notes-document [contenteditable='true']",
    );
    blockInput?.focus();
  }

  const showFormatBar = mode === "markdown" || mode === "split";

  if (authStatus === "unauthenticated") {
    return <Navigate to="/login?from=%2Fnotes" replace />;
  }

  const connections = note ? (
    <>
      {noteTags.length > 0 && (
        <div className="notes-outline-section">
          <h3>Tags</h3>
          <ul className="notes-tag-list" aria-label="Tags in this note">
            {noteTags.map((tag) => (
              <li key={tag}>
                <Link to={`/tags/${encodeURIComponent(tag)}`} className="notes-tag">
                  #{tag}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="notes-outline-section">
        <h3>Backlinks</h3>
        {backlinks.length === 0 ? (
          <p className="notes-outline-empty">
            No notes link here yet. Write <code>[[{note.name}]]</code> in another note.
          </p>
        ) : (
          <ul className="notes-outline-list" aria-label="Notes linking here">
            {backlinks.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="notes-backlink"
                  onClick={() => selectNote(entry.id)}
                >
                  {entry.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  ) : null;

  return (
    <div className="notes-page">
      <header className="notes-page-header">
        <div className="notes-header-title">
          <h1>Notes</h1>
          <Badge>Markdown</Badge>
        </div>
        <Button
          variant="primary"
          disabled={authStatus !== "authenticated"}
          onClick={() => beginAction({ action: "new-note", parentId: note?.parentId ?? null })}
        >
          <Plus aria-hidden size={16} />
          New note
        </Button>
      </header>

      <section className="notes-editor" aria-label="Note editor">
        {authStatus === "loading" ? (
          <div className="notes-empty-editor" role="status">
            <FileText aria-hidden size={24} strokeWidth={1.5} />
            <h2 id="notes-editor-title">Checking session…</h2>
            <p>Connecting to Workspace API.</p>
          </div>
        ) : status === "loading" ? (
          <div className="notes-empty-editor" role="status">
            <FileText aria-hidden size={24} strokeWidth={1.5} />
            <h2 id="notes-editor-title">Loading notes…</h2>
            <p>Syncing notes from Workspace API.</p>
          </div>
        ) : status === "error" ? (
          <div className="notes-empty-editor" role="alert">
            <FileText aria-hidden size={24} strokeWidth={1.5} />
            <h2 id="notes-editor-title">Could not load notes</h2>
            <p>{loadError ?? "Workspace API is unreachable."}</p>
            <Button variant="primary" onClick={retryLoad}>
              Retry
            </Button>
          </div>
        ) : note?.kind === "note" ? (
          <>
            <div className="notes-editor-bar">
              <div className="notes-editor-path">
                <FileText aria-hidden size={15} strokeWidth={1.75} />
                <span className="truncate">{["Notes", ...path, note.name].join(" / ")}</span>
              </div>

              <div className="notes-editor-controls">
                <div role="group" aria-label="Editor view mode" className="notes-mode-switch">
                  {VIEW_MODES.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={mode === item.id}
                        className="notes-mode-btn"
                        data-active={mode === item.id}
                        onClick={() => setMode(item.id)}
                      >
                        <Icon size={14} aria-hidden />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="notes-bar-actions">
                  <IconButton
                    label={note.favorite ? "Remove from favorites" : "Add to favorites"}
                    aria-pressed={Boolean(note.favorite)}
                    onClick={() => toggleFavoriteNote(note.id)}
                  >
                    <Star
                      aria-hidden
                      size={16}
                      className={note.favorite ? "fill-current text-warning" : undefined}
                    />
                  </IconButton>
                  <IconButton
                    label={outlineOpen ? "Hide outline" : "Show outline"}
                    aria-pressed={outlineOpen}
                    className={outlineOpen ? "notes-icon-active" : undefined}
                    onClick={() => setOutlineOpen((open) => !open)}
                  >
                    <ListTree aria-hidden size={16} />
                  </IconButton>
                  <IconButton
                    label={copied ? "Copied Markdown" : "Copy Markdown"}
                    onClick={() => void handleCopyMarkdown()}
                  >
                    {copied ? <Check aria-hidden size={16} /> : <Copy aria-hidden size={16} />}
                  </IconButton>
                  <IconButton label="Export Markdown file" onClick={handleDownloadMarkdown}>
                    <Download aria-hidden size={16} />
                  </IconButton>
                  <IconButton
                    label="Current note actions"
                    aria-haspopup="menu"
                    aria-expanded={Boolean(menu?.fromEditor)}
                    onClick={(event) =>
                      openMenu({ item: note, anchor: event.currentTarget, fromEditor: true })
                    }
                  >
                    <MoreHorizontal aria-hidden size={17} />
                  </IconButton>
                </div>
              </div>
            </div>

            {showFormatBar && (
              <div className="notes-format-bar" role="toolbar" aria-label="Markdown formatting">
                {FORMAT_GROUPS.map((group, groupIdx) => (
                  <div key={groupIdx} className="notes-format-group">
                    {group.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.action}
                          type="button"
                          title={item.label}
                          aria-label={item.label}
                          className="notes-format-btn"
                          onClick={() => handleFormat(item.action)}
                        >
                          <Icon size={15} aria-hidden />
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

            <div className="notes-workspace-body" data-outline={outlineOpen}>
              <div className="notes-canvas-scroll">
                <div className="notes-document" data-mode={mode}>
                  <header className="notes-doc-header">
                    <NoteTitleInput
                      key={note.id}
                      name={note.name}
                      autoFocusSelect={pendingTitleEditId === note.id}
                      onAutoFocused={clearPendingTitleEdit}
                      onCommit={(nextName) => renameNote(note.id, nextName)}
                      onEnterCommit={focusEditorBody}
                    />
                    <div className="notes-doc-meta">
                      <span>{stats.words} words</span>
                      <span aria-hidden>·</span>
                      <span>
                        {stats.readingMinutes > 0
                          ? `~${stats.readingMinutes} min read`
                          : "Empty note"}
                      </span>
                      {stats.tasksTotal > 0 && (
                        <>
                          <span aria-hidden>·</span>
                          <span>
                            {stats.tasksDone}/{stats.tasksTotal} tasks done
                          </span>
                        </>
                      )}
                    </div>
                    {linkedProjects.length > 0 && (
                      <nav className="notes-doc-projects" aria-label="Linked projects">
                        {linkedProjects.map((project) => (
                          <Link
                            key={project.id}
                            to={`/projects/${project.id}`}
                            className="notes-project-pill"
                          >
                            <FolderKanban size={12} aria-hidden />
                            <span className="font-mono">{project.key}</span>
                            <span>{project.name}</span>
                          </Link>
                        ))}
                      </nav>
                    )}
                  </header>

                  {mode === "blocks" && (
                    <BlockEditor
                      markdown={note.body}
                      onChange={(next) => editNote(note.id, next)}
                    />
                  )}

                  {mode === "markdown" && (
                    <div className="notes-source-pane">
                      <label className="sr-only" htmlFor="notes-body">
                        Markdown
                      </label>
                      <textarea
                        ref={textareaRef}
                        id="notes-body"
                        className="notes-source-textarea"
                        value={note.body}
                        placeholder="Start writing Markdown…"
                        spellCheck
                        onKeyDown={handleMarkdownKeyDown}
                        onChange={(event) => editNote(note.id, event.target.value)}
                      />
                    </div>
                  )}

                  {mode === "split" && (
                    <div className="notes-split-grid">
                      <div className="notes-split-col">
                        <div className="notes-pane-label">
                          <label htmlFor="notes-body">Markdown</label>
                        </div>
                        <textarea
                          ref={textareaRef}
                          id="notes-body"
                          className="notes-source-textarea"
                          value={note.body}
                          placeholder="Start writing Markdown…"
                          spellCheck
                          onKeyDown={handleMarkdownKeyDown}
                          onChange={(event) => editNote(note.id, event.target.value)}
                        />
                      </div>
                      <div className="notes-split-col notes-split-preview-col">
                        <div className="notes-pane-label">
                          <span>Preview</span>
                        </div>
                        <div className="notes-split-preview-body">
                          <MarkdownPreview
                            markdown={note.body}
                            onToggleTask={handleToggleTask}
                            resolveNoteLink={resolveNoteLink}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {mode === "preview" && (
                    <div className="notes-reading-pane">
                      <MarkdownPreview
                        markdown={note.body}
                        onToggleTask={handleToggleTask}
                        resolveNoteLink={resolveNoteLink}
                      />
                    </div>
                  )}
                </div>
              </div>

              {outlineOpen && (
                <section className="notes-outline" aria-label="Document outline">
                  <div className="notes-outline-section">
                    <h3>Outline</h3>
                    {headings.length === 0 ? (
                      <p className="notes-outline-empty">
                        Add headings (#, ##) to build an outline.
                      </p>
                    ) : (
                      <nav aria-label="Headings">
                        <ul className="notes-outline-list">
                          {headings.map((heading) => (
                            <li key={heading.slug} data-level={heading.level}>
                              <button
                                type="button"
                                className="notes-outline-link"
                                onClick={() => jumpToHeading(heading.slug)}
                              >
                                {heading.text}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </nav>
                    )}
                  </div>

                  {linkedProjects.length > 0 && (
                    <div className="notes-outline-section">
                      <h3>Projects</h3>
                      <ul className="notes-outline-projects">
                        {linkedProjects.map((project) => (
                          <li key={project.id}>
                            <Link
                              to={`/projects/${project.id}`}
                              className="notes-outline-project-link"
                            >
                              <FolderKanban size={13} aria-hidden />
                              <span className="font-mono">{project.key}</span>
                              <span className="truncate">{project.name}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {stats.tasksTotal > 0 && (
                    <div className="notes-outline-section">
                      <div className="notes-outline-task-head">
                        <h3>Checklist</h3>
                        <span>
                          {stats.tasksDone}/{stats.tasksTotal}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-valuenow={taskProgress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="notes-outline-progress"
                        aria-label="Checklist progress"
                      >
                        <span style={{ width: `${taskProgress}%` }} />
                      </div>
                    </div>
                  )}

                  {connections}

                  <div className="notes-outline-section notes-outline-stats">
                    <h3>Details</h3>
                    <dl>
                      <div>
                        <dt>Words</dt>
                        <dd>{stats.words}</dd>
                      </div>
                      <div>
                        <dt>Characters</dt>
                        <dd>{stats.characters}</dd>
                      </div>
                      <div>
                        <dt>Read time</dt>
                        <dd>{stats.readingMinutes > 0 ? `${stats.readingMinutes} min` : "—"}</dd>
                      </div>
                      <div>
                        <dt>Format</dt>
                        <dd className="font-mono">.md</dd>
                      </div>
                    </dl>
                  </div>
                </section>
              )}
            </div>

            <section className="notes-connections" aria-label="Tags and backlinks">
              {connections}
            </section>

            <footer className="notes-editor-footer">
              <span role="status" aria-live="polite">
                {saveState.kind === "saving" ? (
                  "Saving…"
                ) : saveState.kind === "error" ? (
                  <>
                    <span className="text-danger">{saveState.message}</span>{" "}
                    <button type="button" className="underline" onClick={retrySave}>
                      Retry
                    </button>
                  </>
                ) : (
                  "Synced"
                )}
              </span>
              <span className="notes-footer-stats">
                {stats.words} words · {stats.characters} chars
                {stats.tasksTotal > 0 ? ` · ${stats.tasksDone}/${stats.tasksTotal} tasks` : ""}
              </span>
            </footer>
          </>
        ) : (
          <div className="notes-empty-editor">
            <FileText aria-hidden size={24} strokeWidth={1.5} />
            <h2 id="notes-editor-title">No note open</h2>
            <p>Choose a note from the sidebar or create one.</p>
            <Button
              variant="primary"
              onClick={() => beginAction({ action: "new-note", parentId: null })}
            >
              <Plus aria-hidden size={15} /> New note
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
