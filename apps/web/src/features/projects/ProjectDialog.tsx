import { Badge, Button, IconButton, Kbd } from "@workspace-app/ui";
import { CalendarDays, FolderKanban, Hash, Tag, Trash2, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Priority } from "../boards/sampleBoard";
import { priorityMeta } from "../boards/TaskCard";
import type { ProjectFormInput } from "./ProjectsWorkspace";
import {
  projectStatusMeta,
  projectStatusOrder,
  suggestProjectKey,
  type ProjectStatus,
  type WorkspaceProject,
} from "./project-types";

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

export function ProjectDialog({
  project,
  onSave,
  onDelete,
  onClose,
}: {
  project?: WorkspaceProject;
  onSave: (values: ProjectFormInput) => void;
  onDelete?: (project: WorkspaceProject) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const nameId = useId();
  const summaryId = useId();
  const keyId = useId();
  const statusId = useId();
  const priorityId = useId();
  const targetId = useId();
  const tagsId = useId();

  const [name, setName] = useState(project?.name ?? "");
  const [key, setKey] = useState(project?.key ?? "");
  const [keyTouched, setKeyTouched] = useState(Boolean(project));
  const [summary, setSummary] = useState(project?.summary ?? "");
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? "active");
  const [priority, setPriority] = useState<Priority>(project?.priority ?? "medium");
  const [targetDate, setTargetDate] = useState(project?.targetDate ?? "");
  const [tagsRaw, setTagsRaw] = useState(project?.tags.join(", ") ?? "");

  const parsedTags = useMemo(() => parseTags(tagsRaw), [tagsRaw]);
  const StatusIcon = projectStatusMeta[status].icon;
  const PriorityIcon = priorityMeta[priority].icon;
  const isEditing = Boolean(project);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      nameRef.current?.focus();
    }
  }, []);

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

  const close = () => ref.current?.close();

  const submitForm = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    onSave({
      name: trimmedName,
      key: (key || suggestProjectKey(trimmedName)).toUpperCase(),
      summary: summary.trim(),
      status,
      priority,
      targetDate,
      tags: parsedTags,
    });
    close();
  };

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
                Workspace projects
              </span>
              <Badge className="font-mono">{key || suggestProjectKey(name)}</Badge>
            </div>
            <h2 id={headingId}>{isEditing ? "Edit project" : "New project"}</h2>
          </div>
          <IconButton label="Close dialog" onClick={close}>
            <X size={17} aria-hidden />
          </IconButton>
        </header>

        <div className="board-modal-body">
          <div className="board-modal-field board-modal-field-primary">
            <label htmlFor={nameId}>Project name</label>
            <input
              ref={nameRef}
              id={nameId}
              value={name}
              onChange={(event) => {
                const next = event.target.value;
                setName(next);
                if (!keyTouched) setKey(suggestProjectKey(next));
              }}
              placeholder="e.g. Mobile offline sync"
              maxLength={80}
              required
              className="board-modal-title-input"
            />
          </div>

          <div className="board-modal-field">
            <label htmlFor={summaryId}>
              Summary <span className="board-modal-optional">(optional)</span>
            </label>
            <textarea
              id={summaryId}
              rows={2}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder="One-line goal or deliverable for this initiative…"
              maxLength={240}
              className="board-modal-textarea"
            />
          </div>

          <div className="board-modal-properties">
            <div className="board-modal-field">
              <label htmlFor={keyId}>
                <Hash size={13} aria-hidden className="text-muted" />
                Task prefix
              </label>
              <input
                id={keyId}
                value={key}
                onChange={(event) => {
                  setKeyTouched(true);
                  setKey(
                    event.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, "")
                      .slice(0, 5),
                  );
                }}
                placeholder="PRJ"
                maxLength={5}
                className="font-mono"
              />
            </div>

            <div className="board-modal-field">
              <label htmlFor={statusId}>
                <StatusIcon
                  size={13}
                  aria-hidden
                  className="project-status-icon"
                  data-tone={projectStatusMeta[status].tone}
                />
                Status
              </label>
              <select
                id={statusId}
                value={status}
                onChange={(event) => setStatus(event.target.value as ProjectStatus)}
              >
                {projectStatusOrder.map((value) => (
                  <option key={value} value={value}>
                    {projectStatusMeta[value].label}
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
                value={priority}
                onChange={(event) => setPriority(event.target.value as Priority)}
              >
                {priorityOrder.map((value) => (
                  <option key={value} value={value}>
                    {priorityMeta[value].name} ({priorityMeta[value].short})
                  </option>
                ))}
              </select>
            </div>

            <div className="board-modal-field">
              <label htmlFor={targetId}>
                <CalendarDays size={13} aria-hidden className="text-muted" />
                Target date
              </label>
              <input
                id={targetId}
                type="date"
                value={targetDate}
                onChange={(event) => setTargetDate(event.target.value)}
              />
            </div>
          </div>

          <div className="board-modal-field">
            <label htmlFor={tagsId}>
              <Tag size={13} aria-hidden className="text-muted" />
              Tags <span className="board-modal-optional">(comma separated)</span>
            </label>
            <input
              id={tagsId}
              value={tagsRaw}
              onChange={(event) => setTagsRaw(event.target.value)}
              placeholder="core, mvp, design"
              maxLength={120}
            />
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
        </div>

        <footer className="board-modal-footer">
          <div className="board-modal-footer-meta">
            {project && onDelete ? (
              <Button
                variant="ghost"
                size="sm"
                className="board-modal-delete"
                onClick={() => {
                  onDelete(project);
                  close();
                }}
              >
                <Trash2 size={14} aria-hidden /> Delete project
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
            <Button type="submit" variant="primary" disabled={!name.trim()}>
              {isEditing ? "Save changes" : "Create project"}
            </Button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
