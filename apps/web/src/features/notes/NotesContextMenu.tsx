import { Archive, FilePlus2, FolderInput, FolderPlus, Pencil, Star, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { NotesAction, NotesRequest } from "./note-items";
import type { NotesMenuTarget } from "./NotesExplorer";

const folderActions = [
  { action: "new-note", label: "New note", icon: FilePlus2 },
  { action: "new-folder", label: "New subfolder", icon: FolderPlus },
] as const;

const itemActions = [
  { action: "rename", label: "Rename…", icon: Pencil },
  { action: "move", label: "Move to…", icon: FolderInput },
  { action: "delete", label: "Delete…", icon: Trash2 },
] as const;

const noteArchiveAction = { action: "archive", label: "Archive", icon: Archive } as const;

export function NotesContextMenu({
  target,
  onDismiss,
  onAction,
}: {
  target: NotesMenuTarget;
  onDismiss: () => void;
  onAction: (request: NotesRequest) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const positionMenu = () => {
      const anchor = target.anchor.getBoundingClientRect();
      const viewportMargin = 8;
      const { offsetHeight, offsetWidth } = menu;
      const x = target.point?.x ?? anchor.right - offsetWidth;
      const y = target.point?.y ?? anchor.bottom + 4;
      const maxX = window.innerWidth - offsetWidth - viewportMargin;
      const maxY = window.innerHeight - offsetHeight - viewportMargin;
      const top = !target.point && y > maxY ? anchor.top - offsetHeight - 4 : y;
      menu.style.left = `${Math.max(viewportMargin, Math.min(x, maxX))}px`;
      menu.style.top = `${Math.max(viewportMargin, Math.min(top, maxY))}px`;
    };
    positionMenu();
    menu.querySelector("button")?.focus({ preventScroll: true });

    function closeOutside(event: PointerEvent) {
      if (!(event.target instanceof Node) || menu?.contains(event.target)) return;
      if (
        target.anchor.getAttribute("aria-haspopup") === "menu" &&
        target.anchor.contains(event.target)
      )
        return;
      onDismiss();
    }
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("scroll", positionMenu, true);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("scroll", positionMenu, true);
    };
  }, [target, onDismiss]);

  function restoreFocus() {
    target.anchor.focus({ preventScroll: true });
  }

  function choose(action: NotesAction) {
    restoreFocus();
    if (action === "new-note" || action === "new-folder") {
      onAction({ action, parentId: target.item.id });
    } else {
      onAction({ action, item: target.item });
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      event.stopPropagation();
      restoreFocus();
      onDismiss();
      return;
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = buttons.findIndex((button) => button === document.activeElement);
    switch (event.key) {
      case "ArrowDown":
        buttons[(index + 1) % buttons.length]?.focus();
        break;
      case "ArrowUp":
        buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
        break;
      case "Home":
        buttons.at(0)?.focus();
        break;
      case "End":
        buttons.at(-1)?.focus();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  const noteFavoriteAction =
    target.item.kind === "note"
      ? ({
          action: "favorite",
          label: target.item.favorite ? "Remove from favorites" : "Add to favorites",
          icon: Star,
        } as const)
      : null;

  const actions =
    target.item.kind === "folder"
      ? [itemActions[0], ...folderActions, ...itemActions.slice(1)]
      : [
          itemActions[0],
          itemActions[1],
          ...(noteFavoriteAction ? [noteFavoriteAction] : []),
          noteArchiveAction,
          itemActions[2],
        ];

  return createPortal(
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label={`Actions for ${target.item.name}`}
      className="notes-context-menu"
      onKeyDown={handleKey}
    >
      {actions.map(({ action, label, icon: Icon }) => (
        <button
          type="button"
          key={action}
          role="menuitem"
          tabIndex={-1}
          className="notes-menu-action"
          data-divider={action === "move" || action === "delete"}
          data-danger={action === "delete"}
          onClick={() => choose(action)}
        >
          <Icon aria-hidden size={16} strokeWidth={1.75} />
          {label}
        </button>
      ))}
    </div>,
    target.anchor.closest("dialog") ?? document.body,
  );
}
