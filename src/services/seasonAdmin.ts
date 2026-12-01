import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  query,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "./FirebaseService";
import { assertWritable } from "./maintenance";
import { seasonWeeks } from "./seasons";

/**
 * Changing and removing a season calendar.
 *
 * A season is what makes a slope bookable at all: the calendar renders the
 * days a season lists, and outside one there is nothing to click. So the two
 * things an admin wants here — fix a date that was typed wrong, remove a
 * season created by mistake — both reach further than they look.
 *
 * Shortening or deleting a season that already has bookings inside it would
 * leave them with no day to appear on. They would still exist, still count in
 * the monthly report, and never show up again. Both operations refuse while
 * that is true, the same way a slope does.
 */

export interface SeasonRange {
  id: string;
  season: string;
  startDate: string;
  endDate: string;
}

export class SeasonInUseError extends Error {
  readonly bookings: number;

  constructor(message: string, bookings: number) {
    super(message);
    this.name = "SeasonInUseError";
    this.bookings = bookings;
  }
}

/**
 * How many bookings fall inside a stretch of a slope's calendar.
 *
 * Counted on the server: the answer is almost always used to decide whether
 * a number is zero, and a season can cover hundreds of bookings.
 */
export async function bookingsInRange(
  courseId: string,
  startDate: string,
  endDate: string
): Promise<number> {
  const snap = await getCountFromServer(
    query(
      collection(db, "trainings"),
      where("courseId", "==", courseId),
      where("date", ">=", startDate),
      where("date", "<=", endDate)
    )
  );
  return snap.data().count;
}

/**
 * Moves a season's dates.
 *
 * The name, and so the document id, stays as it is: narrowing a range is the
 * job here, and renaming would mean a new document and a calendar that
 * forgets which days it had.
 *
 * Refused where the new range would drop a day that has bookings on it. The
 * check is deliberately on the days being *lost*, not on the season as a
 * whole — widening a season is always safe, and shortening it is only a
 * problem for what falls outside the result.
 */
export async function updateSeasonRange(
  resortId: string,
  courseId: string,
  seasonId: string,
  next: { startDate: string; endDate: string },
  current: { startDate: string; endDate: string }
): Promise<void> {
  assertWritable();

  const lost: Array<[string, string]> = [];
  if (next.startDate > current.startDate) {
    lost.push([current.startDate, previousDay(next.startDate)]);
  }
  if (next.endDate < current.endDate) {
    lost.push([nextDay(next.endDate), current.endDate]);
  }

  for (const [from, to] of lost) {
    if (from > to) continue;
    const count = await bookingsInRange(courseId, from, to);
    if (count > 0) {
      throw new SeasonInUseError(
        `V dňoch ${from} až ${to} je ${count} rezervácií. Skrátením by ` +
          "zmizli z kalendára, hoci by v systéme zostali.",
        count
      );
    }
  }

  // The days too, not just the dates.
  //
  // The calendar renders exactly the days stored on the season document, so
  // writing the range alone left them as they were: lengthening a season
  // added no day anybody could book, and shortening one left the days it no
  // longer covers on screen. `seasonWeeks` clips to the range at both ends.
  await updateDoc(
    doc(db, "resorts", resortId, "courses", courseId, "seasons", seasonId),
    {
      startDate: next.startDate,
      endDate: next.endDate,
      weeks: seasonWeeks(next.startDate, next.endDate),
    }
  );
}

/**
 * Renames a season calendar.
 *
 * Only the `season` field — the label the admin and the clubs read. The
 * document id was derived from the name when the season was created and
 * stays as it was, which is why this is safe: the days live in `weeks` on
 * this same document, and no booking refers to a season at all. A training
 * is tied to a slope and a date, never to a calendar.
 *
 * The screen used to refuse renaming outright, on the belief that the
 * calendar "remembers its days by its name". It does not, and an
 * administrator who followed the form's hardcoded example and named the
 * 2026/2027 season 2027/2028 had no way back.
 */
export async function renameSeason(
  resortId: string,
  courseId: string,
  seasonId: string,
  name: string
): Promise<void> {
  assertWritable();
  await updateDoc(
    doc(db, "resorts", resortId, "courses", courseId, "seasons", seasonId),
    { season: name.trim() }
  );
}

/** Removes a season, unless something is booked inside it. */
export async function deleteSeason(
  resortId: string,
  courseId: string,
  season: SeasonRange
): Promise<void> {
  assertWritable();

  const count = await bookingsInRange(
    courseId,
    season.startDate,
    season.endDate
  );
  if (count > 0) {
    throw new SeasonInUseError(
      `Sezónny kalendár nemožno zmazať — v jeho období je ${count} ` +
        "rezervácií. Bez kalendára by sa nemali kde zobraziť, hoci by " +
        "v systéme zostali.\n\n" +
        "Presuňte alebo zrušte tie rezervácie a potom sa zmazať dá.",
      count
    );
  }

  await deleteDoc(
    doc(db, "resorts", resortId, "courses", courseId, "seasons", season.id)
  );
}

/** `YYYY-MM-DD` shifted by a day, staying in that shape. */
function shift(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d + days));
  return moved.toISOString().slice(0, 10);
}

const previousDay = (iso: string) => shift(iso, -1);
const nextDay = (iso: string) => shift(iso, 1);
