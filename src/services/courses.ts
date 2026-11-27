import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  query,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "./FirebaseService";
import { assertWritable } from "./maintenance";
import {
  whyNotDeletable,
  wouldHideBookings,
  type TimeSession,
} from "./policy";

export type { TimeSession };

/**
 * Slopes, and what it costs to change one.
 *
 * A slope looks like a small record — a name, a number of lines, a few time
 * blocks — but every booking ever made points at it by id, and so does every
 * closure. Nothing in Firestore enforces that, so the rules this file applies
 * are the only thing standing between an admin tidying up a list and sixteen
 * hundred bookings that still exist, still count in the monthly report, and
 * can no longer be shown on any calendar.
 */

export interface Course {
  id: string;
  name: string;
  /** How many lines the slope has. */
  capacity: number;
  /** How many racers fit on one line in one block. */
  individualLineCapacity: number;
  timeSessions: TimeSession[];
}

/** What already depends on a slope. */
export interface CourseUsage {
  trainings: number;
  closures: number;
  seasons: number;
  /** The highest line number anybody has actually booked, or 0. */
  highestLineBooked: number;
  /** The session start times that have bookings on them. */
  bookedStartTimes: string[];
}

export class CourseInUseError extends Error {
  readonly usage: CourseUsage;

  constructor(message: string, usage: CourseUsage) {
    super(message);
    this.name = "CourseInUseError";
    this.usage = usage;
  }
}

const coursesRef = (resortId: string) =>
  collection(db, "resorts", resortId, "courses");

export async function listCourses(resortId: string): Promise<Course[]> {
  const snap = await getDocs(coursesRef(resortId));
  return snap.docs
    .map((d) => {
      const data = d.data() as Partial<Course>;
      return {
        id: d.id,
        name: data.name ?? d.id,
        capacity: Number(data.capacity ?? 0),
        individualLineCapacity: Number(data.individualLineCapacity ?? 0),
        timeSessions: Array.isArray(data.timeSessions) ? data.timeSessions : [],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "sk"));
}

/**
 * How many bookings and closures a slope carries.
 *
 * Counted on the server rather than fetched: the list needs this for every
 * slope at once, and one of them has nearly nine hundred bookings. Reading
 * them all to find out whether the number is zero would be absurd.
 */
export async function courseBookingCounts(
  courseId: string
): Promise<{ trainings: number; closures: number }> {
  const [t, c] = await Promise.all([
    getCountFromServer(
      query(collection(db, "trainings"), where("courseId", "==", courseId))
    ),
    getCountFromServer(
      query(collection(db, "closures"), where("courseId", "==", courseId))
    ),
  ]);
  return { trainings: t.data().count, closures: c.data().count };
}

/**
 * Counts what points at a slope.
 *
 * Read before offering to delete or shrink one, so the admin is told what it
 * would cost rather than finding out from a calendar that has gone quiet.
 */
export async function courseUsage(
  resortId: string,
  courseId: string
): Promise<CourseUsage> {
  const [trainings, closures, seasons] = await Promise.all([
    getDocs(query(collection(db, "trainings"), where("courseId", "==", courseId))),
    getDocs(query(collection(db, "closures"), where("courseId", "==", courseId))),
    getDocs(collection(db, "resorts", resortId, "courses", courseId, "seasons")),
  ]);

  let highestLineBooked = 0;
  const startTimes = new Set<string>();
  for (const d of trainings.docs) {
    const t = d.data() as { lineNumber?: number; session?: TimeSession };
    highestLineBooked = Math.max(highestLineBooked, Number(t.lineNumber ?? 0));
    if (t.session?.startTime) startTimes.add(t.session.startTime);
  }

  return {
    trainings: trainings.size,
    closures: closures.size,
    seasons: seasons.size,
    highestLineBooked,
    bookedStartTimes: [...startTimes].sort(),
  };
}

/**
 * Changes a slope's settings.
 *
 * The document id is never touched, whatever the name becomes. Every booking
 * and closure refers to the slope by that id, and it was derived from the
 * original name — so renaming a slope by writing a new document would strand
 * everything already on it. The visible name and the stored key part ways
 * here deliberately.
 *
 * Shrinking is refused where it would hide bookings: taking away a line, or a
 * time block, that somebody has already booked does not free the slot, it
 * removes the only place the booking could appear.
 */
export async function updateCourse(
  resortId: string,
  courseId: string,
  changes: {
    name: string;
    capacity: number;
    individualLineCapacity: number;
    timeSessions: TimeSession[];
  }
): Promise<void> {
  assertWritable();

  const usage = await courseUsage(resortId, courseId);

  const hidden = wouldHideBookings(usage, changes);
  if (hidden) throw new CourseInUseError(hidden, usage);

  await updateDoc(doc(db, "resorts", resortId, "courses", courseId), {
    name: changes.name.trim(),
    capacity: changes.capacity,
    individualLineCapacity: changes.individualLineCapacity,
    timeSessions: changes.timeSessions.filter(
      (s) => s.startTime && s.endTime
    ),
  });
}

/**
 * Removes a slope, and the seasons that belong to it.
 *
 * Refused outright while anything is booked on it. Firestore does not cascade,
 * so deleting the document would leave every training and closure pointing at
 * a slope that no longer exists: gone from the calendar, still in the
 * database, still counted by the monthly report. There is deliberately no way
 * to force it from the admin screen — a slope with history is retired by
 * ending its season, not by deleting it.
 *
 * The seasons go, because a season is the slope's own and means nothing
 * without it.
 */
export async function deleteCourse(
  resortId: string,
  courseId: string
): Promise<void> {
  assertWritable();

  const usage = await courseUsage(resortId, courseId);
  const blocked = whyNotDeletable(usage);
  if (blocked) throw new CourseInUseError(blocked, usage);

  const seasons = await getDocs(
    collection(db, "resorts", resortId, "courses", courseId, "seasons")
  );
  await Promise.all(seasons.docs.map((s) => deleteDoc(s.ref)));

  await deleteDoc(doc(db, "resorts", resortId, "courses", courseId));
}
