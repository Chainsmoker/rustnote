import { Button, buttonClassName, IconButton } from "@workspace-app/ui";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  RotateCcw,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader } from "../../components/Page";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import { CalendarDetails, type CalendarSelection } from "./CalendarDetails";
import {
  calendarWeeks,
  dateFromKey,
  dayKey,
  fullDateFormat,
  localToday,
  periodLabel,
  shiftPeriod,
  shortDateFormat,
  type CalendarView,
} from "./calendar-dates";
import { calendarTasks, statusCategories } from "./project-calendar";
import "./Calendar.css";

const daysOfWeek = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function CalendarPage() {
  const [today] = useState(localToday);
  const { status: authStatus } = useAuth();
  const { status: loadStatus, loadError, projects, retryLoad } = useProjectsWorkspace();
  const tasks = useMemo(() => calendarTasks(projects), [projects]);
  const [date, setDate] = useState(today);
  const [view, setView] = useState<CalendarView>("month");
  const [status, setStatus] = useState("all");
  const [selection, setSelection] = useState<CalendarSelection | null>(null);
  const todayKey = dayKey(localToday());
  const label = periodLabel(date, view);
  const weeks = calendarWeeks(date, view);
  const filtered = tasks.filter((task) => status === "all" || status === task.category);
  const visibleDays = new Set(
    weeks
      .flat()
      .filter((day) => view === "week" || day.getUTCMonth() === date.getUTCMonth())
      .map(dayKey),
  );
  const datedTasks = filtered
    .filter((task) => visibleDays.has(task.due))
    .sort((a, b) => a.due.localeCompare(b.due));
  const selectedDay = selection?.kind === "day" ? selection.day : selection?.task.due;

  return (
    <Page className="calendar-page max-w-none">
      <PageHeader title="Calendar" />

      {authStatus === "unauthenticated" ? (
        <EmptyState
          icon={<CalendarDays className="size-5" strokeWidth={1.75} />}
          title="Sign in to view the calendar"
          action={
            <Link to="/login?from=%2Fcalendar" className={buttonClassName({ variant: "primary" })}>
              Sign in
            </Link>
          }
        >
          Task due dates from your projects appear here once you are signed in.
        </EmptyState>
      ) : authStatus === "loading" || loadStatus === "loading" ? (
        <p role="status" className="py-8 text-[13px] text-muted">
          Loading due dates…
        </p>
      ) : loadStatus === "error" ? (
        <EmptyState
          icon={<CalendarDays className="size-5" strokeWidth={1.75} />}
          title="Could not load due dates"
          action={
            <Button variant="primary" onClick={retryLoad}>
              <RotateCcw size={14} aria-hidden /> Retry
            </Button>
          }
        >
          {loadError ?? "The API did not respond as expected."}
        </EmptyState>
      ) : (
        <>
          <div className="calendar-toolbar">
            <div className="calendar-period">
              <div className="calendar-step">
                <IconButton
                  label={`Previous ${view}`}
                  onClick={() => setDate((current) => shiftPeriod(current, view, -1))}
                >
                  <ChevronLeft aria-hidden size={18} />
                </IconButton>
                <IconButton
                  label={`Next ${view}`}
                  onClick={() => setDate((current) => shiftPeriod(current, view, 1))}
                >
                  <ChevronRight aria-hidden size={18} />
                </IconButton>
              </div>
              <Button size="sm" onClick={() => setDate(localToday())}>
                Today
              </Button>
              <h2 id="calendar-period" aria-live="polite">
                {label}
              </h2>
            </div>
            <div className="calendar-options">
              <label className="calendar-status-filter">
                <span className="sr-only">Task status</span>
                <ListFilter aria-hidden size={15} />
                <select value={status} onChange={(event) => setStatus(event.target.value)}>
                  <option value="all">All statuses</option>
                  {statusCategories.map((entry) => (
                    <option key={entry.category} value={entry.category}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden size={14} />
              </label>
              <div className="calendar-view" role="group" aria-label="Calendar view">
                <button
                  type="button"
                  aria-pressed={view === "month"}
                  onClick={() => setView("month")}
                >
                  Month
                </button>
                <button
                  type="button"
                  aria-pressed={view === "week"}
                  onClick={() => setView("week")}
                >
                  Week
                </button>
              </div>
            </div>
          </div>

          <div className="calendar-frame" data-view={view}>
            <table className="calendar-grid" aria-labelledby="calendar-period">
              <thead>
                <tr>
                  {daysOfWeek.map((day) => (
                    <th key={day} scope="col">
                      <span aria-hidden>{day.slice(0, 3)}</span>
                      <span className="sr-only">{day}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={dayKey(week[0] ?? date)}>
                    {week.map((day) => {
                      const key = dayKey(day);
                      if (!visibleDays.has(key)) {
                        return (
                          <td key={key} data-outside="true">
                            <time className="calendar-outside-day" dateTime={key}>
                              {day.getUTCDate()}
                            </time>
                          </td>
                        );
                      }
                      const entries = filtered.filter((task) => task.due === key);
                      const isToday = key === todayKey;
                      return (
                        <td key={key}>
                          <button
                            type="button"
                            className="calendar-day-button"
                            aria-label={`${fullDateFormat.format(day)}, ${entries.length} ${entries.length === 1 ? "task" : "tasks"}`}
                            aria-current={isToday ? "date" : undefined}
                            aria-haspopup="dialog"
                            onClick={() => setSelection({ kind: "day", day: key })}
                          >
                            <time dateTime={key}>{day.getUTCDate()}</time>
                            {entries.length > 0 && (
                              <span aria-hidden className="calendar-day-dots">
                                {entries.slice(0, 3).map((task) => (
                                  <span
                                    key={task.id}
                                    className="calendar-status-dot"
                                    data-status={task.category}
                                  />
                                ))}
                              </span>
                            )}
                          </button>
                          {entries.length > 0 && (
                            <ul className="calendar-entries">
                              {entries.map((task) => (
                                <li key={task.id}>
                                  <button
                                    type="button"
                                    className="calendar-entry"
                                    data-status={task.category}
                                    title={task.title}
                                    aria-haspopup="dialog"
                                    onClick={() => setSelection({ kind: "task", task })}
                                  >
                                    <span
                                      aria-hidden
                                      className="calendar-status-dot"
                                      data-status={task.category}
                                    />
                                    <span className="truncate">{task.title}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {datedTasks.length === 0 && (
              <p className="calendar-empty" role="status">
                {tasks.length === 0
                  ? "No tasks have a due date yet. Set one from a project board."
                  : "No matching tasks in this view."}
              </p>
            )}
          </div>

          {datedTasks.length > 0 && (
            <section className="calendar-compact-agenda" aria-labelledby="calendar-agenda-title">
              <h3 id="calendar-agenda-title">Due dates</h3>
              <ul className="calendar-day-list">
                {datedTasks.map((task) => (
                  <li key={task.id}>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setSelection({ kind: "task", task })}
                    >
                      <time dateTime={task.due}>
                        {shortDateFormat.format(dateFromKey(task.due))}
                      </time>
                      <span
                        aria-hidden
                        className="calendar-status-dot"
                        data-status={task.category}
                      />
                      <span>{task.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {selection && (
            <CalendarDetails
              selection={selection}
              tasks={filtered.filter((task) => task.due === selectedDay)}
              onSelect={setSelection}
              onClose={() => setSelection(null)}
            />
          )}
        </>
      )}
    </Page>
  );
}
