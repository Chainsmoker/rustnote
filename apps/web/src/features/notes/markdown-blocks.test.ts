import { describe, expect, it } from "vitest";
import {
  applyMarkdownFormat,
  computeNoteStats,
  extractHeadings,
  parseMarkdownBlocks,
  serializeMarkdownBlocks,
  toggleCheckboxAtIndex,
} from "./markdown-blocks";

describe("markdown-blocks", () => {
  it("parses and round-trips headings, lists, todos, quotes, code, dividers and tables", () => {
    const sample = [
      "# Title",
      "",
      "Intro paragraph with **bold** and `code`.",
      "",
      "## Checklist",
      "",
      "- [x] First done",
      "- [ ] Second open",
      "",
      "- Bullet A",
      "- Bullet B",
      "",
      "1. Step one",
      "2. Step two",
      "",
      "> Keep notes concise.",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "---",
      "",
      "| Key | Value |",
      "| --- | --- |",
      "| Mode | Local |",
    ].join("\n");

    const blocks = parseMarkdownBlocks(sample);
    expect(blocks.map((b) => b.type)).toEqual([
      "h1",
      "paragraph",
      "h2",
      "todo",
      "todo",
      "bullet",
      "bullet",
      "numbered",
      "numbered",
      "quote",
      "code",
      "divider",
      "table",
    ]);
    expect(blocks[3]?.checked).toBe(true);
    expect(blocks[4]?.checked).toBe(false);
    expect(blocks[10]?.language).toBe("ts");
    expect(serializeMarkdownBlocks(blocks)).toBe(sample);
  });

  it("extracts headings while ignoring fenced code blocks", () => {
    const md = [
      "## Overview",
      "",
      "```md",
      "## Not a real heading",
      "```",
      "",
      "### Details",
      "",
      "### Details",
    ].join("\n");

    expect(extractHeadings(md)).toEqual([
      { level: 2, text: "Overview", slug: "overview", blockIndex: 0 },
      { level: 3, text: "Details", slug: "details", blockIndex: 2 },
      { level: 3, text: "Details", slug: "details-2", blockIndex: 3 },
    ]);
  });

  it("toggles only the targeted checkbox outside code blocks", () => {
    const md = ["```md", "- [ ] Code example", "```", "", "- [x] First", "- [ ] Second"].join("\n");

    const toggled = toggleCheckboxAtIndex(md, 1);
    expect(toggled).toContain("- [ ] Code example");
    expect(toggled).toContain("- [x] First");
    expect(toggled).toContain("- [x] Second");
  });

  it("computes word, reading time and task statistics", () => {
    const stats = computeNoteStats("## Plan\n\n- [x] One\n- [ ] Two\n\nHello world");
    expect(stats.tasksDone).toBe(1);
    expect(stats.tasksTotal).toBe(2);
    expect(stats.words).toBeGreaterThan(0);
    expect(stats.readingMinutes).toBe(1);
  });

  it("wraps selections with Markdown formatting helpers", () => {
    const bold = applyMarkdownFormat("Hello world", 6, 11, "bold");
    expect(bold.text).toBe("Hello **world**");
    expect(bold.text.slice(bold.start, bold.end)).toBe("world");

    const heading = applyMarkdownFormat("Summary", 0, 7, "h2");
    expect(heading.text).toBe("## Summary");
  });
});
