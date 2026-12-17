import { IconButton } from "@workspace-app/ui";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  MoreHorizontal,
  Star,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { NoteItem } from "./note-items";

export interface DraftNoteFolder {
  parentId: string | null;
}

export interface NotesMenuTarget {
  item: NoteItem;
  anchor: HTMLButtonElement;
  point?: { x: number; y: number };
  fromEditor?: boolean;
  onOpenNote?: (() => void) | undefined;
}

interface ExplorerProps {
  items: NoteItem[];
  expanded: Set<string>;
  selectedId: string | null;
  menuItemId: string | undefined;
  draftFolder?: DraftNoteFolder | null | undefined;
  onSubmitDraftFolder?: ((name: string) => Promise<string | undefined>) | undefined;
  onCancelDraftFolder?: (() => void) | undefined;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  onMenu: (target: NotesMenuTarget) => void;
}

function InlineDraftFolderRow({
  onSubmit,
  onCancel,
}: {
  onSubmit: (name: string) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("New folder");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  async function commit() {
    if (busy) return;
    setBusy(true);
    const err = await onSubmit(name);
    setBusy(false);
    if (err) {
      setError(err);
      inputRef.current?.focus();
    }
  }

  return (
    <li className="notes-draft-folder-item">
      <form
        className="notes-row notes-row-draft"
        onSubmit={(event) => {
          event.preventDefault();
          void commit();
        }}
      >
        <span className="notes-row-chevron" aria-hidden="true">
          <Folder size={15} strokeWidth={1.75} />
        </span>
        <input
          ref={inputRef}
          type="text"
          className="notes-draft-input"
          aria-label="New folder name"
          aria-invalid={Boolean(error)}
          maxLength={80}
          value={name}
          disabled={busy}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
        />
        <IconButton
          type="submit"
          label="Create folder"
          className="notes-draft-btn text-accent"
          disabled={busy}
        >
          <Check aria-hidden size={14} />
        </IconButton>
        <IconButton label="Cancel" className="notes-draft-btn" disabled={busy} onClick={onCancel}>
          <X aria-hidden size={14} />
        </IconButton>
      </form>
      {error && (
        <p role="alert" className="notes-draft-error">
          {error}
        </p>
      )}
    </li>
  );
}

function ExplorerBranch({
  parentId,
  items,
  expanded,
  selectedId,
  menuItemId,
  draftFolder,
  onSubmitDraftFolder,
  onCancelDraftFolder,
  onToggle,
  onSelect,
  onMenu,
}: ExplorerProps & { parentId: string | null }) {
  const children = items.filter((item) => item.parentId === parentId);
  const showDraftHere = Boolean(draftFolder && draftFolder.parentId === parentId);

  if (children.length === 0 && !showDraftHere) {
    return (
      <p className="notes-tree-empty">
        {parentId === null ? "No notes or folders" : "Empty folder"}
      </p>
    );
  }

  return (
    <ul className={parentId === null ? "notes-tree" : "notes-tree notes-branch"}>
      {showDraftHere && onSubmitDraftFolder && onCancelDraftFolder && (
        <InlineDraftFolderRow onSubmit={onSubmitDraftFolder} onCancel={onCancelDraftFolder} />
      )}
      {children.map((item) => {
        const isFolder = item.kind === "folder";
        const open = isFolder && expanded.has(item.id);
        const Icon = isFolder ? (open ? FolderOpen : Folder) : FileText;
        const Chevron = open ? ChevronDown : ChevronRight;
        const menuOpen = menuItemId === item.id;

        function openContext(event: MouseEvent<HTMLButtonElement>) {
          event.preventDefault();
          onMenu({
            item,
            anchor: event.currentTarget,
            point: { x: event.clientX, y: event.clientY },
          });
        }

        function openWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            onMenu({ item, anchor: event.currentTarget });
          }
        }

        return (
          <li key={item.id}>
            <div className="notes-row" data-selected={selectedId === item.id}>
              <button
                type="button"
                className="notes-row-label"
                aria-expanded={isFolder ? open : undefined}
                aria-current={selectedId === item.id ? "true" : undefined}
                onClick={() => (isFolder ? onToggle(item.id) : onSelect(item.id))}
                onContextMenu={openContext}
                onKeyDown={openWithKeyboard}
              >
                <span className="notes-row-chevron">
                  {isFolder && <Chevron aria-hidden size={13} />}
                </span>
                <Icon aria-hidden size={16} strokeWidth={1.75} />
                <span className="truncate">{item.name}</span>
                {item.kind === "note" && item.favorite && (
                  <Star aria-hidden size={12} className="shrink-0 fill-current text-warning" />
                )}
              </button>
              <IconButton
                label={`Actions for ${item.name}`}
                className="notes-row-actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={(event) => onMenu({ item, anchor: event.currentTarget })}
                onContextMenu={openContext}
              >
                <MoreHorizontal aria-hidden size={16} />
              </IconButton>
            </div>
            {open && (
              <ExplorerBranch
                parentId={item.id}
                items={items}
                expanded={expanded}
                selectedId={selectedId}
                menuItemId={menuItemId}
                draftFolder={draftFolder}
                onSubmitDraftFolder={onSubmitDraftFolder}
                onCancelDraftFolder={onCancelDraftFolder}
                onToggle={onToggle}
                onSelect={onSelect}
                onMenu={onMenu}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function NotesExplorer(props: ExplorerProps) {
  return <ExplorerBranch {...props} parentId={null} />;
}
