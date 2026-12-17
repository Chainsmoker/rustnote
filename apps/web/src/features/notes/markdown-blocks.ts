export type BlockType =
  | "paragraph"
  | "h1"
  | "h2"
  | "h3"
  | "bullet"
  | "numbered"
  | "todo"
  | "quote"
  | "code"
  | "divider"
  | "table";

export interface MdBlock {
  id: string;
  type: BlockType;
  content: string;
  checked?: boolean;
  language?: string;
}

export interface HeadingEntry {
  level: 1 | 2 | 3;
  text: string;
  slug: string;
  blockIndex: number;
}

export interface NoteStats {
  words: number;
  characters: number;
  readingMinutes: number;
  tasksDone: number;
  tasksTotal: number;
}

export type FormatAction =
  | "h1"
  | "h2"
  | "h3"
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "link"
  | "bullet"
  | "numbered"
  | "todo"
  | "quote"
  | "codeblock"
  | "table"
  | "divider";

let blockIdCounter = 0;

export function createBlockId(): string {
  blockIdCounter += 1;
  return `blk-${blockIdCounter}`;
}

export function createBlock(
  type: BlockType,
  content = "",
  extras: { checked?: boolean; language?: string } = {},
): MdBlock {
  const block: MdBlock = { id: createBlockId(), type, content };
  if (type === "todo") block.checked = extras.checked ?? false;
  if (type === "code") block.language = extras.language ?? "";
  if (type === "table" && !content) {
    block.content = "| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |";
  }
  return block;
}

const TODO_RE = /^[-*+]\s+\[([ xX])\]\s?(.*)$/;
const BULLET_RE = /^[-*+]\s+(.*)$/;
const NUMBERED_RE = /^\d+\.\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const DIVIDER_RE = /^(?:---+|\*\*\*+|___+)\s*$/;
const FENCE_RE = /^```([\w+-]*)\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index];
  const next = lines[index + 1];
  if (!line || !next) return false;
  return line.includes("|") && TABLE_SEP_RE.test(next);
}

function isSpecialLine(lines: string[], index: number): boolean {
  const line = lines[index] ?? "";
  return (
    line.trim() === "" ||
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    DIVIDER_RE.test(line) ||
    TODO_RE.test(line) ||
    BULLET_RE.test(line) ||
    NUMBERED_RE.test(line) ||
    line.startsWith(">") ||
    isTableStart(lines, index)
  );
}

/**
 * Parses portable Markdown text into ordered semantic blocks for the block editor.
 * Preserves existing block IDs by index when re-parsing so focus stays stable.
 */
export function parseMarkdownBlocks(markdown: string, previousIds: string[] = []): MdBlock[] {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return [
      {
        id: previousIds[0] ?? createBlockId(),
        type: "paragraph",
        content: "",
      },
    ];
  }

  const lines = normalized.split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  const push = (block: Omit<MdBlock, "id">) => {
    const id = previousIds[blocks.length] ?? createBlockId();
    blocks.push({ id, ...block });
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const language = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      push({ type: "code", content: codeLines.join("\n"), language });
      continue;
    }

    if (DIVIDER_RE.test(line)) {
      push({ type: "divider", content: "" });
      i += 1;
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = (headingMatch[1] ?? "#").length;
      const type: BlockType = level === 1 ? "h1" : level === 2 ? "h2" : "h3";
      push({ type, content: headingMatch[2] ?? "" });
      i += 1;
      continue;
    }

    if (isTableStart(lines, i)) {
      const tableLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").includes("|")) {
        tableLines.push(lines[i] ?? "");
        i += 1;
      }
      push({ type: "table", content: tableLines.join("\n") });
      continue;
    }

    const todoMatch = TODO_RE.exec(line);
    if (todoMatch) {
      push({
        type: "todo",
        checked: (todoMatch[1] ?? " ").toLowerCase() === "x",
        content: todoMatch[2] ?? "",
      });
      i += 1;
      continue;
    }

    const bulletMatch = BULLET_RE.exec(line);
    if (bulletMatch) {
      push({ type: "bullet", content: bulletMatch[1] ?? "" });
      i += 1;
      continue;
    }

    const numberedMatch = NUMBERED_RE.exec(line);
    if (numberedMatch) {
      push({ type: "numbered", content: numberedMatch[1] ?? "" });
      i += 1;
      continue;
    }

    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith(">")) {
        quoteLines.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i += 1;
      }
      push({ type: "quote", content: quoteLines.join("\n") });
      continue;
    }

    const paragraphLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isSpecialLine(lines, i)) {
      paragraphLines.push(lines[i] ?? "");
      i += 1;
    }
    push({ type: "paragraph", content: paragraphLines.join("\n") });
  }

  return blocks.length > 0
    ? blocks
    : [{ id: previousIds[0] ?? createBlockId(), type: "paragraph", content: "" }];
}

function isListType(type: BlockType): boolean {
  return type === "bullet" || type === "numbered" || type === "todo";
}

/** Serializes semantic blocks back into clean, canonical Markdown. */
export function serializeMarkdownBlocks(blocks: MdBlock[]): string {
  const parts: string[] = [];
  let numberedRun = 0;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block) continue;
    const prev = blocks[i - 1];

    if (block.type === "numbered") numberedRun += 1;
    else numberedRun = 0;

    let rendered: string;
    switch (block.type) {
      case "h1":
        rendered = `# ${block.content}`;
        break;
      case "h2":
        rendered = `## ${block.content}`;
        break;
      case "h3":
        rendered = `### ${block.content}`;
        break;
      case "bullet":
        rendered = `- ${block.content}`;
        break;
      case "numbered":
        rendered = `${numberedRun}. ${block.content}`;
        break;
      case "todo":
        rendered = `- [${block.checked ? "x" : " "}] ${block.content}`;
        break;
      case "quote":
        rendered = block.content
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n");
        break;
      case "code":
        rendered = `\`\`\`${block.language ?? ""}\n${block.content}\n\`\`\``;
        break;
      case "divider":
        rendered = "---";
        break;
      case "table":
        rendered = block.content;
        break;
      case "paragraph":
        rendered = block.content;
        break;
    }

    if (parts.length === 0) {
      parts.push(rendered);
    } else if (prev && isListType(prev.type) && prev.type === block.type) {
      parts.push(`\n${rendered}`);
    } else {
      parts.push(`\n\n${rendered}`);
    }
  }

  return parts.join("");
}

export function slugifyHeading(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

/** Extracts H1-H3 headings outside fenced code blocks for the Outline panel. */
export function extractHeadings(markdown: string): HeadingEntry[] {
  const blocks = parseMarkdownBlocks(markdown);
  const counts = new Map<string, number>();
  const headings: HeadingEntry[] = [];

  blocks.forEach((block, blockIndex) => {
    if (block.type !== "h1" && block.type !== "h2" && block.type !== "h3") return;
    const text = block.content.trim();
    if (!text) return;
    const base = slugifyHeading(text);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const slug = seen === 0 ? base : `${base}-${seen + 1}`;
    const level: 1 | 2 | 3 = block.type === "h1" ? 1 : block.type === "h2" ? 2 : 3;
    headings.push({ level, text, slug, blockIndex });
  });

  return headings;
}

export function computeNoteStats(markdown: string): NoteStats {
  const trimmed = markdown.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const characters = markdown.length;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));

  let tasksDone = 0;
  let tasksTotal = 0;
  let inFence = false;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (FENCE_RE.test(line) || line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = TODO_RE.exec(line);
    if (match) {
      tasksTotal += 1;
      if ((match[1] ?? " ").toLowerCase() === "x") tasksDone += 1;
    }
  }

  return { words, characters, readingMinutes, tasksDone, tasksTotal };
}

/** Toggles the Nth GFM task checkbox outside code fences directly in Markdown source. */
export function toggleCheckboxAtIndex(markdown: string, taskIndex: number): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let current = 0;
  let inFence = false;

  const updated = lines.map((line) => {
    if (line.startsWith("```")) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    const match = /^([-*+]\s+\[)([ xX])(\]\s?.*)$/.exec(line);
    if (!match) return line;
    if (current === taskIndex) {
      current += 1;
      const nextMark = (match[2] ?? " ").toLowerCase() === "x" ? " " : "x";
      return `${match[1]}${nextMark}${match[3]}`;
    }
    current += 1;
    return line;
  });

  return updated.join("\n");
}

/** Applies a formatting toolbar action to a Markdown text selection and returns the new text and selection. */
export function applyMarkdownFormat(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  action: FormatAction,
): { text: string; start: number; end: number } {
  const selected = text.slice(selectionStart, selectionEnd);
  const before = text.slice(0, selectionStart);
  const after = text.slice(selectionEnd);

  const wrap = (prefix: string, suffix: string, fallback: string) => {
    const inner = selected || fallback;
    const next = `${before}${prefix}${inner}${suffix}${after}`;
    const start = selectionStart + prefix.length;
    return { text: next, start, end: start + inner.length };
  };

  const prefixLine = (prefix: string, fallback: string) => {
    const lineStart = before.lastIndexOf("\n") + 1;
    const lineHead = text.slice(lineStart, selectionStart);
    if (selected) {
      const transformed = selected
        .split("\n")
        .map((line) => `${prefix}${line}`)
        .join("\n");
      const next = `${before}${transformed}${after}`;
      return { text: next, start: selectionStart, end: selectionStart + transformed.length };
    }
    if (lineHead.trim() === "") {
      const next = `${text.slice(0, lineStart)}${prefix}${lineHead}${fallback}${after}`;
      const start = lineStart + prefix.length + lineHead.length;
      return { text: next, start, end: start + fallback.length };
    }
    const insertion = `\n${prefix}${fallback}`;
    const next = `${before}${insertion}${after}`;
    const start = selectionStart + 1 + prefix.length;
    return { text: next, start, end: start + fallback.length };
  };

  const insertBlock = (snippet: string, cursorOffset = snippet.length) => {
    const lead =
      before.length === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const trail = after.length === 0 || after.startsWith("\n") ? "" : "\n";
    const next = `${before}${lead}${snippet}${trail}${after}`;
    const pos = selectionStart + lead.length + cursorOffset;
    return { text: next, start: pos, end: pos };
  };

  switch (action) {
    case "h1":
      return prefixLine("# ", "Heading 1");
    case "h2":
      return prefixLine("## ", "Heading 2");
    case "h3":
      return prefixLine("### ", "Heading 3");
    case "bold":
      return wrap("**", "**", "bold text");
    case "italic":
      return wrap("*", "*", "italic text");
    case "strike":
      return wrap("~~", "~~", "strikethrough");
    case "code":
      return wrap("`", "`", "code");
    case "link": {
      const label = selected || "link text";
      const snippet = `[${label}](https://example.com)`;
      const next = `${before}${snippet}${after}`;
      const urlStart = selectionStart + label.length + 3;
      return { text: next, start: urlStart, end: urlStart + "https://example.com".length };
    }
    case "bullet":
      return prefixLine("- ", "List item");
    case "numbered":
      return prefixLine("1. ", "First item");
    case "todo":
      return prefixLine("- [ ] ", "Task item");
    case "quote":
      return prefixLine("> ", "Callout or quote");
    case "codeblock": {
      const body = selected || "// code";
      const snippet = `\`\`\`ts\n${body}\n\`\`\``;
      const lead =
        before.length === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      const trail = after.length === 0 || after.startsWith("\n") ? "" : "\n";
      const next = `${before}${lead}${snippet}${trail}${after}`;
      const start = selectionStart + lead.length + 6;
      return { text: next, start, end: start + body.length };
    }
    case "table":
      return insertBlock("| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |");
    case "divider":
      return insertBlock("---");
  }
}
