/**
 * ILLUSTRATIVE SAMPLE DATA — not user data and never persisted.
 *
 * Used by workspace previews to review density, hierarchy and both themes
 * before real boards exist. Remove once boards are backed by storage.
 */

export type Priority = "urgent" | "high" | "medium" | "low";
export type StatusCategory = "todo" | "in_progress" | "done";

export interface SampleTask {
  id: string;
  identifier: string;
  title: string;
  description?: string;
  priority: Priority;
  /** Date-only due date (no time zone), ISO `YYYY-MM-DD`. */
  due?: string;
  tags: string[];
  subtasks?: { done: number; total: number };
}

export interface SampleColumn {
  id: string;
  name: string;
  category: StatusCategory;
  tasks: SampleTask[];
}

export const sampleBoard: SampleColumn[] = [
  {
    id: "todo",
    name: "To do",
    category: "todo",
    tasks: [
      {
        id: "s1",
        identifier: "SMP-1",
        title: "Outline onboarding flow",
        description: "Map first-run workspace creation, empty states, and local storage notice.",
        priority: "high",
        due: "2026-02-03",
        tags: ["design"],
      },
      {
        id: "s2",
        identifier: "SMP-2",
        title: "Improve search relevance",
        description: "Rank exact title matches above body and tag hits across notes and tasks.",
        priority: "medium",
        tags: ["search"],
        subtasks: { done: 1, total: 4 },
      },
      {
        id: "s3",
        identifier: "SMP-3",
        title: "Polish narrow-screen layout",
        priority: "low",
        tags: ["ui"],
      },
    ],
  },
  {
    id: "in-progress",
    name: "In progress",
    category: "in_progress",
    tasks: [
      {
        id: "s4",
        identifier: "SMP-4",
        title: "Markdown editor preview mode",
        description: "Support clean source/preview toggle with sanitized HTML rendering.",
        priority: "urgent",
        due: "2026-01-28",
        tags: ["notes"],
        subtasks: { done: 2, total: 3 },
      },
      {
        id: "s5",
        identifier: "SMP-5",
        title: "Keyboard reordering for cards",
        description: "Allow moving tasks across columns without pointer drag.",
        priority: "high",
        tags: ["boards", "a11y"],
      },
    ],
  },
  {
    id: "done",
    name: "Done",
    category: "done",
    tasks: [
      {
        id: "s6",
        identifier: "SMP-6",
        title: "Theme tokens and contrast checks",
        priority: "medium",
        tags: ["design"],
      },
      { id: "s7", identifier: "SMP-7", title: "Command palette", priority: "low", tags: ["ui"] },
    ],
  },
];
