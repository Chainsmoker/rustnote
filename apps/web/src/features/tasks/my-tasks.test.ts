import { describe, expect, it } from "vitest";
import type { WorkspaceProject, WorkspaceProjectTask } from "../projects/project-types";
import {
  defaultTaskFilters,
  dueBucket,
  filterTasks,
  groupByDue,
  todayKey,
  workTasks,
} from "./my-tasks";

function task(id: string, extra: Partial<WorkspaceProjectTask> = {}): WorkspaceProjectTask {
  return {
    id,
    identifier: `P-${id}`,
    title: `Task ${id}`,
    priority: "medium",
    tags: [],
    columnId: "c",
    rank: 1,
    subtaskItems: [],
    ...extra,
  };
}

function project(
  id: string,
  archived: boolean,
  columns: Array<{ category: "todo" | "in_progress" | "done"; tasks: WorkspaceProjectTask[] }>,
): WorkspaceProject {
  return {
    id,
    key: id.toUpperCase(),
    name: `Project ${id}`,
    summary: "",
    briefMd: "",
    status: "active",
    priority: "medium",
    favorite: false,
    archived,
    updatedAt: "2026-01-01T00:00:00Z",
    tags: [],
    columns: columns.map((column, index) => ({
      id: `c${index}`,
      name: column.category,
      category: column.category,
      rank: index,
      tasks: column.tasks,
    })),
    linkedNoteIds: [],
    linkedFileIds: [],
    milestones: [],
  };
}

describe("dueBucket", () => {
  const today = "2026-03-10";
  it("buckets by calendar day", () => {
    expect(dueBucket(undefined, today)).toBe("none");
    expect(dueBucket("2026-03-09", today)).toBe("overdue");
    expect(dueBucket("2026-03-10", today)).toBe("today");
    expect(dueBucket("2026-03-17", today)).toBe("week");
    expect(dueBucket("2026-03-18", today)).toBe("later");
  });

  it("formats today from the local date", () => {
    expect(todayKey(new Date(2026, 2, 5, 23, 59))).toBe("2026-03-05");
  });
});

describe("workTasks / filterTasks / groupByDue", () => {
  const projects = [
    project("a", false, [
      {
        category: "todo",
        tasks: [
          task("1", { due: "2026-03-12", priority: "low" }),
          task("2", { due: "2026-03-01", priority: "urgent", tags: ["backend"] }),
          task("3"),
        ],
      },
      { category: "done", tasks: [task("4", { due: "2026-03-02" })] },
    ]),
    project("b", true, [{ category: "todo", tasks: [task("9", { due: "2026-03-02" })] }]),
  ];

  it("skips archived projects and keeps board context", () => {
    const tasks = workTasks(projects);
    expect(tasks.map((entry) => entry.id)).toEqual(["1", "2", "3", "4"]);
    expect(tasks[0]).toMatchObject({ projectId: "a", category: "todo" });
  });

  it("hides done tasks unless asked and filters by priority, project and text", () => {
    const tasks = workTasks(projects);
    expect(filterTasks(tasks, defaultTaskFilters).map((entry) => entry.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(filterTasks(tasks, { ...defaultTaskFilters, showDone: true })).toHaveLength(4);
    expect(
      filterTasks(tasks, { ...defaultTaskFilters, priority: "urgent" }).map((entry) => entry.id),
    ).toEqual(["2"]);
    expect(
      filterTasks(tasks, { ...defaultTaskFilters, query: "BACKEND p-2" }).map((entry) => entry.id),
    ).toEqual(["2"]);
    expect(filterTasks(tasks, { ...defaultTaskFilters, projectId: "zzz" })).toEqual([]);
  });

  it("groups by due bucket in order, earliest first", () => {
    const groups = groupByDue(workTasks(projects), "2026-03-10");
    expect(groups.map((group) => [group.bucket, group.tasks.map((entry) => entry.id)])).toEqual([
      ["overdue", ["2", "4"]],
      ["week", ["1"]],
      ["none", ["3"]],
    ]);
  });
});
