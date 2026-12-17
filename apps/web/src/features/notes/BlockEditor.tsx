import { IconButton } from "@workspace-app/ui";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Code2,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Minus,
  Pencil,
  Pilcrow,
  Plus,
  Quote,
  Table,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  createBlock,
  parseMarkdownBlocks,
  serializeMarkdownBlocks,
  slugifyHeading,
  type BlockType,
  type MdBlock,
} from "./markdown-blocks";

interface BlockOption {
  type: BlockType;
  label: string;
  hint: string;
  keywords: string;
  icon: LucideIcon;
}

const BLOCK_OPTIONS: BlockOption[] = [
  {
    type: "paragraph",
    label: "Text",
    hint: "Plain paragraph",
    keywords: "p text body",
    icon: Pilcrow,
  },
  { type: "h1", label: "Heading 1", hint: "# Large section", keywords: "h1 title", icon: Heading1 },
  { type: "h2", label: "Heading 2", hint: "## Section", keywords: "h2 subtitle", icon: Heading2 },
  { type: "h3", label: "Heading 3", hint: "### Subsection", keywords: "h3 small", icon: Heading3 },
  {
    type: "todo",
    label: "To-do list",
    hint: "- [ ] Checkbox",
    keywords: "task check todo",
    icon: CheckSquare,
  },
  {
    type: "bullet",
    label: "Bullet list",
    hint: "- List item",
    keywords: "ul bullet list",
    icon: List,
  },
  {
    type: "numbered",
    label: "Numbered list",
    hint: "1. Ordered item",
    keywords: "ol number list",
    icon: ListOrdered,
  },
  {
    type: "quote",
    label: "Quote",
    hint: "> Callout note",
    keywords: "blockquote callout",
    icon: Quote,
  },
  {
    type: "code",
    label: "Code block",
    hint: "``` Fenced code",
    keywords: "code snippet fence",
    icon: Code2,
  },
  {
    type: "table",
    label: "Table",
    hint: "| Columns | Rows |",
    keywords: "grid table gfm",
    icon: Table,
  },
  {
    type: "divider",
    label: "Divider",
    hint: "--- Section break",
    keywords: "hr rule line",
    icon: Minus,
  },
];

const QUICK_ADD_TYPES: BlockType[] = ["h2", "todo", "bullet", "quote", "code", "table"];

const INLINE_MD_RE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|~~[^~]+~~|\[[^\]]+\]\([^)]+\))/;

const PLACEHOLDERS: Record<BlockType, string> = {
  paragraph: "Type '/' for commands, or write Markdown…",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  bullet: "List item",
  numbered: "List item",
  todo: "To-do item",
  quote: "Quote or callout…",
  code: "Write code…",
  divider: "",
  table: "| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |",
};

function AutoTextarea({
  value,
  placeholder,
  ariaLabel,
  className,
  textareaRef,
  onChange,
  onKeyDown,
  onFocus,
  onBlur,
}: {
  value: string;
  placeholder: string;
  ariaLabel: string;
  className: string;
  textareaRef?: (el: HTMLTextAreaElement | null) => void;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(el.scrollHeight, 24)}px`;
  }, [value]);

  return (
    <textarea
      ref={(el) => {
        innerRef.current = el;
        textareaRef?.(el);
      }}
      rows={1}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={className}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  );
}

function CodeBlockEditor({
  block,
  textareaRef,
  onChangeContent,
  onChangeLanguage,
  onFocus,
  onBlur,
}: {
  block: MdBlock;
  textareaRef: (el: HTMLTextAreaElement | null) => void;
  onChangeContent: (value: string) => void;
  onChangeLanguage: (language: string) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(block.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable.
    }
  }

  return (
    <div className="block-code-surface">
      <div className="block-code-header">
        <input
          type="text"
          aria-label="Code language"
          className="block-code-lang"
          value={block.language ?? ""}
          placeholder="plain text"
          maxLength={24}
          onChange={(event) => onChangeLanguage(event.target.value.replace(/\s+/g, ""))}
        />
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
      <AutoTextarea
        value={block.content}
        placeholder={PLACEHOLDERS.code}
        ariaLabel="Code block content"
        className="block-input block-input-code"
        textareaRef={textareaRef}
        onChange={onChangeContent}
        onFocus={onFocus}
        onBlur={onBlur}
      />
    </div>
  );
}

function computeBlockMeta(blocks: MdBlock[]) {
  const headingSlugCounts = new Map<string, number>();
  const result: Array<{ itemNumber: number; headingAnchorId: string | undefined }> = [];
  let numberedCounter = 0;

  for (const block of blocks) {
    if (block.type === "numbered") numberedCounter += 1;
    else numberedCounter = 0;

    let headingAnchorId: string | undefined;
    if (block.type === "h1" || block.type === "h2" || block.type === "h3") {
      const text = block.content.trim();
      if (text) {
        const base = slugifyHeading(text);
        const seen = headingSlugCounts.get(base) ?? 0;
        headingSlugCounts.set(base, seen + 1);
        headingAnchorId = `note-heading-${seen === 0 ? base : `${base}-${seen + 1}`}`;
      }
    }

    result.push({ itemNumber: numberedCounter, headingAnchorId });
  }

  return result;
}

export function BlockEditor({
  markdown,
  onChange,
}: {
  markdown: string;
  onChange: (nextMarkdown: string) => void;
}) {
  const lastEmittedRef = useRef<string | null>(null);
  const [blocks, setBlocks] = useState<MdBlock[]>(() => parseMarkdownBlocks(markdown));
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [activeMenu, setActiveMenu] = useState<{
    blockId: string;
    kind: "actions" | "insert";
  } | null>(null);
  const [slashState, setSlashState] = useState<{ blockId: string; index: number } | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropBeforeId, setDropBeforeId] = useState<string | null>(null);
  const inputRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocusRef = useRef<{ id: string; caret?: "start" | "end" } | null>(null);

  // Sync external markdown changes (e.g. switching notes or editing in Split/Source view).
  useEffect(() => {
    if (lastEmittedRef.current === markdown) return;
    lastEmittedRef.current = markdown;
    setBlocks((current) =>
      parseMarkdownBlocks(
        markdown,
        current.map((b) => b.id),
      ),
    );
    setActiveMenu(null);
    setSlashState(null);
  }, [markdown]);

  // Focus newly inserted/focused blocks after render.
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const el = inputRefs.current.get(pending.id);
    if (!el) return;
    pendingFocusRef.current = null;
    el.focus();
    const pos = pending.caret === "start" ? 0 : el.value.length;
    el.setSelectionRange(pos, pos);
  });

  // Dismiss block popovers on outside click or Escape.
  useEffect(() => {
    if (!activeMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest(".block-popover, .block-gutter")) return;
      setActiveMenu(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setActiveMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeMenu]);

  function commit(nextBlocks: MdBlock[]) {
    const safe = nextBlocks.length > 0 ? nextBlocks : [createBlock("paragraph")];
    const serialized = serializeMarkdownBlocks(safe);
    lastEmittedRef.current = serialized;
    setBlocks(safe);
    onChange(serialized);
  }

  function focusBlock(id: string, caret: "start" | "end" = "end") {
    setFocusedId(id);
    pendingFocusRef.current = { id, caret };
  }

  function updateBlock(id: string, patch: Partial<MdBlock>) {
    commit(blocks.map((block) => (block.id === id ? { ...block, ...patch } : block)));
  }

  function insertBlockAfter(afterIndex: number, type: BlockType) {
    const created = createBlock(type);
    const next = [...blocks];
    next.splice(afterIndex + 1, 0, created);
    if (type === "divider") {
      const followUp = createBlock("paragraph");
      next.splice(afterIndex + 2, 0, followUp);
      commit(next);
      focusBlock(followUp.id, "start");
    } else {
      commit(next);
      focusBlock(created.id, "end");
    }
    setActiveMenu(null);
    setSlashState(null);
  }

  function transformBlock(id: string, type: BlockType, clearContent = false) {
    const index = blocks.findIndex((b) => b.id === id);
    if (index === -1) return;
    const current = blocks[index];
    if (!current) return;

    const updated: MdBlock = {
      id: current.id,
      type,
      content:
        type === "divider"
          ? ""
          : type === "table" && !current.content.includes("|")
            ? "| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |"
            : clearContent
              ? ""
              : current.content,
    };
    if (type === "todo") updated.checked = current.checked ?? false;
    if (type === "code") updated.language = current.language ?? "";

    const next = blocks.map((b) => (b.id === id ? updated : b));
    if (type === "divider") {
      const followUp = createBlock("paragraph");
      next.splice(index + 1, 0, followUp);
      commit(next);
      focusBlock(followUp.id, "start");
    } else {
      commit(next);
      focusBlock(id, "end");
    }
    setActiveMenu(null);
    setSlashState(null);
  }

  function deleteBlock(id: string) {
    const index = blocks.findIndex((b) => b.id === id);
    if (index === -1) return;
    if (blocks.length === 1) {
      commit([{ ...createBlock("paragraph"), id }]);
      focusBlock(id, "start");
      setActiveMenu(null);
      return;
    }
    const next = blocks.filter((b) => b.id !== id);
    const target = next[Math.max(0, index - 1)];
    commit(next);
    if (target && target.type !== "divider") focusBlock(target.id, "end");
    setActiveMenu(null);
  }

  function duplicateBlock(id: string) {
    const index = blocks.findIndex((b) => b.id === id);
    const source = blocks[index];
    if (!source) return;
    const copy = createBlock(source.type, source.content, {
      ...(source.checked !== undefined ? { checked: source.checked } : {}),
      ...(source.language !== undefined ? { language: source.language } : {}),
    });
    const next = [...blocks];
    next.splice(index + 1, 0, copy);
    commit(next);
    if (copy.type !== "divider") focusBlock(copy.id, "end");
    setActiveMenu(null);
  }

  function moveBlock(id: string, delta: -1 | 1) {
    const index = blocks.findIndex((b) => b.id === id);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(target, 0, item);
    commit(next);
    setActiveMenu(null);
  }

  function reorderBlock(sourceId: string, beforeId: string) {
    if (sourceId === beforeId) return;
    const sourceIndex = blocks.findIndex((b) => b.id === sourceId);
    const targetIndex = blocks.findIndex((b) => b.id === beforeId);
    if (sourceIndex === -1 || targetIndex === -1) return;
    const next = [...blocks];
    const [moved] = next.splice(sourceIndex, 1);
    if (!moved) return;
    const insertAt = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
    next.splice(insertAt, 0, moved);
    commit(next);
  }

  function handleTextChange(block: MdBlock, value: string) {
    // Markdown live auto-shortcuts at the start of a paragraph block.
    if (block.type === "paragraph") {
      if (value === "# ") return transformBlock(block.id, "h1", true);
      if (value === "## ") return transformBlock(block.id, "h2", true);
      if (value === "### ") return transformBlock(block.id, "h3", true);
      if (value === "- " || value === "* ") return transformBlock(block.id, "bullet", true);
      if (value === "1. ") return transformBlock(block.id, "numbered", true);
      if (value === "[] " || value === "[ ] ") return transformBlock(block.id, "todo", true);
      if (value === "> ") return transformBlock(block.id, "quote", true);
      if (value === "```") return transformBlock(block.id, "code", true);
      if (value === "---") return transformBlock(block.id, "divider", true);

      if (value.startsWith("/") && !value.includes("\n") && value.length <= 20) {
        setSlashState({ blockId: block.id, index: 0 });
      } else if (slashState?.blockId === block.id) {
        setSlashState(null);
      }
    }

    updateBlock(block.id, { content: value });
  }

  function getSlashMatches(block: MdBlock): BlockOption[] {
    const query = block.content.slice(1).trim().toLowerCase();
    if (!query) return BLOCK_OPTIONS;
    return BLOCK_OPTIONS.filter((opt) =>
      `${opt.label} ${opt.hint} ${opt.keywords}`.toLowerCase().includes(query),
    );
  }

  function handleBlockKeyDown(
    event: KeyboardEvent<HTMLTextAreaElement>,
    block: MdBlock,
    index: number,
  ) {
    const slashOpen = slashState?.blockId === block.id && block.content.startsWith("/");
    if (slashOpen) {
      const matches = getSlashMatches(block);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashState({
          blockId: block.id,
          index: matches.length ? (slashState.index + 1) % matches.length : 0,
        });
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashState({
          blockId: block.id,
          index: matches.length ? (slashState.index - 1 + matches.length) % matches.length : 0,
        });
        return;
      }
      if (event.key === "Enter" && matches[slashState.index]) {
        event.preventDefault();
        const chosen = matches[slashState.index];
        if (chosen) transformBlock(block.id, chosen.type, true);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setSlashState(null);
        return;
      }
    }

    // Enter splits/creates a new block cleanly (Shift+Enter adds soft line break).
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      block.type !== "code" &&
      block.type !== "table"
    ) {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;

      // Pressing Enter on an empty list/todo item exits the list back to paragraph.
      if (
        (block.type === "bullet" || block.type === "numbered" || block.type === "todo") &&
        block.content.trim() === ""
      ) {
        transformBlock(block.id, "paragraph", true);
        return;
      }

      const before = block.content.slice(0, start);
      const after = block.content.slice(end);
      const nextType: BlockType =
        block.type === "bullet" || block.type === "numbered" || block.type === "todo"
          ? block.type
          : "paragraph";
      const created = createBlock(nextType, after);
      const next = blocks.map((b) => (b.id === block.id ? { ...b, content: before } : b));
      next.splice(index + 1, 0, created);
      commit(next);
      focusBlock(created.id, "start");
      return;
    }

    // Backspace at start of an empty block turns formatted block into paragraph, or deletes empty paragraph.
    if (
      event.key === "Backspace" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0 &&
      block.content === ""
    ) {
      event.preventDefault();
      if (block.type !== "paragraph") {
        transformBlock(block.id, "paragraph", true);
      } else if (blocks.length > 1) {
        deleteBlock(block.id);
      }
      return;
    }

    // Arrow navigation between blocks when at edges.
    if (
      event.key === "ArrowUp" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0 &&
      index > 0
    ) {
      const prev = blocks[index - 1];
      if (prev && prev.type !== "divider") {
        event.preventDefault();
        focusBlock(prev.id, "end");
      }
    } else if (
      event.key === "ArrowDown" &&
      event.currentTarget.selectionStart === block.content.length &&
      event.currentTarget.selectionEnd === block.content.length &&
      index < blocks.length - 1
    ) {
      const next = blocks[index + 1];
      if (next && next.type !== "divider") {
        event.preventDefault();
        focusBlock(next.id, "start");
      }
    }
  }

  // Precompute numbered list counters and heading anchor slugs purely for rendering.
  const blockMeta = useMemo(() => computeBlockMeta(blocks), [blocks]);

  return (
    <div className="block-editor" role="region" aria-label="Block editor">
      {/* Pointer drag operates on block rows; every block also has keyboard-accessible Move up/down actions. */}
      {/* eslint-disable jsx-a11y/no-static-element-interactions */}
      <div className="block-list">
        {blocks.map((block, index) => {
          const { itemNumber, headingAnchorId } = blockMeta[index] ?? {
            itemNumber: 0,
            headingAnchorId: undefined,
          };

          const isFocused = focusedId === block.id;
          const hasInlineFormatting =
            !isFocused &&
            block.content.trim().length > 0 &&
            (block.type === "paragraph" ||
              block.type === "bullet" ||
              block.type === "numbered" ||
              block.type === "todo" ||
              block.type === "quote") &&
            INLINE_MD_RE.test(block.content);

          const slashOpen = slashState?.blockId === block.id && block.content.startsWith("/");
          const slashMatches = slashOpen ? getSlashMatches(block) : [];
          const menuOpen = activeMenu?.blockId === block.id ? activeMenu.kind : null;

          const handleDragOver = (event: DragEvent) => {
            if (!draggedId || draggedId === block.id) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            if (dropBeforeId !== block.id) setDropBeforeId(block.id);
          };

          const handleDrop = (event: DragEvent) => {
            if (!draggedId) return;
            event.preventDefault();
            reorderBlock(draggedId, block.id);
            setDraggedId(null);
            setDropBeforeId(null);
          };

          return (
            <div
              key={block.id}
              id={headingAnchorId}
              className="block-row"
              data-type={block.type}
              data-focused={isFocused}
              data-dragging={draggedId === block.id}
              data-drop-before={dropBeforeId === block.id && draggedId !== block.id}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
            >
              <div className="block-gutter">
                <IconButton
                  label="Add block below"
                  className="block-gutter-btn"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen === "insert"}
                  onClick={() =>
                    setActiveMenu((curr) =>
                      curr?.blockId === block.id && curr.kind === "insert"
                        ? null
                        : { blockId: block.id, kind: "insert" },
                    )
                  }
                >
                  <Plus size={14} aria-hidden />
                </IconButton>

                <button
                  type="button"
                  draggable
                  aria-label="Block actions"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen === "actions"}
                  title="Drag to reorder or click for block actions"
                  className="block-gutter-btn block-drag-handle"
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", block.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDraggedId(block.id);
                    setActiveMenu(null);
                  }}
                  onDragEnd={() => {
                    setDraggedId(null);
                    setDropBeforeId(null);
                  }}
                  onClick={() =>
                    setActiveMenu((curr) =>
                      curr?.blockId === block.id && curr.kind === "actions"
                        ? null
                        : { blockId: block.id, kind: "actions" },
                    )
                  }
                >
                  <GripVertical size={14} aria-hidden />
                </button>
              </div>

              <div className="block-content">
                {block.type === "divider" ? (
                  <div className="block-divider-wrap">
                    <hr className="block-divider" />
                  </div>
                ) : block.type === "code" ? (
                  <CodeBlockEditor
                    block={block}
                    textareaRef={(el) => {
                      if (el) inputRefs.current.set(block.id, el);
                      else inputRefs.current.delete(block.id);
                    }}
                    onChangeContent={(val) => updateBlock(block.id, { content: val })}
                    onChangeLanguage={(language) => updateBlock(block.id, { language })}
                    onFocus={() => setFocusedId(block.id)}
                    onBlur={() => setFocusedId((curr) => (curr === block.id ? null : curr))}
                  />
                ) : block.type === "table" ? (
                  <div className="block-table-wrap">
                    {isFocused ? (
                      <AutoTextarea
                        value={block.content}
                        placeholder={PLACEHOLDERS.table}
                        ariaLabel="Markdown table"
                        className="block-input block-input-code"
                        textareaRef={(el) => {
                          if (el) inputRefs.current.set(block.id, el);
                          else inputRefs.current.delete(block.id);
                        }}
                        onChange={(val) => updateBlock(block.id, { content: val })}
                        onFocus={() => setFocusedId(block.id)}
                        onBlur={() => setFocusedId((curr) => (curr === block.id ? null : curr))}
                      />
                    ) : (
                      <div className="block-table-preview">
                        <div className="md-preview">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.content}</ReactMarkdown>
                        </div>
                        <button
                          type="button"
                          className="block-table-edit-btn"
                          onClick={() => focusBlock(block.id, "end")}
                        >
                          <Pencil size={12} aria-hidden /> Edit table
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className={`block-editable block-editable-${block.type}`}
                    data-checked={block.type === "todo" ? Boolean(block.checked) : undefined}
                  >
                    {block.type === "bullet" && (
                      <span className="block-marker block-bullet-dot" aria-hidden />
                    )}
                    {block.type === "numbered" && (
                      <span className="block-marker block-number-label" aria-hidden>
                        {itemNumber}.
                      </span>
                    )}
                    {block.type === "todo" && (
                      <input
                        type="checkbox"
                        className="md-task-checkbox block-todo-checkbox"
                        checked={Boolean(block.checked)}
                        aria-label={`Toggle "${block.content || "to-do item"}"`}
                        onChange={() => updateBlock(block.id, { checked: !block.checked })}
                      />
                    )}

                    {hasInlineFormatting ? (
                      <button
                        type="button"
                        title="Click to edit block"
                        className={`block-inline-render block-input-${block.type}`}
                        onClick={() => focusBlock(block.id, "end")}
                      >
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            p: ({ children }) => <>{children}</>,
                          }}
                        >
                          {block.content}
                        </ReactMarkdown>
                      </button>
                    ) : (
                      <AutoTextarea
                        value={block.content}
                        placeholder={PLACEHOLDERS[block.type]}
                        ariaLabel={`${block.type} block`}
                        className={`block-input block-input-${block.type}`}
                        textareaRef={(el) => {
                          if (el) inputRefs.current.set(block.id, el);
                          else inputRefs.current.delete(block.id);
                        }}
                        onChange={(val) => handleTextChange(block, val)}
                        onKeyDown={(event) => handleBlockKeyDown(event, block, index)}
                        onFocus={() => setFocusedId(block.id)}
                        onBlur={() => {
                          setFocusedId((curr) => (curr === block.id ? null : curr));
                          window.setTimeout(() => {
                            setSlashState((curr) => (curr?.blockId === block.id ? null : curr));
                          }, 120);
                        }}
                      />
                    )}
                  </div>
                )}

                {/* Slash command palette */}
                {slashOpen && (
                  <div
                    className="block-popover block-slash-menu"
                    role="listbox"
                    aria-label="Insert block"
                  >
                    <div className="block-popover-title">Turn into</div>
                    {slashMatches.length === 0 ? (
                      <p className="block-popover-empty">No matching blocks</p>
                    ) : (
                      slashMatches.map((option, optIdx) => {
                        const Icon = option.icon;
                        return (
                          <button
                            key={option.type}
                            type="button"
                            role="option"
                            aria-selected={optIdx === slashState.index}
                            className="block-popover-item"
                            data-active={optIdx === slashState.index}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              transformBlock(block.id, option.type, true);
                            }}
                          >
                            <Icon size={15} aria-hidden />
                            <span className="block-popover-item-label">{option.label}</span>
                            <span className="block-popover-item-hint">{option.hint}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {/* + Insert below popover */}
                {menuOpen === "insert" && (
                  <div
                    className="block-popover block-menu-popover"
                    role="menu"
                    aria-label="Add block below"
                  >
                    <div className="block-popover-title">Add block below</div>
                    {BLOCK_OPTIONS.map((option) => {
                      const Icon = option.icon;
                      return (
                        <button
                          key={option.type}
                          type="button"
                          role="menuitem"
                          className="block-popover-item"
                          onClick={() => insertBlockAfter(index, option.type)}
                        >
                          <Icon size={15} aria-hidden />
                          <span className="block-popover-item-label">{option.label}</span>
                          <span className="block-popover-item-hint">{option.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Block actions popover */}
                {menuOpen === "actions" && (
                  <div
                    className="block-popover block-menu-popover"
                    role="menu"
                    aria-label="Block actions"
                  >
                    <div className="block-popover-title">Turn into</div>
                    <div className="block-turn-grid">
                      {BLOCK_OPTIONS.filter((o) => o.type !== "divider" && o.type !== "table").map(
                        (option) => {
                          const Icon = option.icon;
                          return (
                            <button
                              key={option.type}
                              type="button"
                              role="menuitem"
                              className="block-turn-chip"
                              data-current={block.type === option.type}
                              onClick={() => transformBlock(block.id, option.type)}
                            >
                              <Icon size={13} aria-hidden />
                              <span>{option.label}</span>
                            </button>
                          );
                        },
                      )}
                    </div>
                    <div className="block-popover-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className="block-popover-item"
                      disabled={index === 0}
                      onClick={() => moveBlock(block.id, -1)}
                    >
                      <ArrowUp size={14} aria-hidden />
                      <span className="block-popover-item-label">Move up</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="block-popover-item"
                      disabled={index === blocks.length - 1}
                      onClick={() => moveBlock(block.id, 1)}
                    >
                      <ArrowDown size={14} aria-hidden />
                      <span className="block-popover-item-label">Move down</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="block-popover-item"
                      onClick={() => duplicateBlock(block.id)}
                    >
                      <Copy size={14} aria-hidden />
                      <span className="block-popover-item-label">Duplicate</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="block-popover-item block-popover-danger"
                      onClick={() => deleteBlock(block.id)}
                    >
                      <Trash2 size={14} aria-hidden />
                      <span className="block-popover-item-label">Delete block</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {/* eslint-enable jsx-a11y/no-static-element-interactions */}

      {/* Bottom quick-add strip */}
      <div className="block-quick-bar" role="group" aria-label="Quick insert blocks">
        <button
          type="button"
          className="block-quick-primary"
          onClick={() => insertBlockAfter(blocks.length - 1, "paragraph")}
        >
          <Plus size={14} aria-hidden /> Add block
        </button>
        <div className="block-quick-chips">
          {QUICK_ADD_TYPES.map((type) => {
            const opt = BLOCK_OPTIONS.find((o) => o.type === type);
            if (!opt) return null;
            const Icon = opt.icon;
            return (
              <button
                key={type}
                type="button"
                className="block-quick-chip"
                onClick={() => insertBlockAfter(blocks.length - 1, type)}
              >
                <Icon size={13} aria-hidden />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
