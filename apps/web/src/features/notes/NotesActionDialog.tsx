import { WorkspaceApiError } from "@workspace-app/sdk";
import { Button, IconButton } from "@workspace-app/ui";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { branchIds, folderPath, type NoteItem, type NotesRequest } from "./note-items";

export interface NotesActionValues {
  name: string;
  parentId: string | null;
}

export function NotesActionDialog({
  request,
  items,
  onConfirm,
  onClose,
}: {
  request: NotesRequest;
  items: NoteItem[];
  onConfirm: (values: NotesActionValues) => Promise<void> | void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const nameId = useId();
  const target = "item" in request ? request.item : null;
  const originalParent = "parentId" in request ? request.parentId : request.item.parentId;
  const isDelete = request.action === "delete";
  const isMove = request.action === "move";
  const isFolder = request.action === "new-folder" || target?.kind === "folder";
  const kind = isFolder ? "folder" : "note";
  const [name, setName] = useState(target?.name ?? "");
  const [parentId, setParentId] = useState(originalParent);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const branch = target && (isMove || isDelete) ? branchIds(items, target.id) : null;
  const descendants = branch ? branch.size - 1 : 0;
  const parentLabel = folderPath(items, originalParent).join(" / ") || "Notes";

  const title = {
    "new-note": "New note",
    "new-folder": "New folder",
    rename: `Rename ${kind}`,
    move: `Move ${kind}`,
    favorite: `Update favorite ${kind}`,
    archive: `Archive ${kind}`,
    delete: `Delete ${kind}?`,
  }[request.action];

  const submitLabel = {
    "new-note": "Create note",
    "new-folder": "Create folder",
    rename: "Save name",
    move: "Move",
    favorite: "Save",
    archive: "Archive",
    delete: "Delete",
  }[request.action];

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, []);

  function close() {
    ref.current?.close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const trimmedName = name.trim();
    if (!isDelete) {
      if (!trimmedName) {
        setError("Enter a name.");
        return;
      }
      const duplicate = items.some(
        (item) =>
          item.id !== target?.id &&
          item.parentId === parentId &&
          item.kind === kind &&
          item.name.toLowerCase() === trimmedName.toLowerCase(),
      );
      if (duplicate) {
        setError(`A ${kind} with that name already exists in this folder.`);
        return;
      }
    }
    setSubmitting(true);
    setError("");
    try {
      await onConfirm({ name: trimmedName, parentId });
      close();
    } catch (err) {
      if (err instanceof WorkspaceApiError) {
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError("Could not save changes.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClose={onClose}
      className="notes-action-dialog"
    >
      <form onSubmit={submit}>
        <header className="notes-dialog-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            <p id={descriptionId}>
              {isDelete
                ? isFolder
                  ? `Delete “${name}”${descendants ? ` and its ${descendants} nested ${descendants === 1 ? "item" : "items"}` : ""}? Notes inside will move to Trash.`
                  : `Move “${name}” to Trash? You can restore it later from Trash.`
                : isMove
                  ? `Choose a new location for “${name}”.`
                  : `Location: ${parentLabel}`}
            </p>
          </div>
          <IconButton label="Close" onClick={close}>
            <X aria-hidden size={16} />
          </IconButton>
        </header>
        {!isDelete && (
          <div className="notes-dialog-field">
            <label htmlFor={nameId}>
              {isMove ? "Destination" : `${isFolder ? "Folder" : "Note"} name`}
            </label>
            {isMove ? (
              <select
                id={nameId}
                data-initial-focus
                value={parentId ?? ""}
                aria-invalid={Boolean(error)}
                onChange={(event) => {
                  setParentId(event.target.value || null);
                  setError("");
                }}
              >
                <option value="">Notes (root)</option>
                {items
                  .filter((item) => item.kind === "folder" && !branch?.has(item.id))
                  .map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folderPath(items, folder.id).join(" / ")}
                    </option>
                  ))}
              </select>
            ) : (
              <input
                id={nameId}
                data-initial-focus
                value={name}
                aria-invalid={Boolean(error)}
                maxLength={80}
                placeholder={isFolder ? "Folder name" : "Note name"}
                onChange={(event) => {
                  setName(event.target.value);
                  setError("");
                }}
              />
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
          </div>
        )}
        {isDelete && error && (
          <div className="notes-dialog-field">
            <p role="alert" className="text-danger">
              {error}
            </p>
          </div>
        )}
        <footer className="notes-dialog-footer">
          <Button data-initial-focus={isDelete ? "" : undefined} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={isDelete ? "secondary" : "primary"}
            className={isDelete ? "text-danger" : undefined}
            disabled={submitting || (isMove && parentId === originalParent)}
          >
            {submitLabel}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}
