import { Badge, Button, IconButton } from "@workspace-app/ui";
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  LayoutList,
  Plus,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { SampleColumn, SampleTask, StatusCategory } from "../boards/sampleBoard";
import { formatDueDate, PriorityBadge } from "../boards/TaskCard";
import { statusIcons } from "../boards/TaskDialog";
import { BlockEditor } from "../notes/BlockEditor";
import { toggleCheckboxAtIndex } from "../notes/markdown-blocks";
import { MarkdownPreview } from "../notes/MarkdownPreview";
import type { NoteItem } from "../notes/note-items";
import { formatTargetDate, type WorkspaceProject } from "./project-types";

type NoteEntry = Extract<NoteItem, { kind: "note" }>;

export function ProjectListView({
  columns,
  onOpenTask,
  onMoveTask,
  onAddTask,
}: {
  columns: SampleColumn[];
  onOpenTask: (columnId: string, task: SampleTask) => void;
  onMoveTask: (task: SampleTask, destinationColumnId: string) => void;
  onAddTask: (columnId: string) => void;
}) {
  return (
    <div className="project-list-view">
      {columns.map((column) => {
        const Icon = statusIcons[column.category];
        return (
          <section
            key={column.id}
            className="project-list-group"
            data-status={column.category}
            aria-label={column.name}
          >
            <header className="project-list-group-head">
              <h3>
                <Icon size={15} aria-hidden />
                <span>{column.name}</span>
                <span className="board-count">{column.tasks.length}</span>
              </h3>
              <button
                type="button"
                className="project-list-add-btn"
                aria-label={`Add task to ${column.name}`}
                onClick={() => onAddTask(column.id)}
              >
                <Plus size={14} aria-hidden /> Add task
              </button>
            </header>

            {column.tasks.length === 0 ? (
              <p className="project-list-empty">No tasks in {column.name.toLowerCase()}.</p>
            ) : (
              <div className="project-list-rows">
                {column.tasks.map((task) => (
                  <div key={task.id} className="project-list-row">
                    <span className="project-list-id font-mono">{task.identifier}</span>
                    <button
                      type="button"
                      className="project-list-title"
                      onClick={() => onOpenTask(column.id, task)}
                    >
                      {task.title}
                    </button>
                    <div className="project-list-meta">
                      {task.tags.slice(0, 2).map((tag) => (
                        <span key={tag} className="board-tag">
                          #{tag}
                        </span>
                      ))}
                      {task.due && (
                        <Badge className="gap-1">
                          <CalendarDays size={11} aria-hidden />
                          {formatDueDate(task.due)}
                        </Badge>
                      )}
                      <PriorityBadge priority={task.priority} />
                      <label className="project-list-status-wrap">
                        <span className="sr-only">Move {task.title} to column</span>
                        <select
                          value={column.id}
                          onChange={(event) => onMoveTask(task, event.target.value)}
                        >
                          {columns.map((col) => (
                            <option key={col.id} value={col.id}>
                              {col.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

interface TimelineItem {
  id: string;
  kind: "milestone" | "task";
  identifier?: string;
  title: string;
  date: string;
  status: StatusCategory;
  columnId?: string;
  task?: SampleTask;
}

function parseUtcDay(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

export function ProjectTimelineView({
  project,
  onToggleMilestone,
  onOpenTask,
  onAddTask,
}: {
  project: WorkspaceProject;
  onToggleMilestone: (milestoneId: string) => void;
  onOpenTask: (columnId: string, task: SampleTask) => void;
  onAddTask: () => void;
}) {
  const { scheduled, unscheduled, minMs, spanMs, markers } = useMemo(() => {
    const dated: TimelineItem[] = [];
    const undated: Array<{ columnId: string; status: StatusCategory; task: SampleTask }> = [];

    for (const m of project.milestones) {
      if (m.due) {
        dated.push({
          id: m.id,
          kind: "milestone",
          title: m.title,
          date: m.due,
          status: m.done ? "done" : "in_progress",
        });
      }
    }

    for (const col of project.columns) {
      for (const task of col.tasks) {
        if (task.due) {
          dated.push({
            id: task.id,
            kind: "task",
            identifier: task.identifier,
            title: task.title,
            date: task.due,
            status: col.category,
            columnId: col.id,
            task,
          });
        } else {
          undated.push({ columnId: col.id, status: col.category, task });
        }
      }
    }

    dated.sort((a, b) => a.date.localeCompare(b.date));

    const times = dated.map((item) => parseUtcDay(item.date));
    if (project.targetDate) times.push(parseUtcDay(project.targetDate));

    const dayMs = 86_400_000;
    const rawMin = times.length ? Math.min(...times) : Date.parse("2026-01-15T00:00:00Z");
    const rawMax = times.length ? Math.max(...times) : rawMin + 30 * dayMs;
    const start = rawMin - 7 * dayMs;
    const end = Math.max(rawMax + 10 * dayMs, start + 28 * dayMs);
    const span = end - start;

    const tickCount = 4;
    const ticks = Array.from({ length: tickCount }, (_, i) => {
      const ts = start + (span * i) / (tickCount - 1);
      return {
        key: String(i),
        label: new Intl.DateTimeFormat("en", {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }).format(new Date(ts)),
      };
    });

    return { scheduled: dated, unscheduled: undated, minMs: start, spanMs: span, markers: ticks };
  }, [project]);

  return (
    <div className="project-timeline-view">
      <section className="project-panel" aria-label="Chronological roadmap">
        <header className="project-panel-header">
          <div>
            <h2>Roadmap timeline</h2>
            <p className="text-[12px] text-muted">
              Milestones and dated tasks plotted chronologically
              {project.targetDate ? ` · Target ${formatTargetDate(project.targetDate)}` : ""}.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onAddTask}>
            <Plus size={14} aria-hidden /> Add task
          </Button>
        </header>

        {scheduled.length === 0 ? (
          <p className="project-muted-copy">
            Add due dates to tasks or milestones to plot them on the timeline.
          </p>
        ) : (
          <div className="timeline-chart">
            <div className="timeline-axis" aria-hidden>
              <span className="timeline-axis-spacer">Item</span>
              <div className="timeline-axis-ticks">
                {markers.map((marker) => (
                  <span key={marker.key}>{marker.label}</span>
                ))}
              </div>
            </div>

            <ul className="timeline-rows">
              {scheduled.map((item) => {
                const posPct = Math.max(
                  2,
                  Math.min(78, Math.round(((parseUtcDay(item.date) - minMs) / spanMs) * 100)),
                );
                const barWidthPct = item.kind === "milestone" ? 18 : 20;
                return (
                  <li key={`${item.kind}-${item.id}`} className="timeline-row">
                    <div className="timeline-row-label">
                      {item.kind === "milestone" ? (
                        <Flag size={13} aria-hidden className="text-accent" />
                      ) : (
                        <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted">
                          {item.identifier}
                        </span>
                      )}
                      {item.kind === "milestone" ? (
                        <button
                          type="button"
                          className="timeline-item-btn"
                          onClick={() => onToggleMilestone(item.id)}
                        >
                          {item.title}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="timeline-item-btn"
                          onClick={() => {
                            if (item.columnId && item.task) onOpenTask(item.columnId, item.task);
                          }}
                        >
                          {item.title}
                        </button>
                      )}
                    </div>
                    <div className="timeline-track">
                      <span
                        className="timeline-bar"
                        data-kind={item.kind}
                        data-status={item.status}
                        style={{ insetInlineStart: `${posPct}%`, width: `${barWidthPct}%` }}
                      >
                        {formatDueDate(item.date)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {unscheduled.length > 0 && (
        <section className="project-panel" aria-label="Unscheduled tasks">
          <header className="project-panel-header">
            <h2>
              Unscheduled tasks <span className="projects-tab-count">{unscheduled.length}</span>
            </h2>
          </header>
          <div className="timeline-unscheduled">
            {unscheduled.map(({ columnId, task }) => (
              <button
                key={task.id}
                type="button"
                className="timeline-unscheduled-chip"
                onClick={() => onOpenTask(columnId, task)}
              >
                <span className="font-mono text-[11px] text-muted">{task.identifier}</span>
                <span className="truncate">{task.title}</span>
                <PriorityBadge priority={task.priority} />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function ProjectNotesDock({
  linkedNotes,
  open,
  onToggleOpen,
  onEditNote,
  onCreateNote,
  onOpenFullNote,
}: {
  linkedNotes: NoteEntry[];
  open: boolean;
  onToggleOpen: () => void;
  onEditNote: (noteId: string, body: string) => void;
  onCreateNote: () => void;
  onOpenFullNote: (noteId: string) => void;
}) {
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(linkedNotes[0]?.id ?? null);
  const [dockMode, setDockMode] = useState<"blocks" | "preview">("blocks");

  const activeNote = linkedNotes.find((n) => n.id === selectedNoteId) ?? linkedNotes[0] ?? null;

  return (
    <section className="project-notes-dock" data-open={open} aria-label="Project notes dock">
      <div className="project-dock-bar">
        <button
          type="button"
          className="project-dock-toggle"
          aria-expanded={open}
          onClick={onToggleOpen}
        >
          <FileText size={14} aria-hidden />
          <span>Notes</span>
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
        </button>

        <div className="project-dock-tabs">
          {linkedNotes.map((note) => {
            const active = open && activeNote?.id === note.id;
            return (
              <button
                key={note.id}
                type="button"
                className="project-dock-tab"
                data-active={active}
                onClick={() => {
                  setSelectedNoteId(note.id);
                  if (!open) onToggleOpen();
                }}
              >
                <span className="truncate">{note.name}</span>
              </button>
            );
          })}
          <IconButton label="New project note" className="size-7" onClick={onCreateNote}>
            <Plus size={14} aria-hidden />
          </IconButton>
        </div>

        {open && activeNote && (
          <div className="project-dock-right">
            <div className="project-dock-mode" role="group" aria-label="Notes dock mode">
              <button
                type="button"
                aria-pressed={dockMode === "blocks"}
                data-active={dockMode === "blocks"}
                onClick={() => setDockMode("blocks")}
              >
                <LayoutList size={13} aria-hidden /> Edit
              </button>
              <button
                type="button"
                aria-pressed={dockMode === "preview"}
                data-active={dockMode === "preview"}
                onClick={() => setDockMode("preview")}
              >
                <Eye size={13} aria-hidden /> Preview
              </button>
            </div>
            <Button size="sm" variant="ghost" onClick={() => onOpenFullNote(activeNote.id)}>
              <ExternalLink size={13} aria-hidden /> Open in Notes
            </Button>
          </div>
        )}
      </div>

      {open && (
        <div className="project-dock-body">
          {activeNote ? (
            <div className="project-dock-editor">
              <h3 className="project-dock-note-title">{activeNote.name}</h3>
              {dockMode === "blocks" ? (
                <BlockEditor
                  markdown={activeNote.body}
                  onChange={(next) => onEditNote(activeNote.id, next)}
                />
              ) : (
                <MarkdownPreview
                  markdown={activeNote.body}
                  onToggleTask={(idx) =>
                    onEditNote(activeNote.id, toggleCheckboxAtIndex(activeNote.body, idx))
                  }
                />
              )}
            </div>
          ) : (
            <div className="project-dock-empty">
              <p>No notes linked to this project yet.</p>
              <Button size="sm" variant="primary" onClick={onCreateNote}>
                <Plus size={14} aria-hidden /> Create project note
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
