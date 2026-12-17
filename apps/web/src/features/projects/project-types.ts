import type {
  BoardColumnDto,
  ProjectDetailsDto,
  ProjectDto,
  ProjectMilestoneDto,
  ProjectsSnapshotDto,
  ProjectStatusDto,
  TaskDto,
  TaskSubtaskDto,
} from "@workspace-app/sdk";
import type { BadgeTone } from "@workspace-app/ui";
import { CheckCircle2, CircleDashed, PauseCircle, PlayCircle, type LucideIcon } from "lucide-react";
import type { Priority, SampleColumn, SampleTask } from "../boards/sampleBoard";

export type ProjectStatus = ProjectStatusDto;

export interface ProjectMilestone {
  id: string;
  title: string;
  /** Date-only ISO `YYYY-MM-DD`. */
  due?: string;
  done: boolean;
  rank: number;
}

export interface WorkspaceProjectTask extends SampleTask {
  columnId: string;
  rank: number;
  subtaskItems: TaskSubtaskDto[];
}

export interface WorkspaceProjectColumn extends SampleColumn {
  rank: number;
  tasks: WorkspaceProjectTask[];
}

export interface WorkspaceProject {
  id: string;
  key: string;
  name: string;
  summary: string;
  briefMd: string;
  status: ProjectStatus;
  priority: Priority;
  /** Date-only ISO `YYYY-MM-DD`. */
  targetDate?: string;
  favorite: boolean;
  archived: boolean;
  updatedAt: string;
  tags: string[];
  columns: WorkspaceProjectColumn[];
  linkedNoteIds: string[];
  linkedFileIds: string[];
  milestones: ProjectMilestone[];
}

export interface TrashedProject {
  project: WorkspaceProject;
  deletedAt: string;
}

export const projectStatusMeta: Record<
  ProjectStatus,
  { label: string; tone: BadgeTone; icon: LucideIcon }
> = {
  active: { label: "Active", tone: "accent", icon: PlayCircle },
  planned: { label: "Planned", tone: "neutral", icon: CircleDashed },
  paused: { label: "Paused", tone: "warning", icon: PauseCircle },
  completed: { label: "Completed", tone: "success", icon: CheckCircle2 },
};

export const projectStatusOrder: ProjectStatus[] = ["active", "planned", "paused", "completed"];

export function projectTaskStats(project: WorkspaceProject) {
  let total = 0;
  let done = 0;
  let inProgress = 0;
  for (const column of project.columns) {
    total += column.tasks.length;
    if (column.category === "done") done += column.tasks.length;
    if (column.category === "in_progress") inProgress += column.tasks.length;
  }
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return { total, done, inProgress, todo: total - done - inProgress, percent };
}

const targetFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatTargetDate(isoDate: string): string {
  return targetFormatter.format(new Date(`${isoDate}T00:00:00Z`));
}

export function suggestProjectKey(name: string): string {
  const words = name
    .trim()
    .replace(/[^a-zA-Z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "PRJ";
  if (words.length === 1) return (words[0] ?? "PRJ").slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
}

export function mapMilestoneDto(dto: ProjectMilestoneDto): ProjectMilestone {
  return {
    id: dto.id,
    title: dto.title,
    ...(dto.due_date ? { due: dto.due_date } : {}),
    done: dto.done,
    rank: dto.rank,
  };
}

export function mapTaskDto(dto: TaskDto): WorkspaceProjectTask {
  const total = dto.subtasks.length;
  const done = dto.subtasks.filter((s) => s.done).length;
  return {
    id: dto.id,
    identifier: dto.identifier,
    title: dto.title,
    ...(dto.description_md ? { description: dto.description_md } : {}),
    priority: dto.priority,
    ...(dto.due_date ? { due: dto.due_date } : {}),
    tags: [...dto.tags],
    ...(total > 0 ? { subtasks: { done, total } } : {}),
    columnId: dto.column_id,
    rank: dto.rank,
    subtaskItems: [...dto.subtasks].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id)),
  };
}

export function mapProjectDto(
  dto: ProjectDto,
  columns: WorkspaceProjectColumn[] = [],
  milestones: ProjectMilestone[] = [],
  linkedNoteIds: string[] = [],
  linkedFileIds: string[] = [],
): WorkspaceProject {
  return {
    id: dto.id,
    key: dto.key,
    name: dto.name,
    summary: dto.summary,
    briefMd: dto.description_md,
    status: dto.status,
    priority: dto.priority,
    ...(dto.target_date ? { targetDate: dto.target_date } : {}),
    favorite: dto.favorite,
    archived: dto.archived_at !== null,
    updatedAt: dto.updated_at,
    tags: [...dto.tags],
    columns,
    linkedNoteIds: [...linkedNoteIds],
    linkedFileIds: [...linkedFileIds],
    milestones,
  };
}

export function mapProjectDetailsDto(details: ProjectDetailsDto): WorkspaceProject {
  const tasksByColumn = new Map<string, WorkspaceProjectTask[]>();
  for (const taskDto of details.tasks) {
    const mapped = mapTaskDto(taskDto);
    const list = tasksByColumn.get(taskDto.column_id) ?? [];
    list.push(mapped);
    tasksByColumn.set(taskDto.column_id, list);
  }
  for (const list of tasksByColumn.values()) {
    list.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  }

  const columns: WorkspaceProjectColumn[] = [...details.columns]
    .sort((a: BoardColumnDto, b: BoardColumnDto) => a.rank - b.rank || a.id.localeCompare(b.id))
    .map((col) => ({
      id: col.id,
      name: col.name,
      category: col.category,
      rank: col.rank,
      tasks: tasksByColumn.get(col.id) ?? [],
    }));

  const milestones = [...details.milestones]
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
    .map(mapMilestoneDto);

  return mapProjectDto(
    details.project,
    columns,
    milestones,
    details.linked_note_ids,
    details.linked_file_ids,
  );
}

export function mapProjectsSnapshotDto(snapshot: ProjectsSnapshotDto): {
  projects: WorkspaceProject[];
  trashedProjects: TrashedProject[];
} {
  return {
    projects: snapshot.projects.map(mapProjectDetailsDto),
    trashedProjects: snapshot.trashed_projects.map((dto) => ({
      project: mapProjectDto(dto),
      deletedAt: dto.deleted_at ?? dto.updated_at,
    })),
  };
}
