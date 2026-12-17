import { describe, expect, it } from "vitest";
import type { WorkspaceProject, WorkspaceProjectTask } from "../projects/project-types";
import { calendarTasks } from "./project-calendar";

function task(id: string, due?: string): WorkspaceProjectTask {
  return {
    id,
    identifier: `P-${id}`,
    title: `Task ${id}`,
    priority: "medium",
    tags: [],
    columnId: "c",
    rank: 1,
    subtaskItems: [],
    ...(due ? { due } : {}),
  };
}

function project(id: string, archived: boolean, tasks: WorkspaceProjectTask[]): WorkspaceProject {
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
    columns: [{ id: "c", name: "Doing", category: "in_progress", rank: 1, tasks }],
    linkedNoteIds: [],
    linkedFileIds: [],
    milestones: [],
  };
}

describe("calendarTasks", () => {
  it("keeps only dated tasks of active projects, sorted by due date, with board context", () => {
    const result = calendarTasks([
      project("a", false, [task("2", "2026-03-10"), task("1"), task("3", "2026-03-02")]),
      project("b", true, [task("9", "2026-03-01")]),
    ]);
    expect(result.map((entry) => entry.id)).toEqual(["3", "2"]);
    expect(result[0]).toMatchObject({
      due: "2026-03-02",
      status: "Doing",
      category: "in_progress",
      projectId: "a",
      projectName: "Project a",
    });
  });

  it("returns nothing for workspaces without dated tasks", () => {
    expect(calendarTasks([])).toEqual([]);
    expect(calendarTasks([project("a", false, [task("1")])])).toEqual([]);
  });
});
