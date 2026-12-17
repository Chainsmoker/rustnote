import { Check, Copy } from "lucide-react";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { Link } from "react-router";
import remarkGfm from "remark-gfm";
import { slugifyHeading } from "./markdown-blocks";
import { linkifyWikiLinks, wikiTitleFromHref } from "./note-links";

const TaskIndexContext = createContext<number | undefined>(undefined);

function TaskCheckbox({
  checked,
  onToggleTask,
}: {
  checked: boolean;
  onToggleTask?: ((taskIndex: number) => void) | undefined;
}) {
  const taskIndex = useContext(TaskIndexContext);
  if (onToggleTask && taskIndex !== undefined) {
    return (
      <input
        type="checkbox"
        className="md-task-checkbox"
        checked={checked}
        aria-label={`Toggle task ${taskIndex + 1}`}
        onChange={() => onToggleTask(taskIndex)}
      />
    );
  }
  return (
    <input
      type="checkbox"
      className="md-task-checkbox"
      checked={checked}
      aria-label={checked ? "Completed task" : "Open task"}
      disabled
      readOnly
    />
  );
}

function CodeFence({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span className="md-code-lang">{language || "text"}</span>
        <button type="button" className="md-code-copy" onClick={() => void copy()}>
          {copied ? (
            <>
              <Check size={12} aria-hidden /> Copied
            </>
          ) : (
            <>
              <Copy size={12} aria-hidden /> Copy
            </>
          )}
        </button>
      </div>
      {/* Focusable so keyboard users can scroll wide code blocks horizontally. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** Precomputes line-to-task-index and line-to-heading-slug maps for pure rendering. */
function buildLineMaps(markdown: string) {
  const taskLineToIndex = new Map<number, number>();
  const headingLineToSlug = new Map<number, string>();
  const slugCounts = new Map<string, number>();

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  let taskIdx = 0;

  lines.forEach((line, idx) => {
    const lineNumber = idx + 1;
    if (line.startsWith("```")) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;

    if (/^[-*+]\s+\[[ xX]\]\s?/.test(line)) {
      taskLineToIndex.set(lineNumber, taskIdx);
      taskIdx += 1;
      return;
    }

    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const text = (headingMatch[2] ?? "").trim();
      if (!text) return;
      const base = slugifyHeading(text);
      const seen = slugCounts.get(base) ?? 0;
      slugCounts.set(base, seen + 1);
      headingLineToSlug.set(lineNumber, seen === 0 ? base : `${base}-${seen + 1}`);
    }
  });

  return { taskLineToIndex, headingLineToSlug };
}

function extractText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(extractText).join("");
  if (children && typeof children === "object" && "props" in children) {
    const props = (children as { props?: { children?: ReactNode } }).props;
    return extractText(props?.children);
  }
  return "";
}

export function MarkdownPreview({
  markdown,
  onToggleTask,
  emptyMessage = "Nothing written yet. Switch to Blocks or Markdown to start writing.",
  className = "",
  resolveNoteLink,
}: {
  markdown: string;
  onToggleTask?: (taskIndex: number) => void;
  /**
   * Enables `[[Note title]]` links: returns the id of the note with that title, or null when
   * there is none (rendered as a marked, non-clickable reference).
   */
  resolveNoteLink?: (title: string) => string | null;
  emptyMessage?: string;
  className?: string;
}) {
  const { taskLineToIndex, headingLineToSlug } = useMemo(() => buildLineMaps(markdown), [markdown]);

  const components = useMemo<Components>(
    () => ({
      h1: ({ node, children, ...props }) => {
        const line = node?.position?.start.line;
        const slug = line ? headingLineToSlug.get(line) : undefined;
        return (
          <h1 id={slug ? `note-heading-${slug}` : undefined} {...props}>
            {children}
          </h1>
        );
      },
      h2: ({ node, children, ...props }) => {
        const line = node?.position?.start.line;
        const slug = line ? headingLineToSlug.get(line) : undefined;
        return (
          <h2 id={slug ? `note-heading-${slug}` : undefined} {...props}>
            {children}
          </h2>
        );
      },
      h3: ({ node, children, ...props }) => {
        const line = node?.position?.start.line;
        const slug = line ? headingLineToSlug.get(line) : undefined;
        return (
          <h3 id={slug ? `note-heading-${slug}` : undefined} {...props}>
            {children}
          </h3>
        );
      },
      a: ({ href, children, ...props }) => {
        const wikiTitle = wikiTitleFromHref(href);
        if (wikiTitle !== null) {
          const noteId = resolveNoteLink?.(wikiTitle) ?? null;
          return noteId ? (
            <Link to={`/notes/${noteId}`} className="md-wikilink">
              {children}
            </Link>
          ) : (
            <span className="md-wikilink md-wikilink-missing" title="No note has this title yet">
              {children}
            </span>
          );
        }
        const external = Boolean(href && /^https?:\/\//i.test(href));
        return (
          <a
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
            {...props}
          >
            {children}
          </a>
        );
      },
      li: ({ node, children, ...props }) => {
        const line = node?.position?.start.line;
        const taskIndex = line !== undefined ? taskLineToIndex.get(line) : undefined;
        if (taskIndex !== undefined) {
          return (
            <li {...props}>
              <TaskIndexContext.Provider value={taskIndex}>{children}</TaskIndexContext.Provider>
            </li>
          );
        }
        return <li {...props}>{children}</li>;
      },
      table: ({ children, ...props }) => (
        <div className="md-table-wrap">
          <table {...props}>{children}</table>
        </div>
      ),
      pre: ({ children }) => {
        const codeChild = Array.isArray(children) ? children[0] : children;
        if (codeChild && typeof codeChild === "object" && "props" in codeChild) {
          const codeProps = (codeChild as { props?: { className?: string; children?: ReactNode } })
            .props;
          const classNameStr = codeProps?.className ?? "";
          const langMatch = /language-([\w+-]+)/.exec(classNameStr);
          const rawCode = extractText(codeProps?.children).replace(/\n$/, "");
          return <CodeFence language={langMatch?.[1] ?? ""} code={rawCode} />;
        }
        return <pre>{children}</pre>;
      },
      input: ({ type, checked, ...props }) => {
        if (type !== "checkbox") return <input type={type} checked={checked} {...props} />;
        return <TaskCheckbox checked={Boolean(checked)} onToggleTask={onToggleTask} />;
      },
    }),
    [headingLineToSlug, onToggleTask, resolveNoteLink, taskLineToIndex],
  );

  if (!markdown.trim()) {
    return <p className={`md-preview-empty ${className}`}>{emptyMessage}</p>;
  }

  return (
    <div className={`md-preview ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {resolveNoteLink ? linkifyWikiLinks(markdown) : markdown}
      </ReactMarkdown>
    </div>
  );
}
