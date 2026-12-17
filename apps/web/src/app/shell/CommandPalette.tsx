import { cn, Kbd } from "@workspace-app/ui";
import {
  CheckSquare,
  FileText,
  FolderKanban,
  Monitor,
  Moon,
  PanelLeft,
  Paperclip,
  Search,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { type SearchHit, type SearchKind } from "../../features/search/search";
import { useWorkspaceSearch } from "../../features/search/useWorkspaceSearch";
import { useAuth } from "../auth/AuthProvider";
import { allNavItems } from "../navigation";
import { useTheme } from "../theme/ThemeProvider";

interface Command {
  id: string;
  group: "Go to" | "Notes" | "Projects" | "Tasks" | "Files" | "Search" | "Theme" | "View";
  label: string;
  keywords: string;
  icon: LucideIcon;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onToggleSidebar: () => void;
}

const MIN_CONTENT_QUERY_CHARS = 2;
const HITS_PER_GROUP = 5;

const hitMeta: Record<SearchKind, { group: Command["group"]; icon: LucideIcon }> = {
  note: { group: "Notes", icon: FileText },
  project: { group: "Projects", icon: FolderKanban },
  task: { group: "Tasks", icon: CheckSquare },
  file: { group: "Files", icon: Paperclip },
};

/**
 * Keyboard-first command palette (Ctrl/Cmd+K): navigation, preferences and a quick search
 * over notes, projects, tasks and files. The Search page shows every result.
 */
export function CommandPalette({ open, onClose, onToggleSidebar }: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { setPreference } = useTheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const { status: authStatus } = useAuth();
  const contentQuery =
    open && authStatus === "authenticated" && query.trim().length >= MIN_CONTENT_QUERY_CHARS
      ? query
      : "";
  const content = useWorkspaceSearch(contentQuery, HITS_PER_GROUP);

  const commands = useMemo<Command[]>(
    () => [
      ...allNavItems.map((item) => ({
        id: `go-${item.id}`,
        group: "Go to" as const,
        label: item.status === "planned" ? `${item.label} (planned)` : item.label,
        keywords: `${item.label} ${item.keywords ?? ""}`,
        icon: item.icon,
        run: () => void navigate(item.path),
      })),
      {
        id: "theme-system",
        group: "Theme",
        label: "Use system theme",
        keywords: "auto os appearance",
        icon: Monitor,
        run: () => setPreference("system"),
      },
      {
        id: "theme-light",
        group: "Theme",
        label: "Use light theme",
        keywords: "appearance day",
        icon: Sun,
        run: () => setPreference("light"),
      },
      {
        id: "theme-dark",
        group: "Theme",
        label: "Use dark theme",
        keywords: "appearance night",
        icon: Moon,
        run: () => setPreference("dark"),
      },
      {
        id: "toggle-sidebar",
        group: "View",
        label: "Toggle sidebar",
        keywords: "navigation collapse expand",
        icon: PanelLeft,
        run: onToggleSidebar,
      },
    ],
    [navigate, setPreference, onToggleSidebar],
  );

  const results = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return commands;
    const matching = commands.filter((command) => {
      const haystack = `${command.label} ${command.keywords} ${command.group}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
    if (contentQuery === "") return matching;
    const toCommand = (hit: SearchHit): Command => ({
      id: `hit-${hit.key}`,
      group: hitMeta[hit.kind].group,
      label: hit.title,
      keywords: hit.detail,
      icon: hitMeta[hit.kind].icon,
      run: () => void navigate(hit.to),
    });
    const hits = [content.notes, content.projects, content.tasks, content.files].flatMap((group) =>
      group.slice(0, HITS_PER_GROUP).map(toCommand),
    );
    const searchAll: Command = {
      id: "search-all",
      group: "Search",
      label: `Search everything for “${query.trim()}”`,
      keywords: "",
      icon: Search,
      run: () => void navigate(`/search?q=${encodeURIComponent(query.trim())}`),
    };
    return [...matching, ...hits, searchAll];
  }, [commands, content, contentQuery, navigate, query]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      setActiveIndex(0);
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const execute = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      execute(results[activeIndex]);
    }
  };

  const activeId = results[activeIndex] ? `${listId}-${results[activeIndex].id}` : undefined;

  const groups = results.reduce<
    Array<{ name: Command["group"]; items: Array<{ command: Command; index: number }> }>
  >((acc, command, index) => {
    const last = acc[acc.length - 1];
    if (last && last.name === command.group) last.items.push({ command, index });
    else acc.push({ name: command.group, items: [{ command, index }] });
    return acc;
  }, []);

  return (
    // Backdrop click is a pointer convenience; Esc is the keyboard equivalent.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={dialogRef}
      aria-label="Command palette"
      onClose={onClose}
      onClick={(event) => {
        // Clicking the backdrop (the dialog element itself) closes it.
        if (event.target === dialogRef.current) onClose();
      }}
      className="fixed inset-x-0 top-[12vh] mx-auto w-[min(560px,calc(100vw-2rem))] rounded-lg border border-border bg-raised p-0 text-fg shadow-float"
    >
      <div className="border-b border-border px-3">
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-label="Command"
          placeholder="Type a command or page…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          className="h-11 w-full bg-transparent text-[14px] text-fg outline-none placeholder:text-muted"
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label="Commands"
        className="max-h-80 overflow-y-auto p-1.5"
      >
        {content.loadingNotes && contentQuery !== "" && (
          <div role="presentation" className="px-3 py-2 text-[12px] text-muted">
            Searching notes…
          </div>
        )}
        {results.length === 0 && (
          <div role="presentation" className="px-3 py-6 text-center text-[13px] text-muted">
            No matching commands
          </div>
        )}
        {groups.map((group) => (
          <div key={group.name} role="group" aria-labelledby={`${listId}-group-${group.name}`}>
            <div
              id={`${listId}-group-${group.name}`}
              role="presentation"
              className="px-2 pt-2 pb-1 text-[11px] font-medium text-muted"
            >
              {group.name}
            </div>
            {group.items.map(({ command, index }) => {
              const Icon = command.icon;
              return (
                // Keyboard interaction is handled by the combobox input through
                // aria-activedescendant; options are intentionally not focusable.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  key={command.id}
                  id={`${listId}-${command.id}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  tabIndex={-1}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => execute(command)}
                  className={cn(
                    "flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-fg",
                    index === activeIndex && "bg-accent-subtle",
                  )}
                >
                  <Icon aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                  {command.label}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> navigate
        </span>
        <span className="flex items-center gap-1">
          <Kbd>Enter</Kbd> run
        </span>
        <span className="flex items-center gap-1">
          <Kbd>Esc</Kbd> close
        </span>
      </div>
    </dialog>
  );
}
