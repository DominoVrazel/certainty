import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  query,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "./FirebaseService";
import {
  cutoffsFrom,
  whyResortNotDeletable,
  type ResortContact,
  type ResortCutoffs,
} from "./policy";

export { contactFrom, notifyOnBooking, type ResortContact } from "./policy";
import { assertWritable } from "./maintenance";
import { notifyOnBooking } from "./policy";
import { promoRedeemUrl } from "./promoCodes";

/**
 * Settings the resort administrator controls, stored on the resort document.
 */

/** Field name, so the reader and the writer cannot drift apart. */
export const AUTO_CONFIRM_FIELD = "autoConfirmReservations";

/**
 * Whether this resort accepts bookings without anyone confirming them.
 *
 * A missing field counts as on. Every resort that already exists predates the
 * setting, and confirming each booking by hand is exactly the chore it removes
 * — so the default has to be the quiet one.
 */
export function autoConfirmFrom(resortData: unknown): boolean {
  const value = (resortData as Record<string, unknown> | null | undefined)?.[
    AUTO_CONFIRM_FIELD
  ];
  return value !== false;
}

export async function getAutoConfirm(resortId: string): Promise<boolean> {
  const snap = await getDoc(doc(db, "resorts", resortId));
  return autoConfirmFrom(snap.exists() ? snap.data() : null);
}

/** Only an admin may call this; `firestore.rules` enforces it. */
export async function setAutoConfirm(
  resortId: string,
  enabled: boolean
): Promise<void> {
  assertWritable();
  await updateDoc(doc(db, "resorts", resortId), {
    [AUTO_CONFIRM_FIELD]: enabled,
  });
}

/**
 * The two deadlines the resort controls: how late a club may book a slot, and
 * how late it may change one it is already on.
 *
 * Read through `cutoffsFrom`, which fills in what a resort document does not
 * have — every resort predates these fields, and the defaults are what the
 * app did before they existed.
 */
export async function getCutoffs(resortId: string): Promise<ResortCutoffs> {
  const snap = await getDoc(doc(db, "resorts", resortId));
  return cutoffsFrom(snap.exists() ? snap.data() : null);
}

/** Only an admin may call this; `firestore.rules` enforces it. */
export async function setCutoffs(
  resortId: string,
  cutoffs: ResortCutoffs
): Promise<void> {
  await updateDoc(doc(db, "resorts", resortId), { ...cutoffs });
}

/* --------------------------------------------------------------- contact --- */

/** Only the resort's administrator, or a superadministrator; the rules say so. */
export async function setContact(
  resortId: string,
  contact: ResortContact
): Promise<void> {
  assertWritable();
  await updateDoc(doc(db, "resorts", resortId), {
    contact: { email: contact.email.trim(), phone: contact.phone.trim() },
  });
}

/**
 * The address a new booking is announced to — `email` on the resort
 * document, which `ResortPage` reads and hands the mail function as the
 * recipient.
 *
 * It is NOT `contact.email`. That one is only shown to clubs in the banner,
 * and because the banner falls back to this field when no contact is set,
 * the two look like one thing until somebody changes the wrong one and the
 * booking mail quietly keeps going where it always did.
 *
 * Takes effect for the next page load: a club with the calendar already open
 * sends to the address it read when it opened it.
 */
export async function setNotificationEmail(
  resortId: string,
  email: string
): Promise<void> {
  assertWritable();
  await updateDoc(doc(db, "resorts", resortId), { email: email.trim() });
}

/**
 * That same address, read at the moment a booking is announced.
 *
 * The page keeps the copy it read when it opened, and a club can leave the
 * calendar open for a day — long enough for the resort to change the address
 * and still be told nothing. One extra document read per booking buys the
 * answer "it always goes to the current one" without an asterisk.
 *
 * `fallback` is that page-load copy: if this read fails there is no sense in
 * losing the notification over it.
 */
export async function currentBookingEmail(
  resortId: string,
  fallback: string | null
): Promise<string> {
  return (await resortMailSettings(resortId, fallback)).bookingEmail;
}

/** Which address a resort document says to announce bookings to. */
function bookingEmailFrom(data: unknown, fallback: string | null): string {
  // Switched off means no address, so the one place that sends this has
  // nothing to send to — rather than a second thing to remember to check.
  if (!notifyOnBooking(data)) return "";
  const fresh = (data as Record<string, unknown> | null | undefined)?.email;
  if (typeof fresh === "string" && fresh.trim() !== "") return fresh.trim();
  return fallback ?? "";
}

/** Everything about a resort that a booking's mails need. */
export interface ResortMailSettings {
  /** Where a booking is announced. Empty when the resort switched it off. */
  bookingEmail: string;
  /** Where a club spends its promo codes. Empty when none is set. */
  promoRedeemUrl: string;
}

/**
 * Both of those, from one read.
 *
 * They are two settings on one document, and a booking used to fetch it
 * twice — once through `currentBookingEmail` for the resort's address and
 * once through `fetchPromoRedeemUrl` for the redeem link. Two round trips
 * in the critical path of the very action somebody is waiting on, for
 * fields that sit side by side in the same document.
 *
 * Still read at the moment the mails go out rather than at page load: see
 * `currentBookingEmail` above for why.
 */
export async function resortMailSettings(
  resortId: string,
  fallback: string | null
): Promise<ResortMailSettings> {
  try {
    const snap = await getDoc(doc(db, "resorts", resortId));
    const data = snap.exists() ? snap.data() : null;
    return {
      bookingEmail: bookingEmailFrom(data, fallback),
      promoRedeemUrl: promoRedeemUrl(data),
    };
  } catch (error) {
    console.error("Could not re-read the resort's mail settings:", error);
    // A failed read must not lose the notification; the link is a nicety,
    // and the mail says the code either way.
    return { bookingEmail: fallback ?? "", promoRedeemUrl: "" };
  }
}

/** Turns those notifications on or off. The resort's administrator may. */
export async function setNotifyOnBooking(
  resortId: string,
  on: boolean
): Promise<void> {
  assertWritable();
  await updateDoc(doc(db, "resorts", resortId), { notifyOnBooking: on });
}

/* -------------------------------------------------------------- removing --- */

export interface Resort {
  id: string;
  name: string;
}

/** What a resort carries, before anyone offers to delete it. */
export interface ResortUsage {
  trainings: number;
  closures: number;
  courses: number;
}

export class ResortInUseError extends Error {
  readonly usage: ResortUsage;

  constructor(message: string, usage: ResortUsage) {
    super(message);
    this.name = "ResortInUseError";
    this.usage = usage;
  }
}

export async function listResorts(): Promise<Resort[]> {
  const snap = await getDocs(collection(db, "resorts"));
  return snap.docs
    .map((d) => ({ id: d.id, name: (d.data().name as string) ?? d.id }))
    .sort((a, b) => a.name.localeCompare(b.name, "sk"));
}

/**
 * How much of the database points at a resort.
 *
 * The two counts that decide it are aggregates: a resort in its second season
 * has a couple of thousand trainings, and the question here is only ever
 * whether the number is zero.
 */
export async function resortUsage(resortId: string): Promise<ResortUsage> {
  const [trainings, closures, courses] = await Promise.all([
    getCountFromServer(
      query(collection(db, "trainings"), where("resortId", "==", resortId))
    ),
    getCountFromServer(
      query(collection(db, "closures"), where("resortId", "==", resortId))
    ),
    getDocs(collection(db, "resorts", resortId, "courses")),
  ]);
  return {
    trainings: trainings.data().count,
    closures: closures.data().count,
    courses: courses.size,
  };
}

/**
 * Removes a resort, with its slopes and their season calendars.
 *
 * Refused while anything is booked or closed on it. Firestore does not
 * cascade and nothing ties a booking to its resort beyond a string, so the
 * delete would leave those bookings in the database — out of every calendar,
 * still counted by the monthly report, and pointing at a resort that no
 * longer exists.
 *
 * The slopes and calendars underneath do go, and they have to go explicitly:
 * a subcollection outlives its parent document in Firestore, so deleting the
 * resort alone would leave them as orphans that no screen can reach and no
 * query will ever list.
 *
 * This is the superadministrator's: `firestore.rules` allows the resort
 * document to be deleted by nobody else. The "nothing booked" half of the
 * rule is not expressible there — rules cannot query a collection — so it
 * lives here, the same way the overlap check for seasons does.
 */
export async function deleteResort(resortId: string): Promise<void> {
  assertWritable();

  const usage = await resortUsage(resortId);
  const blocked = whyResortNotDeletable(usage);
  if (blocked) throw new ResortInUseError(blocked, usage);

  const courses = await getDocs(collection(db, "resorts", resortId, "courses"));
  for (const course of courses.docs) {
    const seasons = await getDocs(collection(course.ref, "seasons"));
    await Promise.all(seasons.docs.map((s) => deleteDoc(s.ref)));
    await deleteDoc(course.ref);
  }

  await deleteDoc(doc(db, "resorts", resortId));
}
