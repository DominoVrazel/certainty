/**
 * The season-selection rules, run against the exact data that broke in
 * production.
 *
 * These are pure functions over date strings, so they need no emulator — which
 * is the point of having pulled them out of the page. The old logic lived
 * inside a component and compared a season's *name* to a string built from
 * today's date, so there was nothing to test and nothing to notice.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";

/*
 * Imported as TypeScript, which Node strips for us.
 *
 * This used to hand-roll a stripper out of a chain of regexes, and it broke
 * on the first annotation its author had not foreseen: the rule that removed
 * `: string` turned `let last: string | null = null` into
 * `let last | null = null`, and the whole module failed to parse. A test that
 * breaks when somebody writes ordinary TypeScript in the file under test is a
 * trap rather than a safety net.
 */
import {
  calendarCourseOrder,
  currentSeasons,
  forwardLimit,
  rangesOverlap,
  seasonLabel,
  seasonWeeks,
  dayWindow,
  dayWindowStart,
  calendarAnchor,
  firstCalendarDay,
} from "../src/services/seasons.ts";

const season = (name, startDate, endDate) => ({
  id: name,
  season: name,
  startDate,
  endDate,
  weeks: [],
});

describe("currentSeasons", () => {
  // Malá Franková, 5. 11. 2026. The old filter asked whether the name
  // contained "2026/2027"; it did not, so the slope's calendar was blank.
  const malaFrankova = [
    season("sezóna 2025/2026", "2025-06-09", "2026-06-10"),
    season("sezona 2024/2025", "2025-01-10", "2025-06-13"),
  ];

  test("a season running today is shown whatever it is called", () => {
    const named = [season("zima u nas", "2026-10-01", "2027-04-30")];
    assert.deepEqual(
      currentSeasons(named, "2026-11-05").map((s) => s.season),
      ["zima u nas"]
    );
  });

  // Krajňáka's "dg 2026/2027" ran 2026-07-21 to 2027-01-21 and matched all
  // year round, including months it did not cover.
  test("a season is not shown outside the dates it covers", () => {
    const dg = [season("dg 2026/2027", "2026-07-21", "2027-01-21")];
    assert.deepEqual(currentSeasons(dg, "2026-11-05").length, 1);
    assert.deepEqual(currentSeasons(dg, "2027-03-01").length, 0);
  });

  test("the boundary days count as inside the season", () => {
    const one = [season("s", "2026-11-05", "2026-11-05")];
    // A one-day season, on its one day.
    assert.equal(currentSeasons(one, "2026-11-05").length, 1);
    // The day after it has ended there is nothing left to show.
    assert.equal(currentSeasons(one, "2026-11-06").length, 0);
  });

  test("a season that has not started yet is still offered, alone", () => {
    // Deliberate: the day before it opens, that calendar is the only one worth
    // showing. What must not happen is a finished season coming back.
    const mixed = [
      season("skoncila", "2025-06-09", "2026-06-10"),
      season("zacina zajtra", "2026-11-06", "2027-04-30"),
    ];
    assert.deepEqual(
      currentSeasons(mixed, "2026-11-05").map((s) => s.season),
      ["zacina zajtra"]
    );
  });

  test("with nothing running, the season starting soonest is shown", () => {
    const ahead = [
      ...malaFrankova,
      season("zima 2027", "2027-12-01", "2028-04-30"),
      season("sezóna 2026/2027", "2026-12-01", "2027-04-30"),
    ];
    assert.deepEqual(
      currentSeasons(ahead, "2026-11-05").map((s) => s.season),
      ["sezóna 2026/2027"]
    );
  });

  test("only finished seasons means nothing to show, not the newest one", () => {
    // Which is the honest answer for Malá Franková on that date, and why the
    // page now says so instead of rendering an empty calendar.
    assert.deepEqual(currentSeasons(malaFrankova, "2026-11-05"), []);
  });

  test("a season with no dates is ignored rather than throwing", () => {
    const broken = [{ id: "x", season: "x", weeks: [] }];
    assert.deepEqual(currentSeasons(broken, "2026-11-05"), []);
  });

  test("two seasons running at once are both returned, earliest first", () => {
    const both = [
      season("druha", "2026-11-01", "2027-01-01"),
      season("prva", "2026-10-01", "2026-12-01"),
    ];
    assert.deepEqual(
      currentSeasons(both, "2026-11-05").map((s) => s.season),
      ["prva", "druha"]
    );
  });
});

describe("rangesOverlap", () => {
  const a = { startDate: "2026-12-01", endDate: "2027-04-30" };

  test("a range sharing a single day overlaps", () => {
    assert.equal(
      rangesOverlap(a, { startDate: "2027-04-30", endDate: "2027-06-30" }),
      true
    );
    assert.equal(
      rangesOverlap(a, { startDate: "2026-10-01", endDate: "2026-12-01" }),
      true
    );
  });

  test("a range ending the day before does not overlap", () => {
    assert.equal(
      rangesOverlap(a, { startDate: "2026-10-01", endDate: "2026-11-30" }),
      false
    );
    assert.equal(
      rangesOverlap(a, { startDate: "2027-05-01", endDate: "2027-09-30" }),
      false
    );
  });

  test("a range wholly inside another overlaps, and so does the reverse", () => {
    const inner = { startDate: "2027-01-01", endDate: "2027-02-01" };
    assert.equal(rangesOverlap(a, inner), true);
    assert.equal(rangesOverlap(inner, a), true);
  });
});

describe("the order a resort's slopes are offered in", () => {
  test("the second slope first, the rest as stored", () => {
    assert.deepEqual(calendarCourseOrder(["a", "b", "c"]), ["b", "a", "c"]);
  });

  test("one slope, or none, stays as it is", () => {
    assert.deepEqual(calendarCourseOrder(["a"]), ["a"]);
    assert.deepEqual(calendarCourseOrder([]), []);
  });

  test("the stored list is left alone", () => {
    const stored = ["a", "b"];
    calendarCourseOrder(stored);
    assert.deepEqual(stored, ["a", "b"]);
  });
});

describe("naming a season", () => {
  // The form used to show "Sezóna 2027/2028" as its example, and in November
  // 2026 an administrator followed it and named the 2026/2027 calendar
  // 2027/2028. The label has to come from the day, not from a guess written
  // into the markup.
  test("a season straddling the new year keeps one name", () => {
    assert.equal(seasonLabel("2026-11-29"), "2026/2027");
    assert.equal(seasonLabel("2027-03-14"), "2026/2027");
  });

  test("July is the seam", () => {
    assert.equal(seasonLabel("2026-06-30"), "2025/2026");
    assert.equal(seasonLabel("2026-07-01"), "2026/2027");
  });

  test("a date it cannot read names nothing", () => {
    assert.equal(seasonLabel(""), "");
  });
});

describe("the days a season covers", () => {
  const allDays = (s, e) => seasonWeeks(s, e).flatMap((w) => w.days.map((d) => d.date));

  test("nothing before the season starts — the bug on track 7", () => {
    // Reported from production: a season set from 2027-01-01 (a Friday) could
    // be booked from Monday 2026-12-28, the Monday of that week.
    const days = allDays("2027-01-01", "2027-03-31");
    assert.equal(days[0], "2027-01-01");
    assert.equal(days.filter((d) => d < "2027-01-01").length, 0);
  });

  test("nor anything after it ends", () => {
    const days = allDays("2027-01-01", "2027-01-06");
    assert.deepEqual(days, [
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
    ]);
  });

  test("the first week still starts on its Monday, it just joins late", () => {
    const [first] = seasonWeeks("2027-01-01", "2027-01-31");
    assert.equal(first.startOfWeek, "2026-12-28");
    assert.equal(first.days[0].date, "2027-01-01");
    assert.equal(first.days.length, 3); // Friday, Saturday, Sunday
  });

  test("a season that opens on a Monday loses nothing", () => {
    const [first] = seasonWeeks("2027-01-04", "2027-01-31");
    assert.equal(first.startOfWeek, "2027-01-04");
    assert.equal(first.days.length, 7);
  });

  test("a Sunday start is six days past Monday, not one", () => {
    // `(getUTCDay() + 6) % 7` exists for this: Sunday is 0.
    const [first] = seasonWeeks("2027-01-03", "2027-01-31");
    assert.equal(first.startOfWeek, "2026-12-28");
    assert.deepEqual(first.days.map((d) => d.date), ["2027-01-03"]);
  });

  test("one day is one week of one day", () => {
    const weeks = seasonWeeks("2027-02-10", "2027-02-10");
    assert.equal(weeks.length, 1);
    assert.deepEqual(weeks[0].days.map((d) => d.date), ["2027-02-10"]);
  });

  test("the day names match the dates", () => {
    const [first] = seasonWeeks("2027-01-01", "2027-01-03");
    assert.equal(first.days[0].dayOfWeek.sk, "Piatok");
    assert.equal(first.days[2].dayOfWeek.sk, "Nedeľa");
  });

  test("an unusable range gives nothing rather than a guess", () => {
    assert.deepEqual(seasonWeeks("2027-03-31", "2027-01-01"), []);
    assert.deepEqual(seasonWeeks("", "2027-01-01"), []);
  });

  test("every day of a long season is there exactly once", () => {
    const days = allDays("2026-11-23", "2027-04-04");
    const expected =
      (Date.UTC(2027, 3, 4) - Date.UTC(2026, 10, 23)) / 86_400_000 + 1;
    assert.equal(days.length, expected);
    assert.equal(new Set(days).size, expected);
  });
});

describe("paging the day strip", () => {
  /*
   * Seven days from today, then the next seven.
   *
   * It paged by calendar weeks for a week, after a season's first week
   * arrived split across two pages. The cure was worse: the page you opened
   * on reached back to days already gone, and which days a page held
   * depended on the weekday rather than on the day you asked.
   */
  test("the calendar opens on today and offers a week ahead", () => {
    // 2026-12-01 is a Tuesday; nothing about the page depends on that.
    assert.deepEqual(dayWindow("2026-12-01", 0), [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
    ]);
  });

  test("the next page picks up where it left off", () => {
    const next = dayWindow("2026-12-01", 1);
    assert.equal(next.length, 7);
    assert.equal(next[0], "2026-12-08");
    assert.equal(next[6], "2026-12-14");
  });

  test("a Sunday is nothing special any more", () => {
    // Monday-aligned, opening the calendar on a Sunday showed that Sunday
    // alone and six days already gone.
    assert.deepEqual(dayWindow("2026-12-06", 0)[0], "2026-12-06");
    assert.equal(dayWindow("2026-12-06", 0).length, 7);
    assert.equal(dayWindowStart("2026-12-06", 1), "2026-12-13");
  });

  test("the pages follow one another, nothing twice and nothing skipped", () => {
    const seen = [0, 1, 2, 3].flatMap((o) => dayWindow("2026-12-01", o));
    assert.equal(new Set(seen).size, seen.length);
    assert.deepEqual(
      seen,
      Array.from({ length: seen.length }, (_, i) =>
        new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
      )
    );
  });

  test("a page holds only the season's days, and the gaps simply show less", () => {
    // The season opens on Monday 2026-12-21, three pages out.
    const season = seasonWeeks("2026-12-21", "2027-03-31").flatMap((w) =>
      w.days.map((d) => d.date)
    );
    const onPage = (offset) =>
      dayWindow("2026-12-01", offset).filter((d) => season.includes(d));

    assert.deepEqual(onPage(1), []); // 8.–14. 12., before it starts
    assert.deepEqual(onPage(2), ["2026-12-21"]); // 15.–21. 12., its first day
    assert.equal(onPage(3).length, 7); // 22.–28. 12., all season
  });

  test("no page at all without a day to count from", () => {
    assert.deepEqual(dayWindow("", 0), []);
  });
});

describe("how far ahead the calendar reaches", () => {
  const season = (name, startDate, endDate) => ({
    id: name,
    season: name,
    startDate,
    endDate,
    weeks: [
      {
        startOfWeek: startDate,
        endOfWeek: endDate,
        days: [{ date: endDate, dayOfWeek: { en: "Monday", sk: "Pondelok" } }],
      },
    ],
  });
  const running = [season("s", "2026-11-01", "2027-03-31")];

  test("a fortnight for a club, a year for the resort", () => {
    assert.equal(forwardLimit(running, false, "2026-12-08"), "2026-12-22");
    assert.equal(forwardLimit(running, true, "2026-12-08"), "2027-03-31");
  });

  test("the resort's own number is what a club gets", () => {
    assert.equal(forwardLimit(running, false, "2026-12-08", 30), "2027-01-07");
    assert.equal(forwardLimit(running, false, "2026-12-08", 1), "2026-12-09");
  });

  test("and the end of the season stops it whatever the number says", () => {
    assert.equal(forwardLimit(running, false, "2026-12-08", 365), "2027-03-31");
  });
});


describe("where the day strip starts", () => {
  /** A season holding one day per date given, the way the page reads them. */
  const withDays = (name, dates) => ({
    id: name,
    season: name,
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    weeks: [
      {
        startOfWeek: dates[0],
        endOfWeek: dates[dates.length - 1],
        days: dates.map((date) => ({
          date,
          dayOfWeek: { en: "Monday", sk: "Pondelok" },
        })),
      },
    ],
  });

  /*
   * Bachledka, Malá Franková, read out of production on 8. 12. 2026: the
   * season opens on the 12th. Page one ran 8.–14. 12. and three of those
   * days existed, so the club saw three cards, four days of white space, and
   * the rest of the season's opening week behind the arrow.
   */
  const malaFrankova = withDays("2026/2027", [
    "2026-12-12",
    "2026-12-13",
    "2026-12-14",
    "2026-12-15",
    "2026-12-16",
    "2026-12-17",
    "2026-12-18",
    "2026-12-19",
  ]);

  test("the first day of the calendar is read off the days", () => {
    assert.equal(firstCalendarDay([malaFrankova]), "2026-12-12");
    assert.equal(firstCalendarDay([]), null);
    assert.equal(firstCalendarDay([{ id: "x", season: "x", weeks: [] }]), null);
  });

  test("a season still to open starts the strip on its own first day", () => {
    assert.equal(calendarAnchor([malaFrankova], "2026-12-08"), "2026-12-12");
  });

  test("and page one is then a whole week of it, not three days", () => {
    const page = dayWindow(calendarAnchor([malaFrankova], "2026-12-08"), 0);
    assert.deepEqual(page, [
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
    ]);
  });

  test("a season already running starts on today, not back at its opening", () => {
    // The whole point of not being Monday-aligned: the strip never reaches
    // back into days already gone.
    assert.equal(calendarAnchor([malaFrankova], "2026-12-15"), "2026-12-15");
    assert.equal(calendarAnchor([malaFrankova], "2026-12-19"), "2026-12-19");
  });

  test("the last day of a season is still not a reason to go backwards", () => {
    assert.equal(calendarAnchor([malaFrankova], "2027-01-20"), "2027-01-20");
  });

  test("no calendar at all leaves the strip on today", () => {
    assert.equal(calendarAnchor([], "2026-12-08"), "2026-12-08");
  });

  test("the anchor does not widen the horizon", () => {
    /*
     * The consequence that was decided and kept: a club whose fortnight ends
     * before the season opens still reaches nothing. The anchor moves where
     * the strip starts, `forwardLimit` decides how far it may go, and the
     * days are filtered against the limit — so the page starts on a day the
     * club may not look at, and comes out empty, exactly as before.
     */
    const anchor = calendarAnchor([malaFrankova], "2026-11-01");
    assert.equal(anchor, "2026-12-12");
    const limit = forwardLimit([malaFrankova], false, "2026-11-01");
    assert.equal(limit, "2026-11-15");
    assert.ok(
      dayWindow(anchor, 0).every((d) => d > limit),
      "every day of page one is past what the club may look at"
    );
  });
});
