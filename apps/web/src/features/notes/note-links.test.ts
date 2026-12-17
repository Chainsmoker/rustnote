import { describe, expect, it } from "vitest";
import {
  backlinksFor,
  extractNoteTags,
  extractWikiTargets,
  findNoteByTitle,
  linkifyWikiLinks,
  wikiTitleFromHref,
} from "./note-links";

describe("wiki links", () => {
  it("extracts normalized unique targets, ignoring aliases and code", () => {
    const body = [
      "See [[Project  Plan]] and [[project plan|the plan]] and [[Other]].",
      "Inline `[[Not a link]]` is code.",
      "```",
      "[[Also not]]",
      "```",
      "Done.",
    ].join("\n");
    expect(extractWikiTargets(body)).toEqual(["project plan", "other"]);
  });

  it("rewrites links to markdown links that carry the title", () => {
    const out = linkifyWikiLinks("Go to [[Project Plan|the plan]] or [[A&B]] but not `[[x]]`.");
    expect(out).toBe(
      "Go to [the plan](#wikilink:Project%20Plan) or [A&B](#wikilink:A%26B) but not `[[x]]`.",
    );
    expect(wikiTitleFromHref("#wikilink:Project%20Plan")).toBe("Project Plan");
    expect(wikiTitleFromHref("https://example.com")).toBeNull();
    expect(wikiTitleFromHref("#wikilink:%E0%A4%A")).toBeNull();
  });

  it("keeps line numbers stable (task and heading maps depend on them)", () => {
    const body = "# Title\n\n- [ ] see [[Other]]\n";
    expect(linkifyWikiLinks(body).split("\n")).toHaveLength(body.split("\n").length);
  });

  it("finds notes by title and computes backlinks", () => {
    const plan = { id: "1", name: "Project Plan", body: "Plan." };
    const self = { id: "3", name: "Self", body: "[[Self]] and [[Project Plan]]" };
    const notes = [
      plan,
      { id: "2", name: "Meeting", body: "Discussed [[project plan]]." },
      self,
      { id: "4", name: "Elsewhere", body: "Nothing" },
    ];
    expect(findNoteByTitle(notes, "  PROJECT   plan ")?.id).toBe("1");
    expect(findNoteByTitle(notes, "Missing")).toBeUndefined();
    expect(backlinksFor(notes, plan).map((note) => note.id)).toEqual(["2", "3"]);
    expect(backlinksFor(notes, self).map((note) => note.id)).toEqual([]);
  });
});

describe("note tags", () => {
  it("finds #tags in prose only", () => {
    const body = [
      "# Heading is not a tag",
      "Meeting notes #Work and #area/home, (#todo) ok.",
      "Link https://example.com/page#anchor and `#code` stay out.",
      "```",
      "#fenced",
      "```",
      "Trailing #dash- and #2024 numbers are skipped.",
    ].join("\n");
    expect(extractNoteTags(body)).toEqual(["work", "area/home", "todo", "dash"]);
  });
});
