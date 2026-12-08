/**
 * When a booking may be made, and when it stops being the club's to change.
 *
 * Kept apart from the data layer so it can be read and tested without pulling
 * Firebase in, and so there is exactly one answer to each question. There used
 * to be two answers to the second: the screen closed editing for the whole
 * calendar day, while the security rules allowed a write right up to the
 * moment the training started. The visible rule and the enforced one
 * disagreed by up to a working day.
 *
 * Both limits are the resort's to set. `firestore.rules` reads the same two
 * fields off the resort document and applies the same defaults, so a club
 * cannot get round the screen by going to the database. The rules say so at
 * the point where they use them.
 */

/** How a cut-off is expressed. */
export type CutoffMode = "day" | "minutes";

export interface ResortCutoffs {
  /**
   * Booking a slot that does not exist yet. "day" closes the whole calendar
   * day of the training, which is how the app behaved before any of this was
   * configurable and so is the default.
   */
  bookingCutoffMode: CutoffMode;
  bookingCutoffMinutes: number;
  /**
   * In "day" mode, how long before the training day begins the booking
   * closes — minutes, so 360 is 18:00 the day before and 0 is midnight,
   * which is how the day mode behaved before this existed.
   *
   * Minutes rather than the "18:00" the admin types, because
   * `firestore.rules` has to apply the same limit and cannot take a string
   * apart. The screen converts, in `dayCutoffTime` below.
   */
  bookingCutoffDayMinutes: number;
  /**
   * How many days ahead a club may book, counted from today and inclusive:
   * 14 means the whole of the fourteenth day is still open.
   *
   * The resort's, because how far ahead it wants its calendar committed is
   * its own business — a resort that grooms to order wants a fortnight, one
   * that sells a season wants the season. An administrator is not held to
   * it, the same as the deadlines.
   */
  bookingHorizonDays: number;
  /**
   * Changing or cancelling a booking you are on. Measured from the start of
   * the session rather than from midnight: a day boundary gave a 09:00
   * training nine hours of notice and a 13:30 one thirteen and a half, which
   * nobody had decided.
   */
  changeCutoffMode: CutoffMode;
  changeCutoffMinutes: number;
}

export const DEFAULT_CUTOFFS: ResortCutoffs = {
  bookingCutoffMode: "day",
  bookingCutoffMinutes: 120,
  bookingCutoffDayMinutes: 0,
  bookingHorizonDays: 14,
  changeCutoffMode: "minutes",
  changeCutoffMinutes: 120,
};

const MINUTE_MS = 60 * 1000;

/** Reads the settings off a resort document, filling in what is missing. */
export function cutoffsFrom(resortData: unknown): ResortCutoffs {
  const d = (resortData ?? {}) as Partial<ResortCutoffs>;
  return {
    bookingCutoffMode: mode(d.bookingCutoffMode, DEFAULT_CUTOFFS.bookingCutoffMode),
    bookingCutoffMinutes: minutes(
      d.bookingCutoffMinutes,
      DEFAULT_CUTOFFS.bookingCutoffMinutes
    ),
    bookingCutoffDayMinutes: dayMinutes(d.bookingCutoffDayMinutes),
    bookingHorizonDays: horizonDays(d.bookingHorizonDays),
    changeCutoffMode: mode(d.changeCutoffMode, DEFAULT_CUTOFFS.changeCutoffMode),
    changeCutoffMinutes: minutes(
      d.changeCutoffMinutes,
      DEFAULT_CUTOFFS.changeCutoffMinutes
    ),
  };
}

const mode = (value: unknown, fallback: CutoffMode): CutoffMode =>
  value === "day" || value === "minutes" ? value : fallback;

/**
 * A stored minute count is only used when it is a sane positive number.
 *
 * A zero or a negative would quietly disable the limit, and that is not a
 * thing anybody should be able to do by accident — turning a limit off is
 * what the "day" mode and a deliberate value are for.
 */
/**
 * The resort's zone, named once.
 *
 * Every day comparison in the app is made in it rather than in the
 * browser's: a club looking at the calendar from another country must see
 * the same deadline as the resort enforcing it.
 */
const ZONE = "Europe/Bratislava";

/**
 * A closing time is only used when it lands inside the day before.
 *
 * Zero is midnight and the default; a whole day (1440) or more would close
 * the day before entirely, which is a different rule, not this one.
 */
const dayMinutes = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(Math.round(value), 24 * 60 - 1)
    : 0;

/**
 * A horizon is a whole number of days, at least one and at most a year.
 *
 * Zero would mean a club could book nothing at all, which is not a setting
 * anybody should be able to reach by typing; a year is what an
 * administrator sees and there is nothing past it worth offering.
 */
const horizonDays = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.min(Math.round(value), 365)
    : DEFAULT_CUTOFFS.bookingHorizonDays;

const minutes = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;

/**
 * How much of the day before the training is left, as minutes from midnight.
 *
 * Zero minutes before the day starts is midnight, which is 1440 — later than
 * any clock time, so with nothing set the day mode stays exactly what it
 * was: anything from tomorrow on is open all evening.
 */
const closesAtMinute = (cutoffs: ResortCutoffs) =>
  24 * 60 - cutoffs.bookingCutoffDayMinutes;

/** The resort's own wall clock, as minutes from midnight. */
function clockMinute(nowMs: number, timeZone = ZONE): number {
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(nowMs));
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

/** `YYYY-MM-DD` plus a day, staying in that shape. */
function dayAfter(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * Whether a free slot may still be booked.
 *
 * `todayIso` and `dateIso` are plain `YYYY-MM-DD` in the resort's own zone, so
 * the day comparison does not depend on where the browser is.
 *
 * The day mode is "the day before", and the resort may say by when: with
 * `bookingCutoffDayMinutes` set, tomorrow's training closes at that time
 * today, while anything further off is still open. Which is the point — a
 * resort that has to groom the slope cannot be told at 23:50 that a club is
 * coming in the morning.
 */
export function mayBook(
  cutoffs: ResortCutoffs,
  slot: { dateIso: string; startAtMs: number | null | undefined },
  now: { todayIso: string; nowMs: number },
  /**
   * The last day this viewer may book — `forwardLimit` in `seasons.ts`, a
   * fortnight ahead for a club and a year for an administrator, clipped to
   * the end of the season.
   *
   * Passed in rather than worked out here: the two numbers belong to the
   * calendar that shows them, and having them in two modules is how a
   * screen and a rule come to disagree. Left out, there is no far end —
   * which is what every caller meant before the limit was enforced at all.
   */
  latestBookable?: string
): boolean {
  if (latestBookable && slot.dateIso > latestBookable) return false;
  if (cutoffs.bookingCutoffMode === "day") {
    if (slot.dateIso <= now.todayIso) return false;
    if (slot.dateIso > dayAfter(now.todayIso)) return true;
    return clockMinute(now.nowMs) < closesAtMinute(cutoffs);
  }
  return beyond(slot.startAtMs, now.nowMs, cutoffs.bookingCutoffMinutes);
}

/**
 * Whether the clubs on a training may still change or cancel it themselves.
 *
 * An admin is never subject to this — the resort can always act, which is the
 * point of having a resort.
 */
export function clubMayChange(
  cutoffs: ResortCutoffs,
  training: { dateIso: string; startAtMs: number | null | undefined },
  now: { todayIso: string; nowMs: number }
): boolean {
  if (cutoffs.changeCutoffMode === "day") {
    return training.dateIso > now.todayIso;
  }
  return beyond(training.startAtMs, now.nowMs, cutoffs.changeCutoffMinutes);
}

/**
 * Strictly more than `mins` away.
 *
 * A training with no stored start instant is closed rather than open: that
 * would open the window on exactly the documents we know least about.
 */
function beyond(
  startAtMs: number | null | undefined,
  nowMs: number,
  mins: number
): boolean {
  if (typeof startAtMs !== "number") return false;
  return startAtMs - mins * MINUTE_MS > nowMs;
}

/**
 * What the limit actually is, for telling a club: "2 hodiny pred začiatkom",
 * "deň vopred". Every caller puts "najneskôr" in front, so this is a
 * fragment, not a sentence.
 *
 * The "day" mode used to describe itself as "v deň tréningu", which says a
 * club may book on the day — the exact thing `mayBook` refuses, since it
 * wants `dateIso > todayIso`. The screen and the rule contradicting each
 * other is the failure this codebase keeps producing, and here it was the
 * sentence that was wrong, not the check.
 *
 * "Deň vopred" is also what the setting itself is called on the admin
 * screen, so the resort reads its own words back.
 */
export function describeCutoff(cutoffs: ResortCutoffs, which: "booking" | "change"): string {
  const mode = which === "booking" ? cutoffs.bookingCutoffMode : cutoffs.changeCutoffMode;
  const mins = which === "booking" ? cutoffs.bookingCutoffMinutes : cutoffs.changeCutoffMinutes;
  if (mode === "day") {
    const time = dayCutoffTime(cutoffs);
    return time ? `deň vopred do ${time}` : "deň vopred";
  }
  if (mins % 60 === 0) {
    const h = mins / 60;
    return `${h} ${h === 1 ? "hodinu" : h < 5 ? "hodiny" : "hodín"} pred začiatkom`;
  }
  return `${mins} ${mins < 5 ? "minúty" : "minút"} pred začiatkom`;
}

/** One bookable time block on a slope. */
export interface TimeSession {
  startTime: string;
  endTime: string;
}

/**
 * Why a change to a slope would hide bookings, or null if it would not.
 *
 * Pure, and separate from the write, because this is the whole of the rule
 * and it is worth being able to read it in one place: taking away a line or
 * a time block that somebody has booked does not free the slot, it removes
 * the only place the booking could ever appear.
 */
export function wouldHideBookings(
  usage: { highestLineBooked: number; bookedStartTimes: string[] },
  changes: { capacity: number; timeSessions: TimeSession[] }
): string | null {
  if (changes.capacity < usage.highestLineBooked) {
    return (
      `Na trati ${usage.highestLineBooked} sú rezervácie, takže počet tratí ` +
      `nemôže klesnúť pod ${usage.highestLineBooked}.`
    );
  }

  const kept = new Set(changes.timeSessions.map((s) => s.startTime));
  const lost = usage.bookedStartTimes.filter((t: string) => !kept.has(t));
  if (lost.length > 0) {
    return (
      `Na blokoch ${lost.join(", ")} sú rezervácie. Odstránením by zmizli ` +
      "z kalendára, hoci by v systéme zostali."
    );
  }

  return null;
}

/**
 * Why a resort cannot be removed, or null if it can.
 *
 * Deleting a resort is the widest delete in the app: it takes its slopes and
 * their season calendars with it, and every booking and closure in the
 * database points at it by a string that nothing enforces. So the bar is the
 * same as for a slope, only one level up — nothing booked, nothing closed.
 *
 * Slopes and calendars do *not* block it. They are the resort's own, they go
 * with it, and a resort created by mistake usually has one of each: refusing
 * over those would leave no way to undo a typo.
 */
export function whyResortNotDeletable(usage: {
  trainings: number;
  closures: number;
}): string | null {
  if (usage.trainings === 0 && usage.closures === 0) return null;
  return (
    `Stredisko nemožno zmazať — je v ňom ${usage.trainings} rezervácií a ` +
    `${usage.closures} uzávierok. Zmazaním by z kalendára zmizli, ale ` +
    "v systéme aj v mesačnom reporte by zostali.\n\n" +
    "Zmazať sa dá len stredisko, na ktorom sa ešte nerezervovalo. Ak ho " +
    "chcete len prestať ponúkať, nechajte skončiť jeho sezónne kalendáre — " +
    "bez nich sa v ňom nedá rezervovať."
  );
}

/** Why a slope cannot be removed, or null if it can. */
export function whyNotDeletable(usage: {
  trainings: number;
  closures: number;
}): string | null {
  if (usage.trainings === 0 && usage.closures === 0) return null;
  return (
    `Zjazdovku nemožno zmazať — má ${usage.trainings} rezervácií a ` +
    `${usage.closures} uzávierok. Zmazaním by z kalendára zmizli, ale ` +
    "v systéme aj v mesačnom reporte by zostali.\n\n" +
    "Presuňte rezervácie na inú zjazdovku (v kalendári tlačidlom " +
    "PRESUNÚŤ) a potom sa zmazať dá. Ak ju chcete len prestať ponúkať, " +
    "nechajte skončiť jej sezónny kalendár — bez neho sa na nej " +
    "nedá rezervovať."
  );
}

/* --------------------------------------------------------------- contact --- */

/** What the resort's banner shows clubs: where to write, and where to call. */
export interface ResortContact {
  email: string;
  phone: string;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * The resort's contact, as its administrator set it.
 *
 * A resort that never set one falls back to its `email` — the address booking
 * mail already goes to — which is what the banner showed, hardcoded, before
 * this was a setting. Once `contact` exists it wins even when empty, so an
 * administrator can take the address off the banner.
 */
export function contactFrom(resortData: unknown): ResortContact {
  const data = (resortData ?? {}) as Record<string, unknown>;
  const c = data.contact as Record<string, unknown> | undefined;
  if (c && typeof c === "object") {
    return { email: text(c.email), phone: text(c.phone) };
  }
  return { email: text(data.email), phone: "" };
}

/**
 * The booking day-mode closing time as a clock reading, "" for midnight.
 *
 * The admin screen's field, and the end of the sentence a club reads. Stored
 * as minutes before the day begins because the rules need a number; shown as
 * a time because that is what a resort decides.
 */
export function dayCutoffTime(cutoffs: ResortCutoffs): string {
  if (cutoffs.bookingCutoffDayMinutes <= 0) return "";
  const minute = 24 * 60 - cutoffs.bookingCutoffDayMinutes;
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The reverse, for saving what the admin typed. "" and "00:00" mean midnight. */
export function dayCutoffMinutes(time: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return 0;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  if (!Number.isFinite(minute) || minute <= 0 || minute >= 24 * 60) return 0;
  return 24 * 60 - minute;
}

/**
 * The closing times a resort can pick from, every half hour from the morning
 * to midnight.
 *
 * "24:00" is the midnight that *ends* the day before, and it is the one that
 * means no limit at all — which is why this is a list and not a clock field:
 * a time input cannot hold 24:00 and would offer 00:00 instead, the start of
 * the day, saying the opposite of what is meant.
 */
export const DAY_CUTOFF_TIMES: string[] = Array.from(
  { length: (24 - 6) * 2 + 1 },
  (_, i) => {
    const minute = 6 * 60 + i * 30;
    return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(
      minute % 60
    ).padStart(2, "0")}`;
  }
);

/**
 * Whether the resort wants to hear about new bookings at all.
 *
 * A missing field means yes: every resort predates the switch, and silence
 * is not something anybody should inherit by accident. Switched off, the
 * resort has no booking address as far as the app is concerned — see
 * `currentBookingEmail` — so the one place that sends this has nobody to
 * send to, rather than a second condition to remember.
 */
export function notifyOnBooking(resortData: unknown): boolean {
  const value = (resortData as { notifyOnBooking?: unknown } | null)
    ?.notifyOnBooking;
  return value !== false;
}
