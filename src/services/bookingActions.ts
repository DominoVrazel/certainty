import { httpsCallable } from "firebase/functions";
import { functions } from "./FirebaseService";
import { currentBookingEmail } from "./resorts";
import {
  cancelTraining,
  confirmTraining,
  leaveTraining,
  type Training,
} from "./trainings";

/**
 * Booking mail and the two admin actions that send it.
 *
 * Lifted out of ResortPage so the admin screen's season week can cancel and
 * confirm exactly as the calendar does — with the clubs told — instead of
 * growing a second copy that forgets the mail.
 *
 * **The write is awaited, the telling is not.** Every action here used to
 * await its mails before answering, so whoever clicked watched a spinner
 * through two or three Cloud Function calls — measured at 2.4 s locally for
 * one booking, and worse in production, where each of those calls can be a
 * cold start. The database write is what decides whether the action
 * happened; a mail that is one second late is late to somebody's inbox, not
 * to the screen. So the writes stay awaited and the sends are handed off,
 * with their own error handling (`sendEmail` never rejects).
 */

export const sendEmail = async (
  reservationId: string | undefined,
  subject: string,
  recipient: string,
  course: string | undefined,
  courseName: string | undefined,
  date: string | undefined,
  startTime: string | undefined,
  endTime: string | undefined,
  lineNumber: number | undefined,
  racers: number | undefined,
  discipline: string | undefined,
  category: string | undefined,
  tickets: number | undefined,
  promoCodesString: string | undefined,
  userFirstName: string,
  userSecondName: string,
  userTelNumber: string | undefined,
  userEmail: string | undefined,
  emailIdentifier: string,
  /**
   * Whether the booking was confirmed on the spot. Trailing and optional so
   * the mails that have nothing to say about confirmation stay untouched.
   */
  autoConfirmed?: boolean,
  /**
   * Where the club spends its codes, from the resort's own settings.
   * Trailing and optional: the mails with no codes in them never had a
   * link and still do not.
   */
  promoRedeemUrl?: string,
  /**
   * Who cancelled, for the cancellation mail alone. Trailing and optional:
   * the template has always said "ZRUŠENÁ strediskom", which is right when
   * the resort calls a training off and wrong when a club cancels its own
   * booking — and that mail did not exist until now.
   */
  cancelledByClub?: boolean,
  /**
   * For the resort's cancellation mail: whether the training is still there.
   * Trailing and optional, like the rest.
   */
  trainingRemains?: boolean
): Promise<boolean> => {
  const sendEmailFunction = httpsCallable<{
    reservationId: string | undefined;
    emailData: {
      recipient: string;
      subject: string;
      course: string | undefined;
      courseName: string | undefined;
      date: string | undefined;
      startTime: string | undefined;
      endTime: string | undefined;
      lineNumber: number | undefined;
      racers: number | undefined;
      discipline: string | undefined;
      category: string | undefined;
      tickets: number | undefined;
      promoCodesString: string | undefined;
      userFirstName: string;
      userSecondName: string;
      userTelNumber: string | undefined;
      userEmail: string | undefined;
      emailIdentifier: string;
      autoConfirmed?: boolean;
      promoRedeemUrl?: string;
      cancelledByClub?: boolean;
      trainingRemains?: boolean;
    };
  }>(functions, "sendEmail");
  try {
    const result = await sendEmailFunction({
      reservationId: reservationId,
      emailData: {
        recipient,
        subject,
        course,
        courseName,
        date,
        endTime,
        lineNumber,
        startTime,
        racers,
        discipline,
        category,
        tickets,
        promoCodesString,
        promoRedeemUrl,
        cancelledByClub,
        trainingRemains,
        userFirstName,
        userSecondName,
        userTelNumber,
        userEmail,
        emailIdentifier,
        autoConfirmed,
      },
    });
    console.log("Email sent:", result);
    // Answered rather than only logged: the page no longer waits for the
    // mail, so a failure that used to be invisible can now be said out loud
    // ("the booking is saved, the mail did not go") instead of leaving a
    // club waiting for codes that never arrive.
    return true;
  } catch (error) {
    console.error("Error sending email:", error);
    return false;
  }
};

/** Tells every club on a training, through the given mail template. */
function notifyClubs(training: Training, subject: string, identifier: string, withId: boolean) {
  return notifyThese(
    Object.values(training.participants ?? {}),
    training,
    subject,
    identifier,
    withId
  );
}

/** The same, to a chosen few — one club leaving speaks only for itself. */
function notifyThese(
  people: Array<Training["participants"][string]>,
  training: Training,
  subject: string,
  identifier: string,
  withId: boolean,
  cancelledByClub = false
) {
  return Promise.all(
    people.map((p) =>
      p.email
        ? sendEmail(
            withId ? training.id : undefined,
            subject,
            p.email,
            training.courseId,
            training.courseName ?? undefined,
            training.date,
            training.session.startTime,
            training.session.endTime,
            training.lineNumber,
            undefined,
            training.discipline ?? undefined,
            training.category ?? undefined,
            undefined,
            undefined,
            p.firstName ?? "",
            p.secondName ?? "",
            undefined,
            p.email,
            identifier,
            undefined,
            undefined,
            cancelledByClub
          )
        : Promise.resolve(false)
    )
  );
}

/**
 * Hands a batch of mails off and goes.
 *
 * The caller has already written to the database and said so on the screen;
 * this is what is left. Nothing awaits it, so it has to swallow its own
 * errors — an unhandled rejection here would be reported as a crash of
 * whatever happens to be running when it lands.
 */
function inTheBackground(what: string, send: () => Promise<unknown>): void {
  void send().catch((error) => console.error(`${what}:`, error));
}

/**
 * The resort calls a training off for every club on it, and each is told.
 * The recipients come off the training itself, never from whoever clicked.
 */
export async function cancelForEveryone(training: Training) {
  await cancelTraining(training.id);
  // The recipients are read off the copy in memory, so the mails do not
  // need the document that has just been deleted.
  inTheBackground("Zrušenie sa nepodarilo oznámiť klubom", () =>
    notifyClubs(
      training,
      `Zrušený tréning ${training.date} ${training.session.startTime}`,
      "USER_DELETE_RES",
      false
    )
  );
}

/**
 * A club takes itself off a training, and is told so.
 *
 * This is the button a club sees on its own booking, and until now it was
 * the one cancellation that sent nothing at all: `leaveTraining` only writes
 * to the database, and only the resort's "cancel for everyone" was wired to
 * the mail. A club cancelled its training, watched it disappear from the
 * calendar, and got no confirmation of it — while the same club had just
 * received one for making the booking. Reported from production.
 *
 * What the club is told depends on what happened to the training, which is
 * what `leaveTraining` returns: with nobody else on it the training is gone,
 * otherwise it carries on without this club. No link either way — a deleted
 * training has no page, and a club that has left may not read the one it
 * left.
 *
 * The remaining clubs are not written to. They keep the training they
 * booked; who else is on it is in the calendar.
 */
export async function leaveAndNotify(training: Training, uid: string) {
  const mine = training.participants?.[uid];
  const outcome = await leaveTraining(training.id, uid);
  if (mine) {
    // Handed off: the club's card is already gone from the calendar, and
    // these are two Cloud Function calls it would otherwise watch a spinner
    // through.
    inTheBackground("Zrušenie sa nepodarilo oznámiť e-mailom", () =>
      announceLeave(training, mine, outcome)
    );
  }
  return outcome;
}

/** The two mails a club's own cancellation sends. */
async function announceLeave(
  training: Training,
  mine: Training["participants"][string],
  outcome: Awaited<ReturnType<typeof leaveTraining>>
) {
  const when = `${training.date} ${training.session.startTime}`;

  /*
   * The club's own confirmation goes first and is not waited for before the
   * resort's: the two mails have nothing to do with each other, and chained
   * they cost two round trips where one would do.
   */
  const sends: Array<Promise<unknown>> = [
    notifyThese(
      [mine],
      training,
      outcome === "deleted"
        ? `Zrušený tréning ${when}`
        : `Zrušená účasť na tréningu ${when}`,
      "USER_DELETE_RES",
      false,
      // Not the resort: the club is reading about its own click.
      true
    ),
  ];

  /*
   * The resort hears about it as well.
   *
   * It hears about a new booking and heard nothing about a cancellation —
   * it found out by looking at the calendar. The address is the one
   * bookings are announced to, so the resort's "Posielať upozornenia"
   * switch governs both: with it off, `currentBookingEmail` answers with an
   * empty string and there is nobody to write to.
   *
   * Only for a club's own cancellation. When the resort calls a training
   * off it does not need a mail about its own click.
   */
  const resortAddress = await currentBookingEmail(training.resortId, null);
  if (resortAddress) {
    sends.push(
      sendEmail(
        outcome === "deleted" ? undefined : training.id,
        outcome === "deleted"
          ? `Zrušená rezervácia ${when}`
          : `Klub sa odhlásil z tréningu ${when}`,
        resortAddress,
        // The readable name in the `course` slot, which is the one this
        // template prints — the club's cancellation mail reads `courseName`
        // instead, and fed the id here the mail said
        // "Zjazdovka: Tr_ningov__centrum_O_a_V_Kraj_aka".
        training.courseName ?? training.courseId,
        training.courseId,
        training.date,
        training.session.startTime,
        training.session.endTime,
        training.lineNumber,
        undefined,
        training.discipline ?? undefined,
        training.category ?? undefined,
        undefined,
        undefined,
        mine.firstName ?? "",
        mine.secondName ?? "",
        mine.tel_number ?? undefined,
        mine.email ?? undefined,
        "ADMIN_DELETE_RES",
        undefined,
        undefined,
        undefined,
        outcome !== "deleted"
      )
    );
  }

  await Promise.all(sends);
}

/** The resort confirms a booking by hand, and the clubs on it are told. */
export async function confirmAndNotify(training: Training) {
  await confirmTraining(training.id);
  inTheBackground("Potvrdenie sa nepodarilo oznámiť klubom", () =>
    notifyClubs(
      training,
      `Vaša rezervácia na ${training.date} bola potvrdená`,
      "USER_ACCEPTED_RES",
      true
    )
  );
}

/**
 * The promo codes a booking has earned, taken out of the resort's pile.
 *
 * One call, server-side: see `claimPromoCodes` in `functions/src/index.ts`.
 * The page used to read the pile, pick from it and write the rest back,
 * which only an administrator is allowed to do — so for a club the codes
 * went out by mail and stayed in the pile for the next club. The kind of
 * code is decided there too, from the caller's own account rather than from
 * `localStorage`.
 *
 * An error here is not allowed to lose a booking that has already been
 * written: the club gets its training and a mail without codes, and the
 * resort can send them by hand.
 */
export async function claimPromoCodes(
  resortId: string,
  count: number
): Promise<string[]> {
  if (!count || count <= 0) return [];
  try {
    const claim = httpsCallable<
      { resortId: string; count: number },
      { codes?: string[] }
    >(functions, "claimPromoCodes");
    const result = await claim({ resortId, count });
    return (result.data?.codes ?? []).filter((c) => typeof c === "string");
  } catch (error) {
    console.error("Promokódy sa nepodarilo prideliť:", error);
    return [];
  }
}
