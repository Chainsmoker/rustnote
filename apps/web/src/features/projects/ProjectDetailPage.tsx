import { Badge, Button, buttonClassName, IconButton } from "@workspace-app/ui";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarDays,
  Check,
  FileText,
  Flag,
  FolderOpen,
  GanttChart,
  KanbanSquare,
  Link2,
  List,
  PanelBottom,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useId, useMemo, useState, type DragEvent, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader } from "../../components/Page";
import type { Priority, SampleTask } from "../boards/sampleBoard";
import { priorityMeta, TaskCard } from "../boards/TaskCard";
import { statusIcons, TaskDialog, type TaskEditor } from "../boards/TaskDialog";
import { fileTypeLabels, formatFileSize, formatModified } from "../files/file-types";
import { useFilesWorkspace } from "../files/FilesWorkspace";
import { FileVisual } from "../files/FileVisual";
import { BlockEditor } from "../notes/BlockEditor";
import { computeNoteStats, toggleCheckboxAtIndex } from "../notes/markdown-blocks";
import { MarkdownPreview } from "../notes/MarkdownPreview";
import { folderPath, type NoteItem } from "../notes/note-items";
import { useNotesWorkspace } from "../notes/NotesWorkspace";
import { ProjectDialog } from "./ProjectDialog";
import { useProjectsWorkspace } from "./ProjectsWorkspace";
import { ProjectListView, ProjectNotesDock, ProjectTimelineView } from "./ProjectViews";
import {
  formatTargetDate,
  projectStatusMeta,
  projectStatusOrder,
  projectTaskStats,
  type ProjectStatus,
  type WorkspaceProjectTask,
} from "./project-types";
import "../boards/Board.css";
import "../files/Files.css";
import "./Projects.css";

type ProjectTab = "board" | "list" | "timeline" | "docs" | "files";
type NoteEntry = Extract<NoteItem, { kind: "note" }>;

const priorityOrder: Priority[] = ["urgent", "high", "medium", "low"];

export function ProjectDetailPage() {
  const { projectId, "*": splat } = useParams();
  const deepLinkedTaskId = /^tasks\/([^/]+)$/.exec(splat ?? "")?.[1];
  const navigate = useNavigate();
  const { status: authStatus } = useAuth();
  const { files: visibleWorkspaceFiles } = useFilesWorkspace();
  const {
    status: loadStatus,
    loadError,
    actionError,
    projects,
    retryLoad,
    clearActionError,
    updateProject,
    toggleFavoriteProject,
    archiveProject,
    deleteProject,
    saveProjectTask,
    moveProjectTask,
    deleteProjectTask,
    createSubtask,
    toggleSubtask,
    deleteSubtask,
    toggleMilestone,
    addMilestone,
    deleteMilestone,
    toggleLinkedNote,
    toggleLinkedFile,
  } = useProjectsWorkspace();
  const {
    items: noteItems,
    selectNote,
    editNote,
    beginAction,
    ensureProjectFolder,
  } = useNotesWorkspace();

  const project = projects.find((item) => item.id === projectId);

  const [tab, setTab] = useState<ProjectTab>("board");
  const [notesDockOpen, setNotesDockOpen] = useState(false);
  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [editingBrief, setEditingBrief] = useState(false);
  const [taskEditor, setTaskEditor] = useState<TaskEditor | null>(null);
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneDue, setMilestoneDue] = useState("");
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [filePickerOpen, setFilePickerOpen] = useState(false);

  const [taskQuery, setTaskQuery] = useState("");
  const [taskPriority, setTaskPriority] = useState("all");
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ column: string; before?: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const boardId = useId();

  const allNotes = useMemo(
    () => noteItems.filter((item): item is NoteEntry => item.kind === "note"),
    [noteItems],
  );

  const linkedNotes = useMemo(() => {
    if (!project) return [];
    return allNotes.filter((note) => project.linkedNoteIds.includes(note.id));
  }, [allNotes, project]);

  const linkedFiles = useMemo(() => {
    if (!project) return [];
    return visibleWorkspaceFiles.filter((file) => project.linkedFileIds.includes(file.id));
  }, [visibleWorkspaceFiles, project]);

  // An existing task is edited through its URL (`/projects/:id/tasks/:taskId`), so Back closes
  // the dialog; `taskEditor` only holds the "new task" dialog.
  const openTask = (_columnId: string, task: SampleTask) => {
    if (projectId) void navigate(`/projects/${projectId}/tasks/${task.id}`);
  };
  const closeTaskEditor = () => {
    setTaskEditor(null);
    if (projectId && deepLinkedTaskId) void navigate(`/projects/${projectId}`, { replace: true });
  };
  let deepLinkedEditor: TaskEditor | null = null;
  if (project && deepLinkedTaskId) {
    for (const column of project.columns) {
      const task = column.tasks.find((candidate) => candidate.id === deepLinkedTaskId);
      if (task) {
        deepLinkedEditor = { column: column.id, task };
        break;
      }
    }
  }
  const activeEditor = taskEditor ?? deepLinkedEditor;

  const liveEditingTask = useMemo<WorkspaceProjectTask | undefined>(() => {
    if (!project || !activeEditor?.task) return undefined;
    for (const col of project.columns) {
      const match = col.tasks.find((t) => t.id === activeEditor.task?.id);
      if (match) return match;
    }
    return undefined;
  }, [project, activeEditor]);

  if (authStatus === "unauthenticated") {
    return (
      <Page>
        <PageHeader title="Project" />
        <EmptyState
          icon={<FolderOpen className="size-5" strokeWidth={1.75} />}
          title="Sign in to view project"
          action={
            <Link to="/login" className={buttonClassName({ variant: "primary" })}>
              Sign in
            </Link>
          }
        >
          Sign in to open projects, tasks, milestones, and linked notes.
        </EmptyState>
      </Page>
    );
  }

  if (authStatus === "loading" || loadStatus === "loading") {
    return (
      <Page>
        <PageHeader title="Project" />
        <p role="status" className="py-8 text-[13px] text-muted">
          Loading project…
        </p>
      </Page>
    );
  }

  if (loadStatus === "error") {
    return (
      <Page>
        <PageHeader title="Project" />
        <EmptyState
          icon={<FolderOpen className="size-5" strokeWidth={1.75} />}
          title="Could not load project"
          action={
            <Button variant="primary" onClick={retryLoad}>
              <RotateCcw size={14} aria-hidden /> Retry
            </Button>
          }
        >
          {loadError ?? "The API did not respond as expected."}
        </EmptyState>
      </Page>
    );
  }

  if (!project) {
    return (
      <Page>
        <PageHeader title="Project not found" />
        <EmptyState
          icon={<FolderOpen className="size-5" strokeWidth={1.75} />}
          title="Project not found"
          action={
            <Link to="/projects" className="project-back-btn">
              <ArrowLeft size={15} aria-hidden /> Back to Projects
            </Link>
          }
        >
          This project does not exist in the current workspace.
        </EmptyState>
      </Page>
    );
  }

  const defaultColumnId = project.columns[0]?.id ?? "";

  const stats = projectTaskStats(project);
  const StatusMeta = projectStatusMeta[project.status];
  const StatusIcon = StatusMeta.icon;
  const normalizedTaskFilter = taskQuery.trim().toLowerCase();

  async function createProjectNote() {
    if (!project) return;
    const folderId = await ensureProjectFolder(project.name);
    beginAction({ action: "new-note", parentId: folderId }, (createdId) => {
      toggleLinkedNote(project.id, createdId);
    });
  }

  function handleAddMilestone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project || !milestoneTitle.trim()) return;
    addMilestone(project.id, milestoneTitle, milestoneDue || undefined);
    setMilestoneTitle("");
    setMilestoneDue("");
  }

  function finishDrag() {
    setDraggedTaskId(null);
    setDropTarget(null);
  }

  function allowDrop(event: DragEvent, column: string, before?: string) {
    if (!draggedTaskId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (column !== dropTarget?.column || before !== dropTarget?.before) {
      setDropTarget(before ? { column, before } : { column });
    }
  }

  function dropTask(event: DragEvent, columnId: string, before?: string) {
    if (!draggedTaskId || !project) return;
    event.preventDefault();
    event.stopPropagation();
    const found = project.columns
      .flatMap((column) => column.tasks)
      .find((item) => item.id === draggedTaskId);
    if (found && found.id !== before) {
      void moveProjectTask(project.id, found.id, columnId, before);
      setAnnouncement(
        `${found.title} moved to ${project.columns.find((c) => c.id === columnId)?.name}.`,
      );
    }
    finishDrag();
  }

  const tabs: Array<{ id: ProjectTab; label: string; count?: number; icon: typeof KanbanSquare }> =
    [
      { id: "board", label: "Board", count: stats.total, icon: KanbanSquare },
      { id: "list", label: "List", icon: List },
      { id: "timeline", label: "Timeline", icon: GanttChart },
      { id: "docs", label: "Docs", count: linkedNotes.length, icon: FileText },
      { id: "files", label: "Files", count: linkedFiles.length, icon: Paperclip },
    ];

  const showNotesDock = tab === "board" || tab === "list" || tab === "timeline";

  return (
    <Page className="project-detail-page max-w-none">
      <header className="project-detail-header">
        <div className="project-detail-heading">
          <div className="project-detail-eyebrow">
            <Link to="/projects" className="project-back-link">
              <ArrowLeft size={14} aria-hidden /> Projects
            </Link>
            <span aria-hidden className="text-muted">
              /
            </span>
            <Badge className="font-mono">{project.key}</Badge>
            <Badge tone={StatusMeta.tone} className="gap-1">
              <StatusIcon size={12} aria-hidden />
              {StatusMeta.label}
            </Badge>
            {project.archived && <Badge tone="warning">Archived</Badge>}
          </div>
          <h1>{project.name}</h1>
          <p className="project-detail-summary">{project.summary}</p>
        </div>

        <div className="project-detail-actions">
          <IconButton
            label={project.favorite ? "Remove from favorites" : "Add to favorites"}
            aria-pressed={Boolean(project.favorite)}
            onClick={() => toggleFavoriteProject(project.id)}
          >
            <Star
              size={16}
              aria-hidden
              className={project.favorite ? "fill-current text-warning" : undefined}
            />
          </IconButton>
          <IconButton
            label={project.archived ? "Restore from archive" : "Archive project"}
            onClick={() => archiveProject(project.id, !project.archived)}
          >
            {project.archived ? (
              <ArchiveRestore size={16} aria-hidden />
            ) : (
              <Archive size={16} aria-hidden />
            )}
          </IconButton>
          <Button variant="secondary" onClick={() => setEditProjectOpen(true)}>
            <Pencil size={14} aria-hidden /> Edit project
          </Button>
          <Button
            variant="primary"
            disabled={!defaultColumnId}
            onClick={() => setTaskEditor({ column: defaultColumnId })}
          >
            <Plus size={15} aria-hidden /> Add task
          </Button>
        </div>
      </header>

      {actionError && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-[13px] text-danger"
        >
          <span>{actionError}</span>
          <Button size="sm" variant="ghost" onClick={clearActionError}>
            Dismiss
          </Button>
        </div>
      )}

      <div className="project-tabs-row">
        <div className="project-tabs-bar" role="tablist" aria-label="Project views">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className="project-tab-btn"
                data-active={active}
                onClick={() => setTab(item.id)}
              >
                <Icon size={15} aria-hidden />
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="projects-tab-count">{item.count}</span>
                )}
              </button>
            );
          })}
        </div>

        {showNotesDock && (
          <Button
            size="sm"
            variant={notesDockOpen ? "primary" : "secondary"}
            aria-pressed={notesDockOpen}
            onClick={() => setNotesDockOpen((open) => !open)}
          >
            <PanelBottom size={14} aria-hidden /> Notes dock
          </Button>
        )}
      </div>

      {/* BOARD TAB */}
      {tab === "board" && (
        <div className="project-board-tab" role="tabpanel" aria-label="Board">
          <div className="board-toolbar">
            <div className="board-context">
              <h2>{project.name}</h2>
              <div
                className="board-progress"
                aria-label={`${stats.done} of ${stats.total} tasks complete`}
              >
                <span className="board-progress-track" aria-hidden>
                  <span className="board-progress-fill" style={{ width: `${stats.percent}%` }} />
                </span>
                <span className="board-progress-text">
                  {stats.done} of {stats.total} complete
                </span>
              </div>
            </div>

            <div className="board-filters">
              <label className="board-search">
                <Search aria-hidden size={15} className="board-search-icon" />
                <span className="sr-only">Search project tasks</span>
                <input
                  type="search"
                  placeholder="Search tasks…"
                  value={taskQuery}
                  onChange={(event) => setTaskQuery(event.target.value)}
                />
                {taskQuery && (
                  <button
                    type="button"
                    aria-label="Clear task search"
                    className="board-search-clear"
                    onClick={() => setTaskQuery("")}
                  >
                    <X size={13} aria-hidden />
                  </button>
                )}
              </label>

              <label className="board-select-wrap">
                <SlidersHorizontal aria-hidden size={14} className="board-select-icon" />
                <span className="sr-only">Filter tasks by priority</span>
                <select
                  value={taskPriority}
                  onChange={(event) => setTaskPriority(event.target.value)}
                >
                  <option value="all">All priorities</option>
                  {priorityOrder.map((value) => (
                    <option key={value} value={value}>
                      {priorityMeta[value].name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions */}
          <div
            role="region"
            aria-label={`${project.name} board`}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="board-scroll mt-3"
            onDragLeave={(event) => {
              if (
                !(event.relatedTarget instanceof Node) ||
                !event.currentTarget.contains(event.relatedTarget)
              )
                setDropTarget(null);
            }}
          >
            <ol aria-label="Project board columns" className="board-columns">
              {project.columns.map((column) => {
                const Icon = statusIcons[column.category];
                const headingId = `${boardId}-${column.id}`;
                const cards = column.tasks.filter(
                  (task) =>
                    (taskPriority === "all" || task.priority === taskPriority) &&
                    `${task.identifier} ${task.title} ${task.description ?? ""} ${task.tags.join(" ")}`
                      .toLowerCase()
                      .includes(normalizedTaskFilter),
                );
                return (
                  <li key={column.id} className="board-column-item">
                    <section
                      aria-labelledby={headingId}
                      className="board-column"
                      data-status={column.category}
                      data-drop={dropTarget?.column === column.id}
                      onDragOver={(event) => allowDrop(event, column.id)}
                      onDrop={(event) => dropTask(event, column.id)}
                    >
                      <header className="board-column-header">
                        <h3 id={headingId}>
                          <Icon size={16} aria-hidden /> {column.name}
                        </h3>
                        <span aria-label={`${cards.length} tasks`} className="board-count">
                          {cards.length}
                        </span>
                        <IconButton
                          label={`Add task to ${column.name}`}
                          className="board-column-header-add"
                          onClick={() => setTaskEditor({ column: column.id })}
                        >
                          <Plus aria-hidden size={16} />
                        </IconButton>
                      </header>

                      <div className="board-column-body">
                        {cards.length > 0 ? (
                          <ul className="board-cards">
                            {cards.map((task) => (
                              <li
                                key={task.id}
                                draggable
                                data-dragging={draggedTaskId === task.id}
                                data-insert={
                                  dropTarget?.before === task.id && draggedTaskId !== task.id
                                }
                                onDragStart={(event) => {
                                  event.dataTransfer.setData("text/plain", task.id);
                                  event.dataTransfer.effectAllowed = "move";
                                  setDraggedTaskId(task.id);
                                }}
                                onDragEnd={finishDrag}
                                onDragOver={(event) => allowDrop(event, column.id, task.id)}
                                onDrop={(event) => dropTask(event, column.id, task.id)}
                              >
                                <TaskCard
                                  task={task}
                                  category={column.category}
                                  onOpen={() => openTask(column.id, task)}
                                />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="board-empty">
                            {column.tasks.length ? "No matching tasks" : "No tasks in this column"}
                          </p>
                        )}

                        <button
                          type="button"
                          className="board-column-add"
                          aria-label={`Add card to ${column.name}`}
                          onClick={() => setTaskEditor({ column: column.id })}
                        >
                          <Plus size={14} aria-hidden />
                          <span>Add card</span>
                        </button>
                      </div>
                    </section>
                  </li>
                );
              })}
            </ol>
          </div>
          {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions */}
        </div>
      )}

      {/* LIST TAB */}
      {tab === "list" && (
        <div role="tabpanel" aria-label="List">
          <ProjectListView
            columns={project.columns}
            onOpenTask={openTask}
            onMoveTask={(task, destCol) => void moveProjectTask(project.id, task.id, destCol)}
            onAddTask={(columnId) => setTaskEditor({ column: columnId })}
          />
        </div>
      )}

      {/* TIMELINE TAB */}
      {tab === "timeline" && (
        <div role="tabpanel" aria-label="Timeline">
          <ProjectTimelineView
            project={project}
            onToggleMilestone={(milestoneId) => toggleMilestone(project.id, milestoneId)}
            onOpenTask={openTask}
            onAddTask={() => defaultColumnId && setTaskEditor({ column: defaultColumnId })}
          />
        </div>
      )}

      {/* DOCS TAB (Project Brief + Milestones + Linked Notes) */}
      {tab === "docs" && (
        <div className="project-overview-grid" role="tabpanel" aria-label="Docs">
          <div className="project-overview-main">
            <section className="project-panel" aria-labelledby="project-brief-heading">
              <header className="project-panel-header">
                <h2 id="project-brief-heading">Project brief</h2>
                <Button
                  size="sm"
                  variant={editingBrief ? "primary" : "secondary"}
                  onClick={() => setEditingBrief((v) => !v)}
                >
                  {editingBrief ? (
                    <>
                      <Check size={14} aria-hidden /> Done editing
                    </>
                  ) : (
                    <>
                      <Pencil size={13} aria-hidden /> Edit brief
                    </>
                  )}
                </Button>
              </header>
              <div className="project-brief-body">
                {editingBrief ? (
                  <BlockEditor
                    markdown={project.briefMd}
                    onChange={(next) => updateProject(project.id, { briefMd: next })}
                  />
                ) : (
                  <MarkdownPreview
                    markdown={project.briefMd}
                    onToggleTask={(idx) =>
                      void updateProject(
                        project.id,
                        {
                          briefMd: toggleCheckboxAtIndex(project.briefMd, idx),
                        },
                        true,
                      )
                    }
                  />
                )}
              </div>
            </section>

            <section className="project-panel" aria-labelledby="project-linked-notes-heading">
              <header className="project-panel-header">
                <h2 id="project-linked-notes-heading">
                  Linked notes <span className="projects-tab-count">{linkedNotes.length}</span>
                </h2>
                <div className="project-sub-bar-actions">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setLinkPickerOpen((open) => !open)}
                  >
                    <Link2 size={14} aria-hidden /> {linkPickerOpen ? "Close picker" : "Link notes"}
                  </Button>
                  <Button size="sm" variant="primary" onClick={createProjectNote}>
                    <Plus size={14} aria-hidden /> New note
                  </Button>
                </div>
              </header>

              {linkPickerOpen && (
                <section className="project-link-picker" aria-label="Choose notes to link">
                  <p className="project-link-picker-title">
                    Toggle notes linked to {project.name}:
                  </p>
                  <div className="project-link-picker-list">
                    {allNotes.map((note) => {
                      const linked = project.linkedNoteIds.includes(note.id);
                      const pathLabel = folderPath(noteItems, note.parentId).join(" / ") || "Notes";
                      return (
                        <label key={note.id} className="project-link-option">
                          <input
                            type="checkbox"
                            className="md-task-checkbox"
                            checked={linked}
                            onChange={() => toggleLinkedNote(project.id, note.id)}
                          />
                          <span className="project-link-option-name">{note.name}</span>
                          <span className="project-link-option-path">{pathLabel}</span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              )}

              {linkedNotes.length === 0 ? (
                <p className="project-muted-copy">
                  No notes linked yet. Link existing docs or create a new note under{" "}
                  <span className="font-mono">Projects / {project.name}</span>.
                </p>
              ) : (
                <div className="project-notes-grid">
                  {linkedNotes.map((note) => {
                    const pathLabel = ["Notes", ...folderPath(noteItems, note.parentId)].join(
                      " / ",
                    );
                    const noteStats = computeNoteStats(note.body);
                    const snippet = note.body
                      .replace(/^#+\s+/gm, "")
                      .replace(/[*`>-]/g, "")
                      .trim()
                      .slice(0, 140);
                    return (
                      <article key={note.id} className="project-note-card">
                        <div className="project-note-card-top">
                          <span className="project-note-path">
                            <FileText size={13} aria-hidden /> {pathLabel}
                          </span>
                          <IconButton
                            label={`Unlink ${note.name}`}
                            className="size-7"
                            onClick={() => toggleLinkedNote(project.id, note.id)}
                          >
                            <X size={14} aria-hidden />
                          </IconButton>
                        </div>
                        <h3>
                          <button
                            type="button"
                            className="project-note-open"
                            onClick={() => selectNote(note.id)}
                          >
                            {note.name}
                          </button>
                        </h3>
                        <p className="project-note-snippet">
                          {snippet || "Empty note — click to open in Notes."}
                        </p>
                        <footer className="project-note-meta">
                          <span>{noteStats.words} words</span>
                          {noteStats.tasksTotal > 0 && (
                            <span>
                              <Flag size={12} aria-hidden /> {noteStats.tasksDone}/
                              {noteStats.tasksTotal} tasks
                            </span>
                          )}
                        </footer>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <div className="project-overview-side">
            <section className="project-panel" aria-labelledby="project-milestones-heading">
              <header className="project-panel-header">
                <h2 id="project-milestones-heading">
                  Milestones
                  <span className="projects-tab-count">
                    {project.milestones.filter((m) => m.done).length}/{project.milestones.length}
                  </span>
                </h2>
              </header>

              {project.milestones.length > 0 ? (
                <ul className="project-milestones-list">
                  {project.milestones.map((milestone) => (
                    <li
                      key={milestone.id}
                      className="project-milestone-item"
                      data-done={milestone.done}
                    >
                      <label className="project-milestone-check">
                        <input
                          type="checkbox"
                          className="md-task-checkbox"
                          checked={milestone.done}
                          onChange={() => toggleMilestone(project.id, milestone.id)}
                        />
                        <span>{milestone.title}</span>
                      </label>
                      <div className="project-milestone-right">
                        {milestone.due && (
                          <span className="project-milestone-due">
                            <CalendarDays size={12} aria-hidden />
                            {formatTargetDate(milestone.due)}
                          </span>
                        )}
                        <IconButton
                          label={`Delete milestone ${milestone.title}`}
                          className="size-7"
                          onClick={() => deleteMilestone(project.id, milestone.id)}
                        >
                          <Trash2 size={13} aria-hidden />
                        </IconButton>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="project-muted-copy">No milestones yet.</p>
              )}

              <form className="project-milestone-form-stack" onSubmit={handleAddMilestone}>
                <label className="sr-only" htmlFor="new-milestone-title">
                  Milestone title
                </label>
                <input
                  id="new-milestone-title"
                  value={milestoneTitle}
                  onChange={(event) => setMilestoneTitle(event.target.value)}
                  placeholder="Add a milestone…"
                  maxLength={100}
                />
                <div className="project-milestone-form-row">
                  <label className="sr-only" htmlFor="new-milestone-due">
                    Milestone due date
                  </label>
                  <input
                    id="new-milestone-due"
                    type="date"
                    value={milestoneDue}
                    onChange={(event) => setMilestoneDue(event.target.value)}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    disabled={!milestoneTitle.trim()}
                  >
                    <Plus size={14} aria-hidden /> Add
                  </Button>
                </div>
              </form>
            </section>

            <section className="project-panel" aria-labelledby="project-props-heading">
              <header className="project-panel-header">
                <h2 id="project-props-heading">Properties</h2>
              </header>
              <div className="project-props-fields">
                <label>
                  <span>Status</span>
                  <select
                    value={project.status}
                    onChange={(event) =>
                      updateProject(project.id, { status: event.target.value as ProjectStatus })
                    }
                  >
                    {projectStatusOrder.map((value) => (
                      <option key={value} value={value}>
                        {projectStatusMeta[value].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Priority</span>
                  <select
                    value={project.priority}
                    onChange={(event) =>
                      updateProject(project.id, { priority: event.target.value as Priority })
                    }
                  >
                    {priorityOrder.map((value) => (
                      <option key={value} value={value}>
                        {priorityMeta[value].name} ({priorityMeta[value].short})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Target date</span>
                  <input
                    type="date"
                    value={project.targetDate ?? ""}
                    onChange={(event) =>
                      updateProject(project.id, { targetDate: event.target.value })
                    }
                  />
                </label>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* FILES TAB */}
      {tab === "files" && (
        <div className="project-files-tab" role="tabpanel" aria-label="Files">
          <div className="project-sub-bar">
            <div>
              <h2>Project files</h2>
              <p className="text-[12.5px] text-muted">
                Referenced assets associated with this project.
              </p>
            </div>
            <div className="project-sub-bar-actions">
              {visibleWorkspaceFiles.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setFilePickerOpen((open) => !open)}
                >
                  <Link2 size={14} aria-hidden /> {filePickerOpen ? "Close picker" : "Link files"}
                </Button>
              )}
              <Link to="/files" className="project-back-btn">
                Open Files explorer
              </Link>
            </div>
          </div>

          {filePickerOpen && (
            <section className="project-link-picker mb-4" aria-label="Choose files to link">
              <p className="project-link-picker-title">Toggle files linked to {project.name}:</p>
              <div className="project-link-picker-list">
                {visibleWorkspaceFiles.map((file) => {
                  const linked = project.linkedFileIds.includes(file.id);
                  return (
                    <label key={file.id} className="project-link-option">
                      <input
                        type="checkbox"
                        className="md-task-checkbox"
                        checked={linked}
                        onChange={() => void toggleLinkedFile(project.id, file.id)}
                      />
                      <span className="project-link-option-name">{file.name}</span>
                      <span className="project-link-option-path">
                        {fileTypeLabels[file.kind]} · {formatFileSize(file.size)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          )}

          {linkedFiles.length === 0 ? (
            <EmptyState
              icon={<Paperclip className="size-5" strokeWidth={1.75} />}
              title="No files linked"
              action={
                visibleWorkspaceFiles.length > 0 ? (
                  <Button variant="secondary" onClick={() => setFilePickerOpen(true)}>
                    <Link2 size={14} aria-hidden /> Link files
                  </Button>
                ) : (
                  <Link to="/files" className="project-back-btn">
                    Browse Files
                  </Link>
                )
              }
            >
              Link uploaded workspace files or upload new assets in the Files explorer.
            </EmptyState>
          ) : (
            <div className="project-files-grid">
              {linkedFiles.map((file) => (
                <article key={file.id} className="project-file-card">
                  <div className="files-thumbnail" data-kind={file.kind}>
                    <FileVisual file={file} />
                  </div>
                  <div className="project-file-meta">
                    <div className="project-file-head">
                      <strong className="truncate">{file.name}</strong>
                      <Badge>{fileTypeLabels[file.kind]}</Badge>
                    </div>
                    <p className="text-[12px] text-muted">
                      {formatFileSize(file.size)} · Updated {formatModified(file.modified)}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Collapsible Bottom Split Notes Dock (inspired by concept screenshot) */}
      {showNotesDock && (
        <ProjectNotesDock
          linkedNotes={linkedNotes}
          open={notesDockOpen}
          onToggleOpen={() => setNotesDockOpen((open) => !open)}
          onEditNote={editNote}
          onCreateNote={createProjectNote}
          onOpenFullNote={(noteId) => selectNote(noteId)}
        />
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>

      {activeEditor && (
        <TaskDialog
          editor={activeEditor}
          columns={project.columns}
          projectName={project.name}
          subtasks={liveEditingTask?.subtaskItems}
          onCreateSubtask={
            liveEditingTask
              ? (title) => void createSubtask(project.id, liveEditingTask.id, title)
              : undefined
          }
          onToggleSubtask={
            liveEditingTask
              ? (subId, done) => void toggleSubtask(project.id, liveEditingTask.id, subId, done)
              : undefined
          }
          onDeleteSubtask={
            liveEditingTask
              ? (subId) => void deleteSubtask(project.id, liveEditingTask.id, subId)
              : undefined
          }
          onClose={closeTaskEditor}
          onDelete={(task) => {
            void deleteProjectTask(project.id, task.id);
            setAnnouncement(`Deleted ${task.title}.`);
          }}
          onSave={(values, column) => {
            void saveProjectTask(project.id, column, values, liveEditingTask);
            setAnnouncement(
              liveEditingTask ? `Updated ${values.title}.` : `Created ${values.title}.`,
            );
          }}
        />
      )}

      {editProjectOpen && (
        <ProjectDialog
          project={project}
          onClose={() => setEditProjectOpen(false)}
          onDelete={(target) => {
            void (async () => {
              await deleteProject(target.id);
              void navigate("/projects");
            })();
          }}
          onSave={(values) => {
            void updateProject(project.id, {
              name: values.name,
              key: values.key,
              summary: values.summary,
              status: values.status,
              priority: values.priority,
              targetDate: values.targetDate,
              tags: values.tags,
            });
          }}
        />
      )}
    </Page>
  );
}
