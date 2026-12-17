import type { Priority, SampleTask, StatusCategory } from "../boards/sampleBoard";
import { addDays, dateFromKey, dayKey, localToday } from "../calendar/calendar-dates";
import type { WorkspaceProject } from "../projects/project-types";

export type DueBucket = "overdue" | "today" | "week" | "later" | "none";

export const bucketLabels: Record<DueBucket, string> = {
  overdue: "Overdue",
  today: "Today",
  week: "Next 7 days",
  later: "Later",
  none: "No due date",
};

export const bucketOrder: DueBucket[] = ["overdue", "today", "week", "later", "none"];

export interface WorkTask extends SampleTask {
  status: string;
  category: StatusCategory;
  projectId: string;
  projectName: string;
}

/** Every task of the active (non-archived) projects with where it lives on its board. */
export function workTasks(projects: WorkspaceProject[]): WorkTask[] {
  const tasks: WorkTask[] = [];
  for (const project of projects) {
    if (project.archived) continue;
    for (const column of project.columns) {
      for (const task of column.tasks) {
        tasks.push({
          ...task,
          status: column.name,
          category: column.category,
          projectId: project.id,
          projectName: project.name,
        });
      }
    }
  }
  return tasks;
}

/** Date-only ISO of the user's local today. */
export function todayKey(now = new Date()): string {
  return dayKey(localToday(now));
}

export function dueBucket(due: string | undefined, today: string): DueBucket {
  if (!due) return "none";
  if (due < today) return "overdue";
  if (due === today) return "today";
  const weekEnd = dayKey(addDays(dateFromKey(today), 7));
  return due <= weekEnd ? "week" : "later";
}

const priorityRank: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export interface TaskFilters {
  query: string;
  priority: Priority | "all";
  projectId: string | "all";
  /** Include tasks in a "done" column. */
  showDone: boolean;
}

export const defaultTaskFilters: TaskFilters = {
  query: "",
  priority: "all",
  projectId: "all",
  showDone: false,
};

export function filterTasks(tasks: WorkTask[], filters: TaskFilters): WorkTask[] {
  const terms = filters.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return tasks.filter((task) => {
    if (!filters.showDone && task.category === "done") return false;
    if (filters.priority !== "all" && task.priority !== filters.priority) return false;
    if (filters.projectId !== "all" && task.projectId !== filters.projectId) return false;
    if (terms.length === 0) return true;
    const haystack = [task.title, task.identifier, task.projectName, task.tags.join(" ")]
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** Groups tasks by due bucket (earliest due first, then priority, then identifier). */
export function groupByDue(
  tasks: WorkTask[],
  today: string,
): Array<{ bucket: DueBucket; tasks: WorkTask[] }> {
  const sorted = [...tasks].sort(
    (a, b) =>
      (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") ||
      priorityRank[a.priority] - priorityRank[b.priority] ||
      a.identifier.localeCompare(b.identifier),
  );
  return bucketOrder
    .map((bucket) => ({
      bucket,
      tasks: sorted.filter((task) => dueBucket(task.due, today) === bucket),
    }))
    .filter((group) => group.tasks.length > 0);
}
