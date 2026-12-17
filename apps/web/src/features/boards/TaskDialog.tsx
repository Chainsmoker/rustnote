import type { TaskSubtaskDto } from "@workspace-app/sdk";
import { Badge, Button, IconButton, Kbd } from "@workspace-app/ui";
import {
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock,
  FolderKanban,
  ListChecks,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Priority, SampleColumn, SampleTask, StatusCategory } from "./sampleBoard";
import { priorityMeta } from "./TaskCard";

export interface TaskEditor {
  column: string;
  task?: SampleTask;
}

export interface TaskFormValues {
  title: string;
  description: string;
  priority: Priority;
  due: string;
  tags: string[];
}

export const statusIcons: Record<StatusCategory, typeof Circle> = {
  todo: Circle,
  in_progress: Clock,
  done: CheckCircle2,
};

const priorityOrder: Priority[] = ["urgent", "high", "medium", "low"];

function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of raw.split(",")) {
    const cleaned = part.trim().replace(/^#+/, "").toLowerCase().replace(/\s+/g, "-");
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      tags.push(cleaned);
    }
  }
  return tags;
}

export function TaskDialog({
  editor,
  columns,
  projectName = "Workspace roadmap",
  subtasks,
  onCreateSubtask,
  onToggleSubtask,
  onDeleteSubtask,
  onSave,
  onDelete,
  onClose,
}: {
  editor: TaskEditor;
  columns: SampleColumn[];
  projectName?: string | undefined;
  subtasks?: TaskSubtaskDto[] | undefined;
  onCreateSubtask?: ((title: string) => void) | undefined;
  onToggleSubtask?: ((subtaskId: string, done: boolean) => void) | undefined;
  onDeleteSubtask?: ((subtaskId: string) => void) | undefined;
  onSave: (values: TaskFormValues, column: string) => void;
  onDelete?: ((task: SampleTask) => void) | undefined;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const titleId = useId();
  const descriptionId = useId();
  const statusId = useId();
  const priorityId = useId();
  const dueId = useId();
  const tagsId = useId();

  const [title, setTitle] = useState(editor.task?.title ?? "");
  const [description, setDescription] = useState(editor.task?.description ?? "");
  const [status, setStatus] = useState(editor.column);
  const [priority, setPriority] = useState<Priority>(editor.task?.priority ?? "medium");
  const [due, setDue] = useState(editor.task?.due ?? "");
  const [tagsRaw, setTagsRaw] = useState(editor.task?.tags.join(", ") ?? "");
  const [newSubtask, setNewSubtask] = useState("");

  const parsedTags = useMemo(() => parseTags(tagsRaw), [tagsRaw]);
  const selectedColumn = columns.find((col) => col.id === status) ?? columns[0];
  const StatusIcon = selectedColumn ? statusIcons[selectedColumn.category] : Circle;
  const PriorityIcon = priorityMeta[priority].icon;
  const editingTask = editor.task;
  const isEditing = Boolean(editingTask);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      titleInputRef.current?.focus();
    }
  }, []);

  const close = () => ref.current?.close();

  const submitForm = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onSave(
      {
        title: trimmed,
        description: description.trim(),
        priority,
        due,
        tags: parsedTags,
      },
      status,
    );
    close();
  };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        dialog.querySelector("form")?.requestSubmit();
      }
    };
    dialog.addEventListener("keydown", onKeyDown);
    return () => dialog.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    // Backdrop click is a pointer convenience; Esc and the close button are keyboard equivalents.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      className="board-modal"
      aria-labelledby={headingId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <form
        className="board-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          submitForm();
        }}
      >
        <header className="board-modal-header">
          <div className="board-modal-title-group">
            <div className="board-modal-context">
              <span className="board-modal-crumb">
                <FolderKanban size={13} aria-hidden />
                {projectName}
              </span>
              {editor.task ? (
                <Badge className="font-mono">{editor.task.identifier}</Badge>
              ) : (
                selectedColumn && (
                  <Badge className="gap-1" data-status={selectedColumn.category}>
                    <StatusIcon
                      size={12}
                      aria-hidden
                      className="board-status-icon"
                      data-status={selectedColumn.category}
                    />
                    {selectedColumn.name}
                  </Badge>
                )
              )}
            </div>
            <h2 id={headingId}>{isEditing ? "Task details" : "New task"}</h2>
          </div>
          <IconButton label="Close task" onClick={close}>
            <X size={17} aria-hidden />
          </IconButton>
        </header>

        <div className="board-modal-body">
          <div className="board-modal-field board-modal-field-primary">
            <label htmlFor={titleId}>Title</label>
            <input
              ref={titleInputRef}
              id={titleId}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What needs to get done?"
              maxLength={100}
              required
              className="board-modal-title-input"
            />
          </div>

          <div className="board-modal-field">
            <label htmlFor={descriptionId}>
              Description <span className="board-modal-optional">(optional)</span>
            </label>
            <textarea
              id={descriptionId}
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Add context, notes, or acceptance criteria…"
              maxLength={600}
              className="board-modal-textarea"
            />
          </div>

          <div className="board-modal-properties">
            <div className="board-modal-field">
              <label htmlFor={statusId}>
                <StatusIcon
                  size={13}
                  aria-hidden
                  className="board-status-icon"
                  data-status={selectedColumn?.category}
                />
                Status
              </label>
              <select
                id={statusId}
                name="status"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                {columns.map((column) => (
                  <option value={column.id} key={column.id}>
                    {column.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="board-modal-field">
              <label htmlFor={priorityId}>
                <PriorityIcon
                  size={13}
                  aria-hidden
                  className="board-priority-icon"
                  data-tone={priorityMeta[priority].tone}
                />
                Priority
              </label>
              <select
                id={priorityId}
                name="priority"
                value={priority}
                onChange={(event) => setPriority(event.target.value as Priority)}
              >
                {priorityOrder.map((value) => (
                  <option value={value} key={value}>
                    {priorityMeta[value].name} ({priorityMeta[value].short})
                  </option>
                ))}
              </select>
            </div>

            <div className="board-modal-field">
              <label htmlFor={dueId}>
                <CalendarDays size={13} aria-hidden className="text-muted" />
                Due date
              </label>
              <input
                id={dueId}
                type="date"
                name="due"
                value={due}
                onChange={(event) => setDue(event.target.value)}
              />
            </div>

            <div className="board-modal-field">
              <label htmlFor={tagsId}>
                <Tag size={13} aria-hidden className="text-muted" />
                Tags
              </label>
              <input
                id={tagsId}
                type="text"
                name="tags"
                value={tagsRaw}
                onChange={(event) => setTagsRaw(event.target.value)}
                placeholder="design, ui, a11y"
                maxLength={120}
              />
            </div>
          </div>

          {parsedTags.length > 0 && (
            <div className="board-modal-tag-preview" aria-label="Selected tags">
              {parsedTags.map((tag) => (
                <span key={tag} className="board-tag">
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {isEditing && subtasks && onCreateSubtask && onToggleSubtask && onDeleteSubtask && (
            <div className="board-modal-field">
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
                <ListChecks size={13} aria-hidden />
                Subtasks ({subtasks.filter((s) => s.done).length}/{subtasks.length})
              </span>
              {subtasks.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {subtasks.map((sub) => (
                    <li
                      key={sub.id}
                      className="flex items-center justify-between gap-2 text-[13px]"
                    >
                      <label className="flex min-w-0 flex-1 items-center gap-2">
                        <input
                          type="checkbox"
                          className="md-task-checkbox"
                          checked={sub.done}
                          onChange={() => onToggleSubtask(sub.id, !sub.done)}
                        />
                        <span
                          className={sub.done ? "truncate text-muted line-through" : "truncate"}
                        >
                          {sub.title}
                        </span>
                      </label>
                      <IconButton
                        label={`Delete subtask ${sub.title}`}
                        className="size-6"
                        onClick={() => onDeleteSubtask(sub.id)}
                      >
                        <Trash2 size={12} aria-hidden />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="text"
                  value={newSubtask}
                  onChange={(event) => setNewSubtask(event.target.value)}
                  placeholder="Add a subtask…"
                  maxLength={120}
                  aria-label="New subtask title"
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (newSubtask.trim()) {
                        onCreateSubtask(newSubtask.trim());
                        setNewSubtask("");
                      }
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!newSubtask.trim()}
                  onClick={() => {
                    if (!newSubtask.trim()) return;
                    onCreateSubtask(newSubtask.trim());
                    setNewSubtask("");
                  }}
                >
                  <Plus size={13} aria-hidden /> Add
                </Button>
              </div>
            </div>
          )}
        </div>

        <footer className="board-modal-footer">
          <div className="board-modal-footer-meta">
            {editingTask && onDelete ? (
              <Button
                variant="ghost"
                size="sm"
                className="board-modal-delete"
                onClick={() => {
                  onDelete(editingTask);
                  close();
                }}
              >
                <Trash2 size={14} aria-hidden /> Delete task
              </Button>
            ) : (
              <span className="board-modal-hint">
                <Kbd>Ctrl</Kbd>
                <Kbd>Enter</Kbd>
                <span>to create</span>
              </span>
            )}
          </div>
          <div className="board-modal-footer-actions">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!title.trim()}>
              {isEditing ? "Save changes" : "Create task"}
            </Button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
