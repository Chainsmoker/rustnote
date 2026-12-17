export type CalendarView = "month" | "week";

function utcDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

export function localToday(now = new Date()) {
  return utcDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export function dayKey(date: Date) {
  return date.toISOString().split("T")[0] ?? "";
}

export function dateFromKey(key: string) {
  return new Date(`${key}T00:00:00Z`);
}

export function addDays(date: Date, days: number) {
  return utcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days);
}

function monday(date: Date) {
  return addDays(date, -((date.getUTCDay() + 6) % 7));
}

export function shiftPeriod(date: Date, view: CalendarView, direction: -1 | 1) {
  if (view === "week") return addDays(date, direction * 7);
  return utcDate(date.getUTCFullYear(), date.getUTCMonth() + direction, 1);
}

export function calendarWeeks(date: Date, view: CalendarView) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const start = monday(view === "month" ? utcDate(year, month, 1) : date);
  const lastWeek = view === "month" ? monday(utcDate(year, month + 1, 0)) : start;
  const weeks: Date[][] = [];

  for (let week = start; week <= lastWeek; week = addDays(week, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(week, index)));
  }
  return weeks;
}

const monthFormat = new Intl.DateTimeFormat("en", {
  year: "numeric",
  month: "long",
  timeZone: "UTC",
});
const weekFormat = new Intl.DateTimeFormat("en", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export const fullDateFormat = new Intl.DateTimeFormat("en", {
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});
export const shortDateFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function periodLabel(date: Date, view: CalendarView) {
  if (view === "month") return monthFormat.format(date);
  const start = monday(date);
  return weekFormat.formatRange(start, addDays(start, 6));
}
