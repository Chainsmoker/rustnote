import { describe, expect, it } from "vitest";
import type { WorkspaceProject, WorkspaceProjectTask } from "../projects/project-types";
import { collectTags, normalizeTag } from "./tags";

function task(id: string, tags: string[]): WorkspaceProjectTask {
  return {
    id,
    identifier: `P-${id}`,
    title: `Task ${id}`,
    priority: "medium",
    tags,
    columnId: "c",
    rank: 1,
    subtaskItems: [],
  };
}

function project(
  id: string,
  archived: boolean,
  tags: string[],
  tasks: WorkspaceProjectTask[],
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
    tags,
    columns: [{ id: "c", name: "Doing", category: "in_progress", rank: 1, tasks }],
    linkedNoteIds: [],
    linkedFileIds: [],
    milestones: [],
  };
}

describe("collectTags", () => {
  it("normalizes tags", () => {
    expect(normalizeTag("  #Backend ")).toBe("backend");
  });

  it("merges project, task and note tags case-insensitively, most used first", () => {
    const projects = [
      project("a", false, ["Backend"], [task("1", ["backend", "urgent"]), task("2", [])]),
      project("b", true, ["backend"], [task("9", ["backend"])]),
    ];
    const notes = [
      { id: "n1", name: "Design", body: "About #backend and #ideas" },
      { id: "n2", name: "Plain", body: "No tags" },
    ];
    const summary = collectTags(projects, notes);
    expect(summary.map((entry) => [entry.tag, entry.entries.map((e) => e.key)])).toEqual([
      ["backend", ["project:a", "task:1", "note:n1"]],
      ["ideas", ["note:n1"]],
      ["urgent", ["task:1"]],
    ]);
    expect(summary[0]?.entries[1]?.to).toBe("/projects/a/tasks/1");
  });
});
