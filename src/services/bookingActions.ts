import { httpsCallable } from "firebase/functions";
import { functions } from "./FirebaseService";
import { cancelTraining, confirmTraining, type Training } from "./trainings";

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
  return Promise.all(
    Object.values(training.participants ?? {}).map((p) =>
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
