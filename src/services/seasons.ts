import type { Season } from "../types/calendar";

/**
 * Which season calendars a slope should show.
 *
 * This used to be decided by the season's *name*. The page built a string from
 * today's date — `"2026/2027"` — and kept a season only if its name contained
 * that substring. Two ways to be wrong, and both happened in production:
 *
 *   - "sezóna 2025/2026" on Malá Franková, running 2025-06-09 to 2026-06-10,
 *     never matched, so that slope's calendar was simply blank.
 *   - "dg 2026/2027" on Krajňáka matched all year regardless of the dates it
 *     actually covered — it showed up only because somebody happened to type
 *     those digits.
 *
 * `startDate` and `endDate` were stored on every season from the start and
 * never consulted. They are what decides it now, and the name is a label.
 */
export function currentSeasons(all: Season[], today: string): Season[] {
  const running = all.filter(
    (s) => !!s.startDate && !!s.endDate && s.startDate <= today && today <= s.endDate
  );
  if (running.length > 0) return byStart(running);

  // Nothing running today. Fall forward to the one that starts soonest, so a
  // slope whose season opens in a fortnight shows that calendar rather than
  // nothing at all — clubs book ahead, and an admin who has just created next
  // winter's calendar needs to see it.
  const upcoming = byStart(all.filter((s) => !!s.startDate && s.startDate > today));
  return upcoming.length > 0 ? [upcoming[0]] : [];
}

const byStart = (seasons: Season[]) =>
  [...seasons].sort((a, b) => a.startDate.localeCompare(b.startDate));

/** Two closed date ranges overlap unless one ends before the other begins. */
export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string }
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/** Today in the resort's own zone, as `YYYY-MM-DD`. */
export function todayIso(timeZone = "Europe/Bratislava"): string {
  // `sv-SE` formats as YYYY-MM-DD, which is the shape the season dates use.
  return new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
}

/**
 * The season a given day belongs to, as "2026/2027".
 *
 * A ski season straddles the new year, so the label cannot be the calendar
 * year: November 2026 and March 2027 are the same season. July is the seam —
 * from it the season is named for the year it starts in, before it for the
 * year it ends in.
 *
 * This exists because the form's example was the literal string "Sezóna
 * 2027/2028", and an admin filling in the 2026/2027 calendar in November 2026
 * followed the example and named it 2027/2028. The wrong label went to
 * production. An example that is a guess about the future will eventually be
 * a wrong instruction; this one is derived from the day it is read on.
 */
export function seasonLabel(dateIso: string): string {
  const [y, m] = dateIso.split("-").map(Number);
  if (!y || !m) return "";
  const start = m >= 7 ? y : y - 1;
  return `${start}/${start + 1}`;
}

/**
 * The last date the loaded calendars actually have a day for.
 *
 * Derived from the days themselves rather than from `endDate`, because that is
 * what decides when the grid runs out: the week view keeps only the days whose
 * date is on screen, so once it is past the final day there is nothing left to
 * render. A season whose `endDate` outruns its last day would otherwise still
 * hand out empty weeks.
 */
export function lastCalendarDay(seasons: Season[]): string | null {
  let last: string | null = null;
  for (const season of seasons) {
    for (const week of season.weeks ?? []) {
      for (const day of week.days ?? []) {
        if (day.date && (last === null || day.date > last)) last = day.date;
      }
    }
  }
  return last;
}

/**
 * How far forward the week navigation may go, as `YYYY-MM-DD`.
 *
 * Two bounds, whichever comes first:
 *
 *   - by role — a club books a fortnight ahead, an admin a year;
 *   - by data — the last day the calendar has.
 *
 * The role bound used to be the only one, computed separately in the page and
 * in the calendar component. An admin could therefore page ten months past the
 * end of the season, every week of it showing "no further training day" with
 * the arrow still lit. Clamping to the data makes the arrow go dead where the
 * calendar does.
 *
 * Measured against the *last* loaded day, not the current season's `endDate`:
 * `currentSeasons` deliberately hands back a season that has not started yet
 * when none is running, and an admin who has just built next winter has to be
 * able to reach it.
 */
export function forwardLimit(
  seasons: Season[],
  isAdmin: boolean,
  today: string
): string {
  const byRole = isoAddDays(today, isAdmin ? 365 : 14);
  const lastDay = lastCalendarDay(seasons);
  return lastDay && lastDay < byRole ? lastDay : byRole;
}

/** `YYYY-MM-DD` plus n days, staying in that shape. */
function isoAddDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const moved = new Date(y, m - 1, d + days);
  return new Intl.DateTimeFormat("sv-SE").format(moved);
}

/**
 * The order a resort's slopes are offered in, and so which one a calendar
 * opens on: the second slope first, then the rest as stored.
 *
 * The rule is old and arbitrary — it put Krajňáka ahead of Malá Franková on
 * Bachledka — but the resort calendar has always opened that way, and the
 * admin's season week opened on the other slope, with a different number of
 * tracks. Both read it from here now, so they open on the same slope.
 */
export function calendarCourseOrder<T>(courses: T[]): T[] {
  if (courses.length < 2) return [...courses];
  return [courses[1], courses[0], ...courses.slice(2)];
}

/* ------------------------------------------------- a season's days --- */

const DAY_NAMES = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  sk: ["Nedeľa", "Pondelok", "Utorok", "Streda", "Štvrtok", "Piatok", "Sobota"],
};

export interface SeasonDay {
  date: string;
  dayOfWeek: { en: string; sk: string };
}

export interface SeasonWeek {
  startOfWeek: string;
  endOfWeek: string;
  days: SeasonDay[];
}

/* Dates are handled in UTC throughout. `new Date("2027-01-01")` parses as
   UTC midnight but `getDay()` answers in local time, so west of Greenwich
   the old code asked which weekday the *previous* day was. */
const atUtc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/**
 * The Monday one page of the calendar's day strip begins on.
 *
 * Pages are whole Monday-to-Sunday weeks, counted from the week containing
 * today. They used to be seven-day windows counted from today itself, which
 * put every later page on today's weekday, and a season week then arrived in
 * two pieces: a season opening on Monday 21. 12. showed that Monday alone at
 * the end of the page 15.–21. 12., with the rest of its week only after
 * another click.
 *
 * The page the calendar opens on still begins today — see `weekWindow`. This
 * is the week it belongs to, which is what the arrows and the forward limit
 * compare, so that one click moves exactly one week.
 */
export function weekWindowStart(today: string, offset: number): string {
  const t = atUtc(today);
  return isoOf(plusDays(t, -((t.getUTCDay() + 6) % 7) + offset * 7));
}

/**
 * The dates one page of the day strip offers.
 *
 * A whole week, except on the page containing today, where the days already
 * past are left out: a club cannot book them, and showing them would put an
 * unreachable Monday at the head of the strip.
 */
export function weekWindow(today: string, offset: number): string[] {
  if (!today) return [];
  const monday = atUtc(weekWindowStart(today, offset));
  const days: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const date = isoOf(plusDays(monday, i));
    if (date >= today) days.push(date);
  }
  return days;
}

/**
 * The days a season covers, grouped into weeks that begin on Monday.
 *
 * Weeks start on Monday because the calendar shows a Monday-to-Sunday strip,
 * so the first and last week of a season are usually partial — and that is
 * the whole point of this function: **a week is clipped to the season at
 * both ends**.
 *
 * It used to be clipped at one. The generator stepped back to the Monday on
 * or before `startDate` and then listed every day from there, capping only
 * the far end against `endDate`. A season opening on Friday 2027-01-01 came
 * out with 2026-12-28 to 12-31 in it, and since the calendar renders exactly
 * the days stored on the season document, those four were bookable — a club
 * could book a slope four days before it opened.
 */
export function seasonWeeks(startDate: string, endDate: string): SeasonWeek[] {
  if (!startDate || !endDate || endDate < startDate) return [];

  const start = atUtc(startDate);
  const end = atUtc(endDate);
  // Days since Monday: Sunday is 0, so it is six days past Monday, not one.
  const monday = plusDays(start, -((start.getUTCDay() + 6) % 7));

  const weeks: SeasonWeek[] = [];
  for (let weekStart = monday; weekStart <= end; weekStart = plusDays(weekStart, 7)) {
    const from = weekStart < start ? start : weekStart;
    const weekEnd = plusDays(weekStart, 6);
    const to = weekEnd > end ? end : weekEnd;

    const days: SeasonDay[] = [];
    for (let d = from; d <= to; d = plusDays(d, 1)) {
      days.push({
        date: isoOf(d),
        dayOfWeek: {
          en: DAY_NAMES.en[d.getUTCDay()],
          sk: DAY_NAMES.sk[d.getUTCDay()],
        },
      });
    }

    weeks.push({
      // The Monday the strip starts on, even when the season joins it later.
      startOfWeek: isoOf(weekStart),
      endOfWeek: isoOf(to),
      days,
    });
  }

  return weeks;
}
