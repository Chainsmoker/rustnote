import { Badge, buttonClassName, IconButton } from "@workspace-app/ui";
import { ArrowLeft, CalendarDays, CheckCircle2, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { PriorityBadge } from "../boards/TaskCard";
import { dateFromKey, fullDateFormat } from "./calendar-dates";
import type { CalendarTask } from "./project-calendar";

export type CalendarSelection = { kind: "day"; day: string } | { kind: "task"; task: CalendarTask };

export function CalendarDetails({
  selection,
  tasks,
  onSelect,
  onClose,
}: {
  selection: CalendarSelection;
  tasks: CalendarTask[];
  onSelect: (selection: CalendarSelection) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const task = selection.kind === "task" ? selection.task : null;
  const day = selection.kind === "day" ? selection.day : selection.task.due;
  const formattedDay = fullDateFormat.format(dateFromKey(day));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    titleRef.current?.focus();
  }, [selection]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="calendar-details"
    >
      <header className="calendar-details-header">
        {task && (
          <IconButton label="Back to day" onClick={() => onSelect({ kind: "day", day })}>
            <ArrowLeft aria-hidden size={17} />
          </IconButton>
        )}
        <h2 ref={titleRef} id={titleId} tabIndex={-1}>
          {task ? task.title : formattedDay}
        </h2>
        <IconButton label="Close calendar details" onClick={() => dialogRef.current?.close()}>
          <X aria-hidden size={17} />
        </IconButton>
      </header>
      {task ? (
        <div className="calendar-details-body">
          <div className="calendar-detail-labels">
            <Badge className="font-mono">{task.identifier}</Badge>
            <Badge>{task.projectName}</Badge>
            <Badge tone={task.category === "done" ? "success" : "neutral"}>{task.status}</Badge>
            <PriorityBadge priority={task.priority} />
          </div>
          <dl className="calendar-detail-fields">
            <div>
              <dt>
                <CalendarDays aria-hidden size={16} /> Due date
              </dt>
              <dd>
                <time dateTime={task.due}>{formattedDay}</time>
              </dd>
            </div>
            {task.subtasks && (
              <div>
                <dt>
                  <CheckCircle2 aria-hidden size={16} /> Subtasks
                </dt>
                <dd>
                  {task.subtasks.done} of {task.subtasks.total} complete
                </dd>
              </div>
            )}
          </dl>
          <Link to={`/projects/${task.projectId}`} className={buttonClassName({ size: "sm" })}>
            Open in project
          </Link>
          {task.tags.length > 0 && (
            <ul aria-label="Tags" className="calendar-detail-labels">
              {task.tags.map((tag) => (
                <li key={tag}>
                  <Badge>#{tag}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="calendar-details-body">
          {tasks.length ? (
            <ul className="calendar-day-list">
              {tasks.map((entry) => (
                <li key={entry.id}>
                  <button type="button" onClick={() => onSelect({ kind: "task", task: entry })}>
                    <span
                      aria-hidden
                      className="calendar-status-dot"
                      data-status={entry.category}
                    />
                    <span>{entry.title}</span>
                    <span className="calendar-day-list-status">{entry.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">No matching tasks due on this date.</p>
          )}
        </div>
      )}
    </dialog>
  );
}
