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
const minutes = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;

/**
 * Whether a free slot may still be booked.
 *
 * `todayIso` and `dateIso` are plain `YYYY-MM-DD` in the resort's own zone, so
 * the day comparison does not depend on where the browser is.
 */
export function mayBook(
  cutoffs: ResortCutoffs,
  slot: { dateIso: string; startAtMs: number | null | undefined },
  now: { todayIso: string; nowMs: number }
): boolean {
  if (cutoffs.bookingCutoffMode === "day") {
    return slot.dateIso > now.todayIso;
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
  if (mode === "day") return "deň vopred";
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

