import type { SampleTask, StatusCategory } from "../boards/sampleBoard";
import type { WorkspaceProject } from "../projects/project-types";

/** A task with a due date, enriched with where it lives on its board. */
export type CalendarTask = SampleTask & {
  /** Date-only ISO `YYYY-MM-DD`. */
  due: string;
  /** Name of the board column the task is in. */
  status: string;
  category: StatusCategory;
  projectId: string;
  projectName: string;
};

export const statusCategories: { category: StatusCategory; label: string }[] = [
  { category: "todo", label: "To do" },
  { category: "in_progress", label: "In progress" },
  { category: "done", label: "Done" },
];

/** Every dated task of the active (non-archived) projects, ordered by due date. */
export function calendarTasks(projects: WorkspaceProject[]): CalendarTask[] {
  const tasks: CalendarTask[] = [];
  for (const project of projects) {
    if (project.archived) continue;
    for (const column of project.columns) {
      for (const task of column.tasks) {
        if (!task.due) continue;
        tasks.push({
          ...task,
          due: task.due,
          status: column.name,
          category: column.category,
          projectId: project.id,
          projectName: project.name,
        });
      }
    }
  }
  return tasks.sort(
    (a, b) => a.due.localeCompare(b.due) || a.identifier.localeCompare(b.identifier),
  );
}
