import type { Training, Participant } from "../../services/trainings";
import { READ_ONLY } from "../../services/maintenance";
import {
  clubMayChange,
  mayBook,
  type ResortCutoffs,
} from "../../services/policy";
import type { ClosedTrack, TimeSession, Viewer } from "../../types/calendar";

/**
 * What one time block on one track is, and what the viewer may do with it.
 *
 * Pulled out of the old `SessionCell` when the calendar became a day grid with
 * a detail panel: the cell shows a summary and the panel carries the buttons,
 * and both have to agree about which buttons exist. Computing it once keeps
 * them from drifting apart — the same reason `policy.ts` exists.
 */
export type SlotState = FreeSlot | BookedSlot | ClosedSlot;

interface SlotBase {
  date: string;
  session: TimeSession;
  lineNumber: number;
  /** Stable key for selection: date, start and track. */
  key: string;
}

export interface FreeSlot extends SlotBase {
  kind: "free";
  /** The resort's booking deadline has not passed yet. */
  bookingOpen: boolean;
  /** A reserve button is offered. */
  mayReserve: boolean;
}

export interface ClosedSlot extends SlotBase {
  kind: "closed";
  reason: string;
  /** Closed for the whole day on this track, not just this block. */
  wholeTrack: boolean;
}

export interface BookedSlot extends SlotBase {
  kind: "booked";
  training: Training;
  participants: [string, Participant][];
  /** The club that made the booking, or the first one on it. */
  owner: Participant | undefined;
  racersFree: number;
  capacity: number;
  isParticipant: boolean;
  isOwner: boolean;
  mayEditNow: boolean;
  mayCancelNow: boolean;
  /** What the cancel button will actually do — see `cancelLabel`. */
  cancelsForEveryone: boolean;
  hasOtherClubs: boolean;
  canJoin: boolean;
  canConfirm: boolean;
  canUnconfirm: boolean;
  canMove: boolean;
  /** Confirmed by the resort by hand, so the clubs on it can no longer change it. */
  clubLocked: boolean;
  /** The club's change deadline passed before the training started. */
  closedToClub: boolean;
}

export function slotKey(date: string, startTime: string, lineNumber: number) {
  return `${date}_${startTime}_${lineNumber}`;
}

export function slotState(args: {
  date: string;
  session: TimeSession;
  lineNumber: number;
  training?: Training;
  /** A closure of the whole track for the day, if any. */
  trackClosure?: ClosedTrack;
  /** A closure of this one block, if any. */
  blockClosure?: ClosedTrack;
  individualLineCapacity: number;
  today: string;
  nowMs: number;
  cutoffs: ResortCutoffs;
  viewer: Viewer;
  /** The last day this viewer may book — see `forwardLimit`. */
  latestBookable?: string;
}): SlotState {
  const { date, session, lineNumber, training, viewer, cutoffs, today, nowMs } = args;
  const base: SlotBase = {
    date,
    session,
    lineNumber,
    key: slotKey(date, session.startTime, lineNumber),
  };

  if (args.trackClosure || args.blockClosure) {
    return {
      ...base,
      kind: "closed",
      reason: (args.trackClosure ?? args.blockClosure)!.reason,
      wholeTrack: !!args.trackClosure,
    };
  }

  /**
   * Whether a free slot may still be booked, by the resort's own rule. A free
   * slot has no stored start instant, so one is built from the slot itself.
   */
  const bookingOpen = mayBook(
    cutoffs,
    {
      dateIso: date,
      // The stored instant where there is one: it was written in the resort's
      // zone, while a date built here is built in the browser's.
      startAtMs:
        training?.startAt?.toMillis() ??
        new Date(`${date}T${session.startTime}:00`).getTime(),
    },
    { todayIso: today, nowMs },
    args.latestBookable
  );

  if (!training) {
    return {
      ...base,
      kind: "free",
      bookingOpen,
      mayReserve: bookingOpen && !READ_ONLY,
    };
  }

  // Derived, not stored: a stored counter baked in whatever capacity applied
  // when it was written.
  const capacity = args.individualLineCapacity;
  const racersFree = Math.max(capacity - training.racersTotal, 0);

  const participants = Object.entries(training.participants ?? {});
  const owner =
    participants.find(([, p]) => p.role === "owner")?.[1] ?? participants[0]?.[1];

  const myUid = viewer.uid;
  const isParticipant = !!(myUid && training.participants?.[myUid]);
  const isOwner = !!(myUid && training.participants?.[myUid]?.role === "owner");

  const mayManage =
    !READ_ONLY && ((viewer.isLoggedIn && isParticipant) || viewer.isAdmin);

  /**
   * A booking the resort accepted *by hand* is the resort's to change. One
   * confirmed automatically locked nothing: nobody decided anything.
   */
  const clubLocked =
    training.status === "confirmed" &&
    training.confirmedBy === "resort" &&
    !viewer.isAdmin;

  // The club's change deadline, shared with `firestore.rules`.
  const clubWindowOpen = clubMayChange(
    cutoffs,
    { dateIso: date, startAtMs: training.startAt?.toMillis() },
    { todayIso: today, nowMs }
  );

  const mayEditNow =
    mayManage && (viewer.isAdmin ? date !== today : clubWindowOpen) && !clubLocked;

  // Cancelling is not editing: an admin can call off anything dated today or
  // later, weather being decided on the day. Mirrors the rules.
  const mayCancelNow = mayEditNow || (mayManage && viewer.isAdmin && date >= today);

  const hasOtherClubs = participants.some(([uid]) => uid !== myUid);
  const cancelsForEveryone = viewer.isAdmin && !isParticipant;

  /** The rules refuse any update once a training has started. */
  const startsInPast = training.startAt
    ? training.startAt.toMillis() <= nowMs
    : date < today;

  const closedToClub =
    !viewer.isAdmin && isParticipant && !clubWindowOpen && !startsInPast;

  /**
   * Joining somebody else's training is booking by another name, so it keeps
   * the booking deadline.
   */
  const canJoin =
    !READ_ONLY &&
    racersFree > 0 &&
    (viewer.isAdmin || bookingOpen) &&
    !isParticipant;

  return {
    ...base,
    kind: "booked",
    training,
    participants,
    owner,
    racersFree,
    capacity,
    isParticipant,
    isOwner,
    mayEditNow,
    mayCancelNow,
    cancelsForEveryone,
    hasOtherClubs,
    canJoin,
    // With automatic confirmation on, a booking is confirmed as it is written,
    // so an unconfirmed one exists only where the resort confirms by hand.
    canConfirm:
      viewer.isAdmin && training.status !== "confirmed" && !startsInPast && !READ_ONLY,
    // Only a confirmation given by hand can be taken back.
    canUnconfirm:
      viewer.isAdmin &&
      training.status === "confirmed" &&
      training.confirmedBy === "resort" &&
      !startsInPast &&
      !READ_ONLY,
    canMove: viewer.isAdmin && date !== today && !READ_ONLY,
    clubLocked,
    closedToClub,
  };
}

/** One button, three outcomes, so it has to say which one. */
export function cancelLabel(slot: BookedSlot): string {
  if (slot.cancelsForEveryone) return "Zrušiť tréning pre všetky kluby";
  if (slot.hasOtherClubs) return "Odhlásiť sa z tréningu";
  return "Zmazať svoju rezerváciu";
}

/** Slovak plural for a count: 1 voľný, 2–4 voľné, 5+ voľných. */
export function plural(n: number, one: string, few: string, many: string) {
  if (n === 1) return one;
  if (n >= 2 && n <= 4) return few;
  return many;
}
