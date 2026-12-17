import { Badge } from "@workspace-app/ui";
import { CheckCircle2, CheckSquare, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader, Section } from "../../components/Page";
import { formatDueDate, priorityMeta, PriorityBadge } from "../boards/TaskCard";
import type { Priority } from "../boards/sampleBoard";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import "../workspace/WorkspaceViews.css";
import {
  bucketLabels,
  defaultTaskFilters,
  filterTasks,
  groupByDue,
  todayKey,
  workTasks,
  type TaskFilters,
} from "./my-tasks";

const selectClass = "h-9 rounded-md border border-border bg-surface px-2 text-[13px] text-fg";

export function MyTasksPage() {
  const { status: authStatus } = useAuth();
  const { status: loadStatus, loadError, retryLoad, projects } = useProjectsWorkspace();
  const [filters, setFilters] = useState<TaskFilters>(defaultTaskFilters);
  const today = todayKey();

  const all = useMemo(() => workTasks(projects), [projects]);
  const visible = useMemo(() => filterTasks(all, filters), [all, filters]);
  const groups = useMemo(() => groupByDue(visible, today), [visible, today]);
  const activeProjects = useMemo(() => projects.filter((project) => !project.archived), [projects]);
  const patch = (next: Partial<TaskFilters>) => setFilters((current) => ({ ...current, ...next }));

  return (
    <Page>
      <PageHeader
        title="My tasks"
        description="Every task across your projects, grouped by due date."
      />

      {authStatus !== "authenticated" ? (
        <EmptyState
          icon={<CheckSquare className="size-5" strokeWidth={1.75} />}
          title="Sign in to see your tasks"
        >
          Tasks come from the boards of your projects.
        </EmptyState>
      ) : loadStatus === "error" ? (
        <EmptyState
          icon={<RotateCcw className="size-5" strokeWidth={1.75} />}
          title="Could not load tasks"
          action={
            <button type="button" className="ws-row-link" onClick={retryLoad}>
              Try again
            </button>
          }
        >
          {loadError}
        </EmptyState>
      ) : loadStatus !== "ready" ? (
        <p role="status" className="text-[13px] text-muted">
          Loading tasks…
        </p>
      ) : (
        <>
          <form
            role="search"
            aria-label="Filter tasks"
            className="mb-6 flex flex-wrap items-center gap-2"
            onSubmit={(event) => event.preventDefault()}
          >
            <input
              type="search"
              aria-label="Filter tasks by text"
              placeholder="Filter by title, key, project or tag"
              value={filters.query}
              onChange={(event) => patch({ query: event.target.value })}
              className="h-9 min-w-48 flex-1 rounded-md border border-border bg-surface px-3 text-[13px] text-fg placeholder:text-muted"
            />
            <select
              aria-label="Project"
              value={filters.projectId}
              onChange={(event) => patch({ projectId: event.target.value })}
              className={selectClass}
            >
              <option value="all">All projects</option>
              {activeProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Priority"
              value={filters.priority}
              onChange={(event) => patch({ priority: event.target.value as Priority | "all" })}
              className={selectClass}
            >
              <option value="all">Any priority</option>
              {(Object.keys(priorityMeta) as Priority[]).map((priority) => (
                <option key={priority} value={priority}>
                  {priorityMeta[priority].name}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-[13px] text-fg">
              <input
                type="checkbox"
                checked={filters.showDone}
                onChange={(event) => patch({ showDone: event.target.checked })}
              />
              Show completed
            </label>
          </form>

          {all.length === 0 ? (
            <EmptyState
              icon={<CheckSquare className="size-5" strokeWidth={1.75} />}
              title="No tasks yet"
            >
              Add tasks to a project board and they will be listed here.{" "}
              <Link to="/projects" className="ws-row-link">
                Open projects
              </Link>
            </EmptyState>
          ) : groups.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="size-5" strokeWidth={1.75} />}
              title="Nothing to do"
            >
              No task matches these filters.
            </EmptyState>
          ) : (
            <div aria-live="polite">
              {groups.map((group) => (
                <Section
                  key={group.bucket}
                  title={`${bucketLabels[group.bucket]} (${group.tasks.length})`}
                >
                  <ul className="ws-list" aria-label={bucketLabels[group.bucket]}>
                    {group.tasks.map((task) => (
                      <li key={task.id} className="ws-list-row">
                        <CheckSquare size={16} aria-hidden className="ws-row-icon" />
                        <div className="ws-row-main">
                          <div className="ws-row-title-line">
                            <Badge className="font-mono">{task.identifier}</Badge>
                            <Link
                              to={`/projects/${task.projectId}/tasks/${task.id}`}
                              className="ws-row-link"
                            >
                              {task.title}
                            </Link>
                            <PriorityBadge priority={task.priority} />
                          </div>
                          <p className="ws-row-sub">
                            {task.projectName} · {task.status}
                            {task.due ? ` · due ${formatDueDate(task.due)}` : ""}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Section>
              ))}
            </div>
          )}
        </>
      )}
    </Page>
  );
}
