import { Badge, Button, buttonClassName } from "@workspace-app/ui";
import {
  CalendarDays,
  CheckCircle2,
  FileText,
  Flag,
  FolderKanban,
  LayoutGrid,
  List,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader } from "../../components/Page";
import { PriorityBadge } from "../boards/TaskCard";
import { ProjectDialog } from "./ProjectDialog";
import { useProjectsWorkspace } from "./ProjectsWorkspace";
import {
  formatTargetDate,
  projectStatusMeta,
  projectStatusOrder,
  projectTaskStats,
  type ProjectStatus,
  type WorkspaceProject,
} from "./project-types";
import "./Projects.css";

type StatusFilter = "all" | ProjectStatus;
type ViewLayout = "grid" | "list";

function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const meta = projectStatusMeta[status];
  const Icon = meta.icon;
  return (
    <Badge tone={meta.tone} className="gap-1">
      <Icon size={12} aria-hidden />
      {meta.label}
    </Badge>
  );
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const { status: authStatus } = useAuth();
  const {
    status: loadStatus,
    loadError,
    actionError,
    projects: allProjects,
    retryLoad,
    clearActionError,
    createProject,
  } = useProjectsWorkspace();
  const projects = useMemo(() => allProjects.filter((p) => !p.archived), [allProjects]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<ViewLayout>("grid");
  const [createOpen, setCreateOpen] = useState(false);

  const normalizedQuery = query.trim().toLowerCase();

  const summary = useMemo(() => {
    let active = 0;
    let tasksDone = 0;
    let tasksTotal = 0;
    let milestonesDone = 0;
    let milestonesTotal = 0;
    const noteIds = new Set<string>();

    for (const project of projects) {
      if (project.status === "active") active += 1;
      const stats = projectTaskStats(project);
      tasksDone += stats.done;
      tasksTotal += stats.total;
      for (const m of project.milestones) {
        milestonesTotal += 1;
        if (m.done) milestonesDone += 1;
      }
      for (const noteId of project.linkedNoteIds) noteIds.add(noteId);
    }

    return {
      active,
      total: projects.length,
      tasksDone,
      tasksTotal,
      tasksPct: tasksTotal > 0 ? Math.round((tasksDone / tasksTotal) * 100) : 0,
      milestonesDone,
      milestonesTotal,
      linkedNotes: noteIds.size,
    };
  }, [projects]);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      all: projects.length,
      active: 0,
      planned: 0,
      paused: 0,
      completed: 0,
    };
    for (const project of projects) counts[project.status] += 1;
    return counts;
  }, [projects]);

  const filtered = useMemo(
    () =>
      projects.filter((project) => {
        if (statusFilter !== "all" && project.status !== statusFilter) return false;
        if (!normalizedQuery) return true;
        return `${project.key} ${project.name} ${project.summary} ${project.tags.join(" ")}`
          .toLowerCase()
          .includes(normalizedQuery);
      }),
    [projects, statusFilter, normalizedQuery],
  );

  const hasFilters = statusFilter !== "all" || Boolean(normalizedQuery);
  const isAuthenticated = authStatus === "authenticated";

  return (
    <Page className="projects-page max-w-none">
      <PageHeader
        title="Projects"
        description="Track initiatives with scoped boards, linked notes, milestones, and deliverables."
        actions={
          <>
            <Link
              to="/projects/board-preview"
              className={buttonClassName({ variant: "secondary" })}
            >
              Preview the board layout
            </Link>
            {isAuthenticated && (
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden size={16} /> New project
              </Button>
            )}
          </>
        }
      />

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

      {authStatus === "unauthenticated" ? (
        <EmptyState
          icon={<FolderKanban className="size-5" strokeWidth={1.75} />}
          title="Sign in to view projects"
          action={
            <Link to="/login?from=%2Fprojects" className={buttonClassName({ variant: "primary" })}>
              Sign in
            </Link>
          }
        >
          Projects, boards, tasks, and milestones sync across your workspace once signed in.
        </EmptyState>
      ) : authStatus === "loading" || loadStatus === "loading" ? (
        <p role="status" className="py-8 text-[13px] text-muted">
          Loading workspace projects…
        </p>
      ) : loadStatus === "error" ? (
        <EmptyState
          icon={<FolderKanban className="size-5" strokeWidth={1.75} />}
          title="Could not load projects"
          action={
            <Button variant="primary" onClick={retryLoad}>
              <RotateCcw size={14} aria-hidden /> Retry
            </Button>
          }
        >
          {loadError ?? "The API did not respond as expected."}
        </EmptyState>
      ) : (
        <>
          <section className="projects-kpis" aria-label="Portfolio overview">
            <div className="projects-kpi">
              <span className="projects-kpi-label">Active initiatives</span>
              <strong className="projects-kpi-value">
                {summary.active} <span className="projects-kpi-sub">of {summary.total}</span>
              </strong>
            </div>
            <div className="projects-kpi">
              <span className="projects-kpi-label">Tasks completed</span>
              <div className="projects-kpi-row">
                <strong className="projects-kpi-value">
                  {summary.tasksDone}/{summary.tasksTotal}
                </strong>
                <span className="projects-kpi-sub">{summary.tasksPct}%</span>
              </div>
              <div
                role="progressbar"
                aria-label="Overall tasks completed"
                aria-valuenow={summary.tasksPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="projects-progress-track"
              >
                <span style={{ width: `${summary.tasksPct}%` }} />
              </div>
            </div>
            <div className="projects-kpi">
              <span className="projects-kpi-label">Milestones hit</span>
              <strong className="projects-kpi-value">
                {summary.milestonesDone}
                <span className="projects-kpi-sub"> / {summary.milestonesTotal}</span>
              </strong>
            </div>
            <div className="projects-kpi">
              <span className="projects-kpi-label">Linked docs</span>
              <strong className="projects-kpi-value">
                {summary.linkedNotes} <span className="projects-kpi-sub">notes</span>
              </strong>
            </div>
          </section>

          <div className="projects-toolbar">
            <div
              role="group"
              aria-label="Filter projects by status"
              className="projects-status-tabs"
            >
              {(["all", ...projectStatusOrder] as StatusFilter[]).map((status) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={statusFilter === status}
                  className="projects-status-tab"
                  data-active={statusFilter === status}
                  onClick={() => setStatusFilter(status)}
                >
                  <span>{status === "all" ? "All" : projectStatusMeta[status].label}</span>
                  <span className="projects-tab-count">{statusCounts[status]}</span>
                </button>
              ))}
            </div>

            <div className="projects-toolbar-right">
              <label className="projects-search">
                <Search aria-hidden size={15} className="projects-search-icon" />
                <span className="sr-only">Search projects</span>
                <input
                  type="search"
                  placeholder="Search projects…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear project search"
                    className="projects-search-clear"
                    onClick={() => setQuery("")}
                  >
                    <X size={13} aria-hidden />
                  </button>
                )}
              </label>

              <div role="group" aria-label="Projects layout" className="projects-view-switch">
                <button
                  type="button"
                  aria-pressed={layout === "grid"}
                  aria-label="Grid view"
                  className="projects-view-btn"
                  data-active={layout === "grid"}
                  onClick={() => setLayout("grid")}
                >
                  <LayoutGrid size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-pressed={layout === "list"}
                  aria-label="List view"
                  className="projects-view-btn"
                  data-active={layout === "list"}
                  onClick={() => setLayout("list")}
                >
                  <List size={15} aria-hidden />
                </button>
              </div>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="size-5" strokeWidth={1.75} />}
              title={hasFilters ? "No matching projects" : "No projects yet"}
              action={
                hasFilters ? (
                  <Button
                    onClick={() => {
                      setStatusFilter("all");
                      setQuery("");
                    }}
                  >
                    <RotateCcw size={14} aria-hidden /> Reset filters
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => setCreateOpen(true)}>
                    <Plus size={15} aria-hidden /> Create project
                  </Button>
                )
              }
            >
              {hasFilters
                ? "Adjust the status filter or search query to see other initiatives."
                : "Create a project to group a Kanban board, specs, milestones, and files."}
            </EmptyState>
          ) : layout === "grid" ? (
            <div className="projects-grid">
              {filtered.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          ) : (
            <div className="projects-table-wrap">
              <table className="projects-table">
                <thead>
                  <tr>
                    <th scope="col">Project</th>
                    <th scope="col">Status</th>
                    <th scope="col">Priority</th>
                    <th scope="col">Progress</th>
                    <th scope="col">Target</th>
                    <th scope="col">Linked</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((project) => {
                    const stats = projectTaskStats(project);
                    return (
                      <tr key={project.id}>
                        <td>
                          <div className="projects-table-title">
                            <Badge className="font-mono">{project.key}</Badge>
                            <Link to={`/projects/${project.id}`} className="projects-table-link">
                              {project.name}
                            </Link>
                          </div>
                          <p className="projects-table-summary">{project.summary}</p>
                        </td>
                        <td>
                          <ProjectStatusBadge status={project.status} />
                        </td>
                        <td>
                          <PriorityBadge priority={project.priority} />
                        </td>
                        <td>
                          <div className="projects-table-progress">
                            <div
                              role="progressbar"
                              aria-label={`${project.name} progress`}
                              aria-valuenow={stats.percent}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="projects-progress-track"
                            >
                              <span style={{ width: `${stats.percent}%` }} />
                            </div>
                            <span>
                              {stats.done}/{stats.total} ({stats.percent}%)
                            </span>
                          </div>
                        </td>
                        <td className="text-muted">
                          {project.targetDate ? formatTargetDate(project.targetDate) : "—"}
                        </td>
                        <td>
                          <div className="projects-table-linked">
                            <span title="Linked notes">
                              <FileText size={13} aria-hidden /> {project.linkedNoteIds.length}
                            </span>
                            <span title="Linked files">
                              <Paperclip size={13} aria-hidden /> {project.linkedFileIds.length}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {createOpen && (
            <ProjectDialog
              onClose={() => setCreateOpen(false)}
              onSave={(values) => {
                void (async () => {
                  const created = await createProject(values);
                  if (created) {
                    void navigate(`/projects/${created.id}`);
                  }
                })();
              }}
            />
          )}
        </>
      )}
    </Page>
  );
}

function ProjectCard({ project }: { project: WorkspaceProject }) {
  const stats = projectTaskStats(project);
  const doneMilestones = project.milestones.filter((m) => m.done).length;

  return (
    <article className="project-card" aria-label={project.name}>
      <div className="project-card-top">
        <div className="project-card-badges">
          <Badge className="font-mono">{project.key}</Badge>
          <ProjectStatusBadge status={project.status} />
        </div>
        <PriorityBadge priority={project.priority} />
      </div>

      <h2 className="project-card-title">
        <Link to={`/projects/${project.id}`} className="project-card-link">
          {project.name}
        </Link>
      </h2>

      <p className="project-card-summary">{project.summary}</p>

      <div className="project-card-progress">
        <div className="project-card-progress-head">
          <span>
            <CheckCircle2 size={13} aria-hidden /> {stats.done} of {stats.total} tasks
          </span>
          <span className="font-mono">{stats.percent}%</span>
        </div>
        <div
          role="progressbar"
          aria-label={`${project.name} task completion`}
          aria-valuenow={stats.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="projects-progress-track"
        >
          <span style={{ width: `${stats.percent}%` }} />
        </div>
      </div>

      <footer className="project-card-footer">
        <div className="project-card-meta">
          {project.targetDate && (
            <span title="Target date">
              <CalendarDays size={13} aria-hidden />
              {formatTargetDate(project.targetDate)}
            </span>
          )}
          <span title="Linked notes">
            <FileText size={13} aria-hidden />
            {project.linkedNoteIds.length}
          </span>
          <span title="Linked files">
            <Paperclip size={13} aria-hidden />
            {project.linkedFileIds.length}
          </span>
          {project.milestones.length > 0 && (
            <span title="Milestones">
              <Flag size={13} aria-hidden />
              {doneMilestones}/{project.milestones.length}
            </span>
          )}
        </div>

        {project.tags.length > 0 && (
          <div className="project-card-tags">
            {project.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="board-tag">
                #{tag}
              </span>
            ))}
          </div>
        )}
      </footer>
    </article>
  );
}
