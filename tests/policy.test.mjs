/**
 * The two deadlines a resort sets: how late a club may book, and how late it
 * may change what it booked.
 *
 * Pure functions of settings and two instants, which is exactly why they are
 * worth testing here rather than only through the UI — the boundary is the
 * whole of it, and `firestore.rules` has to agree with it.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CUTOFFS,
  cutoffsFrom,
  clubMayChange,
  mayBook,
  describeCutoff,
  dayCutoffTime,
  dayCutoffMinutes,
} from "../src/services/policy.ts";

const HOUR = 60 * 60 * 1000;
const nowMs = Date.UTC(2026, 10, 27, 10, 0, 0);
const todayIso = "2026-11-27";
const at = (h) => ({ dateIso: todayIso, startAtMs: nowMs + h * HOUR });

describe("what a resort document says", () => {
  test("an empty one means what the app did before the setting existed", () => {
    assert.deepEqual(cutoffsFrom({}), DEFAULT_CUTOFFS);
    assert.deepEqual(cutoffsFrom(null), DEFAULT_CUTOFFS);
    assert.equal(DEFAULT_CUTOFFS.bookingCutoffMode, "day");
    assert.equal(DEFAULT_CUTOFFS.changeCutoffMinutes, 120);
  });

  test("nonsense is ignored rather than obeyed", () => {
    // A zero or a negative would quietly switch the limit off, and nobody
    // should be able to do that by accident.
    const c = cutoffsFrom({
      changeCutoffMinutes: 0,
      bookingCutoffMinutes: -5,
      changeCutoffMode: "sometimes",
    });
    assert.equal(c.changeCutoffMinutes, 120);
    assert.equal(c.bookingCutoffMinutes, 120);
    assert.equal(c.changeCutoffMode, "minutes");
  });

  test("a real value is kept", () => {
    const c = cutoffsFrom({ changeCutoffMinutes: 45, bookingCutoffMode: "minutes" });
    assert.equal(c.changeCutoffMinutes, 45);
    assert.equal(c.bookingCutoffMode, "minutes");
  });
});

describe("changing a booking", () => {
  const c = DEFAULT_CUTOFFS;
  const now = { todayIso, nowMs };

  test("open well before the start", () => {
    assert.equal(clubMayChange(c, at(5), now), true);
  });

  test("closed inside the two hours", () => {
    assert.equal(clubMayChange(c, at(1), now), false);
  });

  test("the boundary itself is closed, not open", () => {
    // Inclusive would let a club edit in the same second the resort stops
    // expecting changes.
    assert.equal(clubMayChange(c, at(2), now), false);
    assert.equal(
      clubMayChange(c, { dateIso: todayIso, startAtMs: nowMs + 2 * HOUR + 1000 }, now),
      true
    );
  });

  test("closed once it has started", () => {
    assert.equal(clubMayChange(c, at(-1), now), false);
  });

  test("a training with no start instant is closed", () => {
    // Rather than treating a missing time as "far away", which would open the
    // window on exactly the documents we know least about.
    assert.equal(clubMayChange(c, { dateIso: todayIso, startAtMs: null }, now), false);
  });

  test("the day mode closes the whole day", () => {
    const day = { ...c, changeCutoffMode: "day" };
    assert.equal(clubMayChange(day, at(10), now), false);
    assert.equal(
      clubMayChange(day, { dateIso: "2026-11-28", startAtMs: nowMs + 24 * HOUR }, now),
      true
    );
  });
});

describe("booking a free slot", () => {
  const now = { todayIso, nowMs };

  test("the default closes the day of the training", () => {
    assert.equal(mayBook(DEFAULT_CUTOFFS, at(5), now), false);
    assert.equal(
      mayBook(DEFAULT_CUTOFFS, { dateIso: "2026-11-28", startAtMs: nowMs + 24 * HOUR }, now),
      true
    );
  });

  test("a resort can open it to a couple of hours before", () => {
    const c = { ...DEFAULT_CUTOFFS, bookingCutoffMode: "minutes", bookingCutoffMinutes: 120 };
    assert.equal(mayBook(c, at(5), now), true);
    assert.equal(mayBook(c, at(1), now), false);
  });
});

describe("telling a club what the limit is", () => {
  test("whole hours read as hours", () => {
    assert.match(describeCutoff(DEFAULT_CUTOFFS, "change"), /2 hodiny pred/);
  });

  test("anything else reads as minutes", () => {
    const c = { ...DEFAULT_CUTOFFS, changeCutoffMinutes: 90 };
    assert.match(describeCutoff(c, "change"), /90 minút pred/);
  });

  test("the day mode names the day that is actually still open", () => {
    const now = { todayIso, nowMs };
    assert.equal(describeCutoff(DEFAULT_CUTOFFS, "booking"), "deň vopred");
    // It read "v deň tréningu" — which promised the one day `mayBook`
    // refuses. The sentence and the check have to agree, so assert both
    // here rather than the wording alone: today is closed, tomorrow is not.
    assert.equal(mayBook(DEFAULT_CUTOFFS, at(5), now), false);
    assert.equal(
      mayBook(DEFAULT_CUTOFFS, { dateIso: "2026-11-28", startAtMs: nowMs + 24 * HOUR }, now),
      true
    );
  });
});

describe("the day mode's own closing time", () => {
  /*
   * "Deň vopred" used to mean midnight, which is no notice at all: a club
   * could book tomorrow's block at 23:50 and a resort that has to groom the
   * slope would find out in the morning. A resort can now say by when.
   *
   * The clock is the resort's own (Europe/Bratislava), so these times are
   * written as UTC instants in winter, an hour behind.
   */
  const at18 = { ...DEFAULT_CUTOFFS, bookingCutoffDayMinutes: 360 };
  const localMs = (h, m = 0) => Date.UTC(2026, 10, 27, h - 1, m, 0);
  const whenever = (h, m) => ({ todayIso, nowMs: localMs(h, m) });
  const tomorrow = { dateIso: "2026-11-28", startAtMs: null };
  const later = { dateIso: "2026-11-29", startAtMs: null };

  test("tomorrow can be booked up to the hour, and not after", () => {
    assert.equal(mayBook(at18, tomorrow, whenever(17, 59)), true);
    assert.equal(mayBook(at18, tomorrow, whenever(18, 0)), false);
    assert.equal(mayBook(at18, tomorrow, whenever(23, 50)), false);
  });

  test("a day further off is not closed by it", () => {
    // The limit is "the day before", so only tomorrow is near enough to be
    // shut. Closing the whole calendar at 18:00 would be a different rule.
    assert.equal(mayBook(at18, later, whenever(23, 50)), true);
  });

  test("today stays closed whatever the hour", () => {
    assert.equal(mayBook(at18, { dateIso: todayIso, startAtMs: null }, whenever(6, 0)), false);
  });

  test("with nothing set it is midnight, exactly as before", () => {
    assert.equal(mayBook(DEFAULT_CUTOFFS, tomorrow, whenever(23, 50)), true);
    assert.equal(DEFAULT_CUTOFFS.bookingCutoffDayMinutes, 0);
  });

  test("the stored number and the time an admin types are the same thing", () => {
    // Minutes before the training day begins, because `firestore.rules` has
    // to apply the same limit and cannot take "18:00" apart.
    assert.equal(dayCutoffMinutes("18:00"), 360);
    assert.equal(dayCutoffTime({ ...DEFAULT_CUTOFFS, bookingCutoffDayMinutes: 360 }), "18:00");
    assert.equal(dayCutoffMinutes("07:30"), 990);
    assert.equal(dayCutoffTime({ ...DEFAULT_CUTOFFS, bookingCutoffDayMinutes: 990 }), "07:30");
  });

  test("midnight, in either direction, is no closing time at all", () => {
    assert.equal(dayCutoffMinutes("00:00"), 0);
    assert.equal(dayCutoffMinutes(""), 0);
    assert.equal(dayCutoffMinutes("nonsense"), 0);
    assert.equal(dayCutoffTime(DEFAULT_CUTOFFS), "");
  });

  test("a nonsense number does not become a limit", () => {
    assert.equal(cutoffsFrom({ bookingCutoffDayMinutes: -60 }).bookingCutoffDayMinutes, 0);
    assert.equal(cutoffsFrom({ bookingCutoffDayMinutes: "18:00" }).bookingCutoffDayMinutes, 0);
    // A whole day or more would close the day before entirely.
    assert.equal(cutoffsFrom({ bookingCutoffDayMinutes: 5000 }).bookingCutoffDayMinutes, 1439);
  });

  test("the club is told the hour, not just the day", () => {
    assert.equal(describeCutoff(at18, "booking"), "deň vopred do 18:00");
    assert.equal(describeCutoff(DEFAULT_CUTOFFS, "booking"), "deň vopred");
  });
});

describe("how far ahead a booking may reach", () => {
  /*
   * The calendar shows a club a fortnight and an administrator a year
   * (`forwardLimit`), and that was all it was: a screen rule. The days past
   * it were not offered, and nothing refused them — a club asking directly
   * was not held to anything. `firestore.rules` mirrors this now, and the
   * limit comes in as a date rather than being worked out here, so the two
   * numbers live in one place.
   */
  const now = { todayIso, nowMs };
  const day = (iso) => ({ dateIso: iso, startAtMs: null });

  test("the last day allowed is still bookable", () => {
    assert.equal(mayBook(DEFAULT_CUTOFFS, day("2026-12-11"), now, "2026-12-11"), true);
  });

  test("the day after it is not", () => {
    assert.equal(mayBook(DEFAULT_CUTOFFS, day("2026-12-12"), now, "2026-12-11"), false);
  });

  test("the near deadline still applies inside it", () => {
    // Today is inside any horizon, and the day mode closes today.
    assert.equal(mayBook(DEFAULT_CUTOFFS, day(todayIso), now, "2026-12-11"), false);
  });

  test("no limit given means no far end, as every caller meant before", () => {
    assert.equal(mayBook(DEFAULT_CUTOFFS, day("2027-06-01"), now), true);
  });
});

describe("the resort's own horizon", () => {
  test("a fortnight until the resort says otherwise", () => {
    assert.equal(DEFAULT_CUTOFFS.bookingHorizonDays, 14);
    assert.equal(cutoffsFrom({}).bookingHorizonDays, 14);
  });

  test("a resort that wants its season open says so", () => {
    assert.equal(cutoffsFrom({ bookingHorizonDays: 120 }).bookingHorizonDays, 120);
  });

  test("nonsense is ignored rather than obeyed", () => {
    // Zero would leave a club unable to book anything at all, which is not
    // a setting to reach by typing; a year is all an administrator sees.
    assert.equal(cutoffsFrom({ bookingHorizonDays: 0 }).bookingHorizonDays, 14);
    assert.equal(cutoffsFrom({ bookingHorizonDays: -5 }).bookingHorizonDays, 14);
    assert.equal(cutoffsFrom({ bookingHorizonDays: "14" }).bookingHorizonDays, 14);
    assert.equal(cutoffsFrom({ bookingHorizonDays: 4000 }).bookingHorizonDays, 365);
  });
});
