import { Badge, type BadgeTone } from "@workspace-app/ui";
import {
  CalendarDays,
  CheckCircle2,
  ListChecks,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { Priority, SampleTask, StatusCategory } from "./sampleBoard";

export const priorityMeta: Record<
  Priority,
  { label: string; name: string; short: string; tone: BadgeTone; icon: LucideIcon }
> = {
  urgent: {
    label: "Urgent priority",
    name: "Urgent",
    short: "P0",
    tone: "danger",
    icon: TriangleAlert,
  },
  high: { label: "High priority", name: "High", short: "P1", tone: "warning", icon: SignalHigh },
  medium: {
    label: "Medium priority",
    name: "Medium",
    short: "P2",
    tone: "accent",
    icon: SignalMedium,
  },
  low: { label: "Low priority", name: "Low", short: "P3", tone: "neutral", icon: SignalLow },
};

/** Formats a date-only value without shifting it through the local time zone. */
const dueFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export function formatDueDate(isoDate: string): string {
  return dueFormatter.format(new Date(`${isoDate}T00:00:00Z`));
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  const meta = priorityMeta[priority];
  const Icon = meta.icon;
  return (
    <Badge
      tone={meta.tone}
      title={meta.label}
      data-priority={priority}
      className="board-priority-pill gap-1"
    >
      <Icon aria-hidden className="size-3" strokeWidth={2} />
      <span aria-hidden>{meta.short}</span>
      <span className="sr-only">{meta.label}</span>
    </Badge>
  );
}

export function TaskCard({
  task,
  category,
  selected = false,
  onOpen,
}: {
  task: SampleTask;
  category: StatusCategory;
  selected?: boolean;
  onOpen: () => void;
}) {
  const hasFooter = Boolean(task.due || task.subtasks || task.tags.length > 0);
  const subtaskPct = task.subtasks
    ? Math.round((task.subtasks.done / Math.max(task.subtasks.total, 1)) * 100)
    : 0;

  return (
    <article
      aria-label={task.title}
      data-done={category === "done"}
      data-selected={selected}
      className="board-card rounded-lg border border-border bg-raised p-3.5 transition-all duration-150 hover:border-border-strong"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-medium tracking-tight text-muted">
          {task.identifier}
        </span>
        <PriorityBadge priority={task.priority} />
      </div>

      <h3 className="flex items-start gap-1.5 text-[13.5px] leading-snug font-medium text-fg">
        {category === "done" && (
          <CheckCircle2
            aria-label="Completed"
            className="mt-0.5 size-3.5 shrink-0 text-success"
            strokeWidth={2}
          />
        )}
        <button type="button" aria-haspopup="dialog" className="board-open-card" onClick={onOpen}>
          {task.title}
        </button>
      </h3>

      {task.description && (
        <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-muted">
          {task.description}
        </p>
      )}

      {hasFooter && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
          {task.due && (
            <Badge title="Due date" className="gap-1 bg-surface/60">
              <CalendarDays aria-hidden className="size-3" strokeWidth={2} />
              <span className="sr-only">Due </span>
              {formatDueDate(task.due)}
            </Badge>
          )}
          {task.subtasks && (
            <Badge title="Subtasks completed" className="gap-1.5 bg-surface/60">
              <ListChecks aria-hidden className="size-3" strokeWidth={2} />
              <span>
                {task.subtasks.done}/{task.subtasks.total}
              </span>
              <span className="board-subtask-bar" aria-hidden>
                <span style={{ width: `${subtaskPct}%` }} />
              </span>
              <span className="sr-only"> subtasks done</span>
            </Badge>
          )}
          {task.tags.map((tag) => (
            <span key={tag} className="board-tag">
              #{tag}
            </span>
          ))}
        </div>
      )}
    </article>
  );
}
