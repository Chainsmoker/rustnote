import { WorkspaceApiError, type TaskSubtaskDto } from "@workspace-app/sdk";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "../../app/auth/AuthProvider";
import type { Priority } from "../boards/sampleBoard";
import type { TaskFormValues } from "../boards/TaskDialog";
import {
  mapMilestoneDto,
  mapProjectDetailsDto,
  mapProjectDto,
  mapProjectsSnapshotDto,
  mapTaskDto,
  type ProjectStatus,
  type TrashedProject,
  type WorkspaceProject,
  type WorkspaceProjectTask,
} from "./project-types";

const BRIEF_AUTOSAVE_DEBOUNCE_MS = 350;

export type ProjectsLoadStatus = "idle" | "loading" | "ready" | "error";

export interface ProjectFormInput {
  name: string;
  key: string;
  summary: string;
  status: ProjectStatus;
  priority: Priority;
  targetDate: string;
  tags: string[];
}

export type ProjectUpdatePatch = Partial<{
  name: string;
  key: string;
  summary: string;
  briefMd: string;
  status: ProjectStatus;
  priority: Priority;
  targetDate: string;
  tags: string[];
}>;

interface ProjectsWorkspaceValue {
  status: ProjectsLoadStatus;
  loadError: string | null;
  actionError: string | null;
  projects: WorkspaceProject[];
  trashedProjects: TrashedProject[];
  retryLoad: () => void;
  clearActionError: () => void;
  createProject: (input: ProjectFormInput) => Promise<WorkspaceProject | null>;
  updateProject: (id: string, patch: ProjectUpdatePatch, immediate?: boolean) => Promise<void>;
  toggleFavoriteProject: (id: string) => Promise<void>;
  archiveProject: (id: string, archived: boolean) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  restoreProject: (id: string) => Promise<void>;
  permanentlyDeleteProject: (id: string) => Promise<void>;
  emptyTrashedProjects: () => Promise<void>;
  saveProjectTask: (
    projectId: string,
    columnId: string,
    values: TaskFormValues,
    existingTask?: WorkspaceProjectTask,
  ) => Promise<void>;
  moveProjectTask: (
    projectId: string,
    taskId: string,
    destinationColumnId: string,
    beforeTaskId?: string,
  ) => Promise<void>;
  deleteProjectTask: (projectId: string, taskId: string) => Promise<void>;
  createSubtask: (projectId: string, taskId: string, title: string) => Promise<void>;
  toggleSubtask: (
    projectId: string,
    taskId: string,
    subtaskId: string,
    done: boolean,
  ) => Promise<void>;
  deleteSubtask: (projectId: string, taskId: string, subtaskId: string) => Promise<void>;
  toggleMilestone: (projectId: string, milestoneId: string) => Promise<void>;
  addMilestone: (projectId: string, title: string, due?: string) => Promise<void>;
  deleteMilestone: (projectId: string, milestoneId: string) => Promise<void>;
  toggleLinkedNote: (projectId: string, noteId: string) => Promise<void>;
  toggleLinkedFile: (projectId: string, fileId: string) => Promise<void>;
}

const ProjectsContext = createContext<ProjectsWorkspaceValue | null>(null);

export function useProjectsWorkspace() {
  const ctx = useContext(ProjectsContext);
  if (!ctx) throw new Error("ProjectsWorkspace is missing");
  return ctx;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof WorkspaceApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function defaultBriefMarkdown(summary: string): string {
  return [
    "## Overview",
    "",
    summary.trim() || "Describe the goal, scope, and key decisions for this project.",
    "",
    "## Goals",
    "",
    "- [ ] Define initial milestones",
    "- [ ] Link specs and reference notes",
  ].join("\n");
}

function updateTaskSubtasks(
  task: WorkspaceProjectTask,
  subtaskItems: TaskSubtaskDto[],
): WorkspaceProjectTask {
  const sorted = [...subtaskItems].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  const total = sorted.length;
  const done = sorted.filter((s) => s.done).length;
  const next: WorkspaceProjectTask = {
    ...task,
    subtaskItems: sorted,
    ...(total > 0 ? { subtasks: { done, total } } : {}),
  };
  if (total === 0) delete next.subtasks;
  return next;
}

export function ProjectsWorkspace({ children }: { children: ReactNode }) {
  const { api, status: authStatus, workspace } = useAuth();
  const workspaceId = workspace?.id ?? null;

  const [status, setStatus] = useState<ProjectsLoadStatus>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [trashedProjects, setTrashedProjects] = useState<TrashedProject[]>([]);

  const workspaceIdRef = useRef<string | null>(workspaceId);
  const projectsRef = useRef<WorkspaceProject[]>(projects);
  const pendingBriefRef = useRef<Map<string, { briefMd: string; timer: number }>>(new Map());

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const persistProjectBrief = useCallback(
    async (projectId: string, briefMd: string) => {
      const wsId = workspaceIdRef.current;
      if (!wsId) return;
      try {
        const dto = await api.updateProject(wsId, projectId, { description_md: briefMd });
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  updatedAt: dto.updated_at,
                  ...(p.briefMd === briefMd ? { briefMd: dto.description_md } : {}),
                }
              : p,
          ),
        );
      } catch (err) {
        setActionError(errorMessage(err, "Failed to save project brief."));
      }
    },
    [api],
  );

  const flushPendingBriefs = useCallback(
    async (targetId?: string) => {
      const entries = targetId
        ? (() => {
            const found = pendingBriefRef.current.get(targetId);
            return found ? ([[targetId, found]] as const) : [];
          })()
        : [...pendingBriefRef.current.entries()];

      const jobs: Array<Promise<void>> = [];
      for (const [id, entry] of entries) {
        window.clearTimeout(entry.timer);
        pendingBriefRef.current.delete(id);
        jobs.push(persistProjectBrief(id, entry.briefMd));
      }
      if (jobs.length > 0) await Promise.all(jobs);
    },
    [persistProjectBrief],
  );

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
      setActionError(null);
      try {
        const snapshot = await api.getProjectsSnapshot(workspaceId);
        if (cancelled) return;
        const mapped = mapProjectsSnapshotDto(snapshot);
        setProjects(mapped.projects);
        setTrashedProjects(mapped.trashedProjects);
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        setLoadError(errorMessage(err, "Failed to load projects."));
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [api, authStatus, workspaceId, loadAttempt]);

  useEffect(() => {
    const pending = pendingBriefRef.current;
    const flushNow = () => {
      void flushPendingBriefs();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const entry of pending.values()) window.clearTimeout(entry.timer);
      pending.clear();
    };
  }, [flushPendingBriefs]);

  const retryLoad = useCallback(() => {
    setLoadAttempt((n) => n + 1);
  }, []);

  const clearActionError = useCallback(() => {
    setActionError(null);
  }, []);

  async function createProject(input: ProjectFormInput): Promise<WorkspaceProject | null> {
    const wsId = workspaceIdRef.current;
    if (!wsId) return null;
    setActionError(null);
    const summary = input.summary.trim() || "Track tasks, notes, and deliverables in one place.";
    try {
      const details = await api.createProject(wsId, {
        name: input.name.trim(),
        key: input.key.trim() || null,
        summary,
        description_md: defaultBriefMarkdown(summary),
        status: input.status,
        priority: input.priority,
        target_date: input.targetDate || null,
        tags: input.tags,
      });
      const created = mapProjectDetailsDto(details);
      setProjects((prev) => [created, ...prev]);
      return created;
    } catch (err) {
      setActionError(errorMessage(err, "Failed to create project."));
      return null;
    }
  }

  async function updateProject(id: string, patch: ProjectUpdatePatch, immediate = false) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);

    const onlyBrief =
      patch.briefMd !== undefined &&
      patch.name === undefined &&
      patch.key === undefined &&
      patch.summary === undefined &&
      patch.status === undefined &&
      patch.priority === undefined &&
      patch.targetDate === undefined &&
      patch.tags === undefined;

    if (onlyBrief && !immediate && patch.briefMd !== undefined) {
      const nextBrief = patch.briefMd;
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, briefMd: nextBrief } : p)));
      const existing = pendingBriefRef.current.get(id);
      if (existing) window.clearTimeout(existing.timer);
      const timer = window.setTimeout(() => {
        pendingBriefRef.current.delete(id);
        void persistProjectBrief(id, nextBrief);
      }, BRIEF_AUTOSAVE_DEBOUNCE_MS);
      pendingBriefRef.current.set(id, { briefMd: nextBrief, timer });
      return;
    }

    await flushPendingBriefs(id);
    try {
      const dto = await api.updateProject(wsId, id, {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.key !== undefined ? { key: patch.key } : {}),
        ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
        ...(patch.briefMd !== undefined ? { description_md: patch.briefMd } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.targetDate !== undefined ? { target_date: patch.targetDate || null } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === id
            ? mapProjectDto(dto, p.columns, p.milestones, p.linkedNoteIds, p.linkedFileIds)
            : p,
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to update project."));
    }
  }

  async function toggleFavoriteProject(id: string) {
    const wsId = workspaceIdRef.current;
    const found = projectsRef.current.find((p) => p.id === id);
    if (!wsId || !found) return;
    setActionError(null);
    try {
      const dto = await api.updateProject(wsId, id, { favorite: !found.favorite });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === id
            ? mapProjectDto(dto, p.columns, p.milestones, p.linkedNoteIds, p.linkedFileIds)
            : p,
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to update favorite status."));
    }
  }

  async function archiveProject(id: string, archived: boolean) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    await flushPendingBriefs(id);
    try {
      const dto = archived
        ? await api.archiveProject(wsId, id)
        : await api.unarchiveProject(wsId, id);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === id
            ? mapProjectDto(dto, p.columns, p.milestones, p.linkedNoteIds, p.linkedFileIds)
            : p,
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to update archive state."));
    }
  }

  async function deleteProject(id: string) {
    const wsId = workspaceIdRef.current;
    const existing = projectsRef.current.find((p) => p.id === id);
    if (!wsId || !existing) return;
    setActionError(null);
    const pending = pendingBriefRef.current.get(id);
    if (pending) {
      window.clearTimeout(pending.timer);
      pendingBriefRef.current.delete(id);
    }
    try {
      const dto = await api.trashProject(wsId, id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setTrashedProjects((prev) => [
        {
          project: mapProjectDto(
            dto,
            existing.columns,
            existing.milestones,
            existing.linkedNoteIds,
            existing.linkedFileIds,
          ),
          deletedAt: dto.deleted_at ?? dto.updated_at,
        },
        ...prev,
      ]);
    } catch (err) {
      setActionError(errorMessage(err, "Failed to move project to trash."));
    }
  }

  async function restoreProject(id: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      const details = await api.restoreProject(wsId, id);
      const restored = mapProjectDetailsDto(details);
      setTrashedProjects((prev) => prev.filter((entry) => entry.project.id !== id));
      setProjects((prev) => [restored, ...prev]);
    } catch (err) {
      setActionError(errorMessage(err, "Failed to restore project."));
    }
  }

  async function permanentlyDeleteProject(id: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      await api.permanentlyDeleteProject(wsId, id);
      setTrashedProjects((prev) => prev.filter((entry) => entry.project.id !== id));
    } catch (err) {
      setActionError(errorMessage(err, "Failed to delete project permanently."));
    }
  }

  async function emptyTrashedProjects() {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      await api.emptyProjectTrash(wsId);
      setTrashedProjects([]);
    } catch (err) {
      setActionError(errorMessage(err, "Failed to empty project trash."));
    }
  }

  async function saveProjectTask(
    projectId: string,
    columnId: string,
    values: TaskFormValues,
    existingTask?: WorkspaceProjectTask,
  ) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      if (!existingTask) {
        const dto = await api.createTask(wsId, projectId, {
          title: values.title,
          description_md: values.description,
          column_id: columnId,
          priority: values.priority,
          due_date: values.due || null,
          tags: values.tags,
        });
        const created = mapTaskDto(dto);
        setProjects((prev) =>
          prev.map((project) =>
            project.id !== projectId
              ? project
              : {
                  ...project,
                  updatedAt: dto.updated_at,
                  columns: project.columns.map((col) =>
                    col.id === created.columnId ? { ...col, tasks: [...col.tasks, created] } : col,
                  ),
                },
          ),
        );
        return;
      }

      const dto = await api.updateTask(wsId, projectId, existingTask.id, {
        title: values.title,
        description_md: values.description,
        column_id: columnId,
        priority: values.priority,
        due_date: values.due || null,
        tags: values.tags,
      });
      const updated = mapTaskDto(dto);
      setProjects((prev) =>
        prev.map((project) => {
          if (project.id !== projectId) return project;
          return {
            ...project,
            updatedAt: dto.updated_at,
            columns: project.columns.map((col) => {
              const without = col.tasks.filter((t) => t.id !== updated.id);
              if (col.id !== updated.columnId) {
                return without.length === col.tasks.length ? col : { ...col, tasks: without };
              }
              const nextTasks =
                existingTask.columnId === updated.columnId
                  ? col.tasks.map((t) => (t.id === updated.id ? updated : t))
                  : [...without, updated];
              return { ...col, tasks: nextTasks };
            }),
          };
        }),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to save task."));
    }
  }

  async function moveProjectTask(
    projectId: string,
    taskId: string,
    destinationColumnId: string,
    beforeTaskId?: string,
  ) {
    const wsId = workspaceIdRef.current;
    if (!wsId || taskId === beforeTaskId) return;
    setActionError(null);
    try {
      const outcome = await api.moveTask(wsId, projectId, taskId, {
        column_id: destinationColumnId,
        before_task_id: beforeTaskId ?? null,
      });
      const moved = mapTaskDto(outcome.task);
      const rebalanced = outcome.rebalanced_tasks ? outcome.rebalanced_tasks.map(mapTaskDto) : null;

      setProjects((prev) =>
        prev.map((project) => {
          if (project.id !== projectId) return project;
          return {
            ...project,
            updatedAt: outcome.task.updated_at,
            columns: project.columns.map((col) => {
              const filtered = col.tasks.filter((t) => t.id !== moved.id);
              if (col.id !== destinationColumnId) {
                return filtered.length === col.tasks.length ? col : { ...col, tasks: filtered };
              }
              if (rebalanced) {
                return {
                  ...col,
                  tasks: rebalanced.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id)),
                };
              }
              const nextTasks = [...filtered, moved].sort(
                (a, b) => a.rank - b.rank || a.id.localeCompare(b.id),
              );
              return { ...col, tasks: nextTasks };
            }),
          };
        }),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to move task."));
    }
  }

  async function deleteProjectTask(projectId: string, taskId: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      await api.deleteTask(wsId, projectId, taskId);
      setProjects((prev) =>
        prev.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                columns: project.columns.map((col) => ({
                  ...col,
                  tasks: col.tasks.filter((t) => t.id !== taskId),
                })),
              },
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to delete task."));
    }
  }

  async function createSubtask(projectId: string, taskId: string, title: string) {
    const wsId = workspaceIdRef.current;
    const trimmed = title.trim();
    if (!wsId || !trimmed) return;
    setActionError(null);
    try {
      const created = await api.createSubtask(wsId, projectId, taskId, { title: trimmed });
      setProjects((prev) =>
        prev.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                updatedAt: created.updated_at,
                columns: project.columns.map((col) => ({
                  ...col,
                  tasks: col.tasks.map((t) =>
                    t.id === taskId ? updateTaskSubtasks(t, [...t.subtaskItems, created]) : t,
                  ),
                })),
              },
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to add subtask."));
    }
  }

  async function toggleSubtask(
    projectId: string,
    taskId: string,
    subtaskId: string,
    done: boolean,
  ) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    setProjects((prev) =>
      prev.map((project) =>
        project.id !== projectId
          ? project
          : {
              ...project,
              columns: project.columns.map((col) => ({
                ...col,
                tasks: col.tasks.map((t) =>
                  t.id === taskId
                    ? updateTaskSubtasks(
                        t,
                        t.subtaskItems.map((s) => (s.id === subtaskId ? { ...s, done } : s)),
                      )
                    : t,
                ),
              })),
            },
      ),
    );
    try {
      const updated = await api.updateSubtask(wsId, projectId, taskId, subtaskId, { done });
      setProjects((prev) =>
        prev.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                updatedAt: updated.updated_at,
                columns: project.columns.map((col) => ({
                  ...col,
                  tasks: col.tasks.map((t) =>
                    t.id === taskId
                      ? updateTaskSubtasks(
                          t,
                          t.subtaskItems.map((s) => (s.id === subtaskId ? updated : s)),
                        )
                      : t,
                  ),
                })),
              },
        ),
      );
    } catch (err) {
      setProjects((prev) =>
        prev.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                columns: project.columns.map((col) => ({
                  ...col,
                  tasks: col.tasks.map((t) =>
                    t.id === taskId
                      ? updateTaskSubtasks(
                          t,
                          t.subtaskItems.map((s) =>
                            s.id === subtaskId ? { ...s, done: !done } : s,
                          ),
                        )
                      : t,
                  ),
                })),
              },
        ),
      );
      setActionError(errorMessage(err, "Failed to update subtask."));
    }
  }

  async function deleteSubtask(projectId: string, taskId: string, subtaskId: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      await api.deleteSubtask(wsId, projectId, taskId, subtaskId);
      setProjects((prev) =>
        prev.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                columns: project.columns.map((col) => ({
                  ...col,
                  tasks: col.tasks.map((t) =>
                    t.id === taskId
                      ? updateTaskSubtasks(
                          t,
                          t.subtaskItems.filter((s) => s.id !== subtaskId),
                        )
                      : t,
                  ),
                })),
              },
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to delete subtask."));
    }
  }

  async function toggleMilestone(projectId: string, milestoneId: string) {
    const wsId = workspaceIdRef.current;
    const project = projectsRef.current.find((p) => p.id === projectId);
    const ms = project?.milestones.find((m) => m.id === milestoneId);
    if (!wsId || !ms) return;
    const nextDone = !ms.done;
    setActionError(null);
    setProjects((prev) =>
      prev.map((p) =>
        p.id !== projectId
          ? p
          : {
              ...p,
              milestones: p.milestones.map((m) =>
                m.id === milestoneId ? { ...m, done: nextDone } : m,
              ),
            },
      ),
    );
    try {
      const dto = await api.updateMilestone(wsId, projectId, milestoneId, { done: nextDone });
      const mapped = mapMilestoneDto(dto);
      setProjects((prev) =>
        prev.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                updatedAt: dto.updated_at,
                milestones: p.milestones.map((m) => (m.id === milestoneId ? mapped : m)),
              },
        ),
      );
    } catch (err) {
      setProjects((prev) =>
        prev.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                milestones: p.milestones.map((m) =>
                  m.id === milestoneId ? { ...m, done: !nextDone } : m,
                ),
              },
        ),
      );
      setActionError(errorMessage(err, "Failed to update milestone."));
    }
  }

  async function addMilestone(projectId: string, title: string, due?: string) {
    const wsId = workspaceIdRef.current;
    const trimmed = title.trim();
    if (!wsId || !trimmed) return;
    setActionError(null);
    try {
      const dto = await api.createMilestone(wsId, projectId, {
        title: trimmed,
        due_date: due || null,
      });
      const mapped = mapMilestoneDto(dto);
      setProjects((prev) =>
        prev.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                updatedAt: dto.updated_at,
                milestones: [...p.milestones, mapped],
              },
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to create milestone."));
    }
  }

  async function deleteMilestone(projectId: string, milestoneId: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      await api.deleteMilestone(wsId, projectId, milestoneId);
      setProjects((prev) =>
        prev.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                milestones: p.milestones.filter((m) => m.id !== milestoneId),
              },
        ),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Failed to delete milestone."));
    }
  }

  async function toggleLinkedNote(projectId: string, noteId: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      const linkedNoteIds = await api.toggleProjectNoteLink(wsId, projectId, noteId);
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, linkedNoteIds } : p)));
    } catch (err) {
      setActionError(errorMessage(err, "Failed to update linked note."));
    }
  }

  async function toggleLinkedFile(projectId: string, fileId: string) {
    const wsId = workspaceIdRef.current;
    if (!wsId) return;
    setActionError(null);
    try {
      const linkedFileIds = await api.toggleProjectFileLink(wsId, projectId, fileId);
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, linkedFileIds } : p)));
    } catch (err) {
      setActionError(errorMessage(err, "Failed to update linked file."));
    }
  }

  const isAuthenticated = authStatus === "authenticated" && Boolean(workspaceId);

  return (
    <ProjectsContext.Provider
      value={{
        status: isAuthenticated ? status : "idle",
        loadError: isAuthenticated ? loadError : null,
        actionError: isAuthenticated ? actionError : null,
        projects: isAuthenticated ? projects : [],
        trashedProjects: isAuthenticated ? trashedProjects : [],
        retryLoad,
        clearActionError,
        createProject,
        updateProject,
        toggleFavoriteProject,
        archiveProject,
        deleteProject,
        restoreProject,
        permanentlyDeleteProject,
        emptyTrashedProjects,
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
      }}
    >
      {children}
    </ProjectsContext.Provider>
  );
}
