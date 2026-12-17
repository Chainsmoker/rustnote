import { Badge, Button, IconButton } from "@workspace-app/ui";
import { Plus, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { useId, useRef, useState, type DragEvent } from "react";
import { Page, PageHeader } from "../../components/Page";
import { sampleBoard, type SampleTask } from "./sampleBoard";
import { priorityMeta, TaskCard } from "./TaskCard";
import { statusIcons, TaskDialog, type TaskEditor } from "./TaskDialog";
import "./Board.css";

const priorityOrder = ["urgent", "high", "medium", "low"] as const;

export function BoardPreviewPage() {
  const [columns, setColumns] = useState(sampleBoard);
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState("all");
  const [editor, setEditor] = useState<TaskEditor | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ column: string; before?: string } | null>(null);
  const nextId = useRef(8);
  const boardId = useId();
  const filter = query.trim().toLowerCase();
  const hasFilters = Boolean(filter || priority !== "all");

  function putTask(task: SampleTask, destination: string, before?: string) {
    if (task.id === before) return;
    setColumns((previous) =>
      previous.map((column) => {
        const original = column.tasks.findIndex((item) => item.id === task.id);
        if (column.id !== destination && original === -1) return column;
        if (column.id !== destination)
          return { ...column, tasks: column.tasks.filter((item) => item.id !== task.id) };
        if (editor?.task && original >= 0) {
          return {
            ...column,
            tasks: column.tasks.map((item) => (item.id === task.id ? task : item)),
          };
        }
        const tasks = column.tasks.filter((item) => item.id !== task.id);
        const index = tasks.findIndex((item) => item.id === before);
        tasks.splice(index < 0 ? tasks.length : index, 0, task);
        return { ...column, tasks };
      }),
    );
  }

  function deleteTask(task: SampleTask) {
    setColumns((previous) =>
      previous.map((column) => ({
        ...column,
        tasks: column.tasks.filter((item) => item.id !== task.id),
      })),
    );
    setAnnouncement(`Deleted ${task.title}.`);
  }

  function finishDrag() {
    setDragged(null);
    setDropTarget(null);
  }

  function allowDrop(event: DragEvent, column: string, before?: string) {
    if (!dragged) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (column !== dropTarget?.column || before !== dropTarget?.before) {
      setDropTarget(before ? { column, before } : { column });
    }
  }

  function drop(event: DragEvent, columnId: string, before?: string) {
    if (!dragged) return;
    event.preventDefault();
    event.stopPropagation();
    const task = columns.flatMap((column) => column.tasks).find((item) => item.id === dragged);
    if (task && task.id !== before) {
      putTask(task, columnId, before);
      setAnnouncement(
        `${task.title} moved to ${columns.find((column) => column.id === columnId)?.name}.`,
      );
    }
    finishDrag();
  }

  const total = columns.reduce((sum, column) => sum + column.tasks.length, 0);
  const done = columns.find((column) => column.category === "done")?.tasks.length ?? 0;
  const progress = total ? Math.round((done / total) * 100) : 0;

  return (
    <Page className="board-page max-w-none">
      <PageHeader
        title="Board layout preview"
        badge={<Badge>Sample data</Badge>}
        actions={
          <Button variant="primary" onClick={() => setEditor({ column: "todo" })}>
            <Plus aria-hidden size={16} /> New task
          </Button>
        }
      />

      <div className="board-toolbar">
        <div className="board-context">
          <h2>Workspace roadmap</h2>
          <div className="board-progress" aria-label={`${done} of ${total} tasks complete`}>
            <span className="board-progress-track" aria-hidden>
              <span className="board-progress-fill" style={{ width: `${progress}%` }} />
            </span>
            <span className="board-progress-text">
              {done} of {total} complete
            </span>
          </div>
        </div>

        <div className="board-filters">
          <label className="board-search">
            <Search aria-hidden size={15} className="board-search-icon" />
            <span className="sr-only">Search tasks</span>
            <input
              type="search"
              placeholder="Search tasks…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                className="board-search-clear"
                onClick={() => setQuery("")}
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </label>

          <label className="board-select-wrap">
            <SlidersHorizontal aria-hidden size={14} className="board-select-icon" />
            <span className="sr-only">Filter by priority</span>
            <select value={priority} onChange={(event) => setPriority(event.target.value)}>
              <option value="all">All priorities</option>
              {priorityOrder.map((value) => (
                <option key={value} value={value}>
                  {priorityMeta[value].name}
                </option>
              ))}
            </select>
          </label>

          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setQuery("");
                setPriority("all");
              }}
            >
              <RotateCcw size={13} aria-hidden /> Reset
            </Button>
          )}
        </div>
      </div>

      <p role="note" className="board-note">
        Sample changes are not saved. Open a card to edit it or change its status.
      </p>

      {/* Pointer drag operates on the column and list elements. Each card also has a keyboard-accessible status control. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions */}
      {/* Focusable so keyboard users can scroll the board horizontally. */}
      <div
        role="region"
        aria-label="Sample board"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="board-scroll"
        onDragLeave={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          )
            setDropTarget(null);
        }}
      >
        <ol aria-label="Board columns" className="board-columns">
          {columns.map((column) => {
            const Icon = statusIcons[column.category];
            const headingId = `${boardId}-${column.id}`;
            const cards = column.tasks.filter(
              (task) =>
                (priority === "all" || task.priority === priority) &&
                `${task.identifier} ${task.title} ${task.description ?? ""} ${task.tags.join(" ")}`
                  .toLowerCase()
                  .includes(filter),
            );
            return (
              <li key={column.id} className="board-column-item">
                <section
                  aria-labelledby={headingId}
                  className="board-column"
                  data-status={column.category}
                  data-drop={dropTarget?.column === column.id}
                  onDragOver={(event) => allowDrop(event, column.id)}
                  onDrop={(event) => drop(event, column.id)}
                >
                  <header className="board-column-header">
                    <h3 id={headingId}>
                      <Icon size={16} aria-hidden /> {column.name}
                    </h3>
                    <span aria-label={`${cards.length} tasks`} className="board-count">
                      {cards.length}
                    </span>
                    <IconButton
                      label={`Add task to ${column.name}`}
                      className="board-column-header-add"
                      onClick={() => setEditor({ column: column.id })}
                    >
                      <Plus aria-hidden size={16} />
                    </IconButton>
                  </header>

                  <div className="board-column-body">
                    {cards.length > 0 ? (
                      <ul className="board-cards">
                        {cards.map((task) => (
                          <li
                            key={task.id}
                            draggable
                            data-dragging={dragged === task.id}
                            data-insert={dropTarget?.before === task.id && dragged !== task.id}
                            onDragStart={(event) => {
                              event.dataTransfer.setData("text/plain", task.id);
                              event.dataTransfer.effectAllowed = "move";
                              setDragged(task.id);
                            }}
                            onDragEnd={finishDrag}
                            onDragOver={(event) => allowDrop(event, column.id, task.id)}
                            onDrop={(event) => drop(event, column.id, task.id)}
                          >
                            <TaskCard
                              task={task}
                              category={column.category}
                              onOpen={() => setEditor({ column: column.id, task })}
                            />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="board-empty">
                        {column.tasks.length ? "No matching tasks" : "No tasks in this column"}
                      </p>
                    )}

                    <button
                      type="button"
                      className="board-column-add"
                      aria-label={`Add card to ${column.name}`}
                      onClick={() => setEditor({ column: column.id })}
                    >
                      <Plus size={14} aria-hidden />
                      <span>Add card</span>
                    </button>
                  </div>
                </section>
              </li>
            );
          })}
        </ol>
      </div>
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions */}

      <p role="status" className="sr-only">
        {announcement}
      </p>

      {editor && (
        <TaskDialog
          editor={editor}
          columns={columns}
          onClose={() => setEditor(null)}
          onDelete={deleteTask}
          onSave={({ title, description, priority: value, due, tags }, column) => {
            const initial = editor.task ?? {
              id: `preview-${nextId.current}`,
              identifier: `SMP-${nextId.current++}`,
              tags: [],
            };
            const updated: SampleTask = { ...initial, title, priority: value, tags };
            if (description) updated.description = description;
            else delete updated.description;
            if (due) updated.due = due;
            else delete updated.due;
            putTask(updated, column);
            setAnnouncement(editor.task ? `Updated ${title}.` : `Created ${title}.`);
          }}
        />
      )}
    </Page>
  );
}
