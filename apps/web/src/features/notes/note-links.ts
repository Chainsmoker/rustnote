/**
 * Obsidian-style note references found in Markdown bodies, computed in the browser from the
 * notes already loaded: `[[Note title]]` / `[[Note title|label]]` links and `#tags`.
 * Fenced code blocks and inline code are never scanned.
 */

const WIKILINK_RE = /\[\[([^[\]|\n]{1,200}?)(?:\|([^[\]\n]{1,200}))?\]\]/g;
const TAG_RE = /(^|[\s(])#([\p{L}][\p{L}\p{N}_/-]{0,49})/gu;
const INLINE_CODE_RE = /(`[^`\n]*`)/;

/** Hash used by rendered wiki links so the preview can resolve them to notes. */
export const WIKILINK_HREF_PREFIX = "#wikilink:";

/** Applies `transform` to every line outside fenced code and every span outside inline code. */
function mapProse(markdown: string, transform: (text: string) => string): string {
  let inFence = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line
        .split(INLINE_CODE_RE)
        .map((part, index) => (index % 2 === 1 ? part : transform(part)))
        .join("");
    })
    .join("\n");
}

function collectProse(markdown: string, visit: (text: string) => void) {
  mapProse(markdown, (text) => {
    visit(text);
    return text;
  });
}

export function normalizeNoteTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Unique, normalized titles referenced by `[[wiki links]]` in the body. */
export function extractWikiTargets(markdown: string): string[] {
  const targets = new Set<string>();
  collectProse(markdown, (text) => {
    for (const match of text.matchAll(WIKILINK_RE)) {
      const target = normalizeNoteTitle(match[1] ?? "");
      if (target) targets.add(target);
    }
  });
  return [...targets];
}

/**
 * Rewrites `[[Title]]` into a regular Markdown link whose href carries the title, so a
 * renderer can turn it into an in-app link (or a "missing note" marker).
 */
export function linkifyWikiLinks(markdown: string): string {
  return mapProse(markdown, (text) =>
    text.replace(WIKILINK_RE, (_whole, target: string, alias: string | undefined) => {
      const title = target.trim();
      const label = (alias ?? title).trim() || title;
      return `[${label}](${WIKILINK_HREF_PREFIX}${encodeURIComponent(title)})`;
    }),
  );
}

export function wikiTitleFromHref(href: string | undefined): string | null {
  if (!href?.startsWith(WIKILINK_HREF_PREFIX)) return null;
  try {
    return decodeURIComponent(href.slice(WIKILINK_HREF_PREFIX.length));
  } catch {
    return null;
  }
}

/** Lower-cased unique `#tags` in the prose of a note ("#todo", "#area/work"). */
export function extractNoteTags(markdown: string): string[] {
  const tags = new Set<string>();
  collectProse(markdown, (text) => {
    for (const match of text.matchAll(TAG_RE)) {
      const tag = (match[2] ?? "").replace(/[-/]+$/, "").toLowerCase();
      if (tag) tags.add(tag);
    }
  });
  return [...tags];
}

export interface LinkableNote {
  id: string;
  name: string;
  body: string;
}

/** First note whose title equals `title` (case and spacing insensitive). */
export function findNoteByTitle(notes: LinkableNote[], title: string): LinkableNote | undefined {
  const wanted = normalizeNoteTitle(title);
  return notes.find((note) => normalizeNoteTitle(note.name) === wanted);
}

/** Notes (other than the target) that contain a `[[link]]` to the target's title. */
export function backlinksFor(notes: LinkableNote[], target: LinkableNote): LinkableNote[] {
  const wanted = normalizeNoteTitle(target.name);
  if (!wanted) return [];
  return notes.filter(
    (note) => note.id !== target.id && extractWikiTargets(note.body).includes(wanted),
  );
}
