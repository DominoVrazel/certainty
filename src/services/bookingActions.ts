import { httpsCallable } from "firebase/functions";
import { functions } from "./FirebaseService";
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
  promoRedeemUrl?: string
) => {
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
        userFirstName,
        userSecondName,
        userTelNumber,
        userEmail,
        emailIdentifier,
        autoConfirmed,
      },
    });
    console.log("Email sent:", result);
  } catch (error) {
    console.error("Error sending email:", error);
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
  withId: boolean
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
            identifier
          )
        : Promise.resolve()
    )
  );
}

/**
 * The resort calls a training off for every club on it, and each is told.
 * The recipients come off the training itself, never from whoever clicked.
 */
export async function cancelForEveryone(training: Training) {
  await cancelTraining(training.id);
  await notifyClubs(
    training,
    `Zrušený tréning ${training.date} ${training.session.startTime}`,
    "USER_DELETE_RES",
    false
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
  if (!mine) return outcome;

  const when = `${training.date} ${training.session.startTime}`;
  await notifyThese(
    [mine],
    training,
    outcome === "deleted"
      ? `Zrušený tréning ${when}`
      : `Zrušená účasť na tréningu ${when}`,
    "USER_DELETE_RES",
    false
  );
  return outcome;
}

/** The resort confirms a booking by hand, and the clubs on it are told. */
export async function confirmAndNotify(training: Training) {
  await confirmTraining(training.id);
  await notifyClubs(
    training,
    `Vaša rezervácia na ${training.date} bola potvrdená`,
    "USER_ACCEPTED_RES",
    true
  );
}
