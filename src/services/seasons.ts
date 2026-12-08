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
 * The first date the loaded calendars have a day for.
 *
 * The mirror of `lastCalendarDay`, and read off the days for the same reason:
 * a season's `startDate` can run ahead of the first day it actually holds,
 * and it is the days that get rendered.
 */
export function firstCalendarDay(seasons: Season[]): string | null {
  let first: string | null = null;
  for (const season of seasons) {
    for (const week of season.weeks ?? []) {
      for (const day of week.days ?? []) {
        if (day.date && (first === null || day.date < first)) first = day.date;
      }
    }
  }
  return first;
}

/**
 * The first day of the day strip's first page.
 *
 * Today, unless the season has not opened yet — then its own first day.
 *
 * Anchored on today alone, a season opening part-way through a page gave a
 * club a part-empty first screen and hid the rest of that season's first week
 * behind the arrow. On 8. 12. 2026, with Malá Franková opening on the 12th,
 * page one was 8.–14. 12. and only three of those days existed: three cards
 * and four days of white space, four days before the season opens — which is
 * the only screen most clubs would ever have seen of it.
 *
 * **Only the start moves.** How far ahead a club may look and book is still
 * measured from today (`forwardLimit`), and the strip's days are still
 * filtered against it, so this changes what is on screen and nothing about
 * what is allowed: a season starting past the horizon still shows an empty
 * strip, as it did before.
 *
 * Not to be confused with the Monday alignment that was tried and reverted.
 * That moved every page onto a weekday, so the page a club opened on reached
 * back into days already gone. This moves the first page only, never
 * backwards, and never to a day the viewer could not already have reached.
 */
export function calendarAnchor(seasons: Season[], today: string): string {
  const first = firstCalendarDay(seasons);
  return first && first > today ? first : today;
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
  today: string,
  /**
   * How far ahead a club may look and book, in days — the resort's own
   * setting (`bookingHorizonDays`). Defaulted here as well as there, so a
   * caller that has not read the resort yet behaves as the app did before
   * the setting existed.
   */
  clubDays = 14
): string {
  const byRole = isoAddDays(today, isAdmin ? 365 : clubDays);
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
 * The first day of one page of the calendar's day strip.
 *
 * Seven days from `from`, then the next seven. The strip is "the week
 * ahead", not the calendar's week: a club opening the calendar wants to see
 * from where it is looking, and page boundaries that fall on Mondays have
 * nothing to do with that.
 *
 * `from` is `calendarAnchor` — today, or the season's first day when it has
 * not opened yet. It used to be today flat, which split a season's opening
 * week across two pages.
 *
 * It was Monday-aligned for a week, to stop a season's first week arriving
 * in two pieces. That cure was worse: the page you opened on reached back
 * to days already gone, and which days a page held depended on the weekday
 * rather than on the day you asked.
 */
export function dayWindowStart(from: string, offset: number): string {
  return isoOf(plusDays(atUtc(from), offset * 7));
}

/** The seven dates one page of the day strip offers. */
export function dayWindow(from: string, offset: number): string[] {
  if (!from) return [];
  const start = atUtc(dayWindowStart(from, offset));
  return Array.from({ length: 7 }, (_, i) => isoOf(plusDays(start, i)));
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
