import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection,
  getDocs,
  getDoc,
  doc,
  deleteDoc,
  setDoc,
  Timestamp,
} from "firebase/firestore";
import { parseISO } from "date-fns";
import { db } from "../services/FirebaseService";
import {
  cancelForEveryone,
  claimPromoCodes,
  confirmAndNotify,
  leaveAndNotify,
  sendEmail,
} from "../services/bookingActions";
import { Link } from "react-router-dom";

import ReservationModal from "./ReservationModal";
import EditReservationModal from "./EditReservationModal";
import ReservationDetailsModal from "./ReservationDetailsModal";
import AddToTrainingModal from "./AddToTrainigModal";
import CloseTrackModal from "./CloseTrackModal";
import ShowInfoModal from "./ShowInfoModal";
import { fetchPromoRedeemUrl, promoSendingOn } from "../services/promoCodes";

import LoadingAnimation, { LoaderState } from "./LoadingAnimation";
import CalendarWeek from "./calendar/CalendarWeek";
import MoveTrainingModal from "./MoveTrainingModal";
import { slotKey, useTrainingWeek } from "../hooks/useTrainingWeek";
import { calendarAnchor, calendarCourseOrder, currentSeasons, forwardLimit, todayIso, dayWindow, dayWindowStart } from "../services/seasons";
import {
  contactFrom,
  resortMailSettings,
  type ResortContact,
} from "../services/resorts";
import { notify, notifyError, notifyWarn } from "../services/toast";
import { cutoffsFrom, DEFAULT_CUTOFFS, type ResortCutoffs } from "../services/policy";
import { readWithRetry } from "../services/resilience";
import { useAdminIdentity } from "../hooks/useAdminIdentity";
import { mayAdminister } from "../services/roles";
import { ReadOnlyError, assertWritable } from "../services/maintenance";
import {
  unconfirmTraining,
  createTraining,
  closureId,
  joinTraining,
  // Aliased: the page already has state called moveTraining.
  moveTraining as moveTrainingTo,
  slotId,
  TrainingError,
  type Training,
} from "../services/trainings";
import type {
  CalendarActions,
  Day,
  Season,
  Week,
} from "../types/calendar";

import "../Modal.css";
import "../ResortPage.css";
import "../Calendar.css";
import "./calendar/ResortCalendar.css";
import resortHero from "../assets/images/resort-hero.jpg";

interface ResortPageProps {
  resortId: string;
  isLoggedIn: boolean;
}

/**
 * The codes for a booking, or none at all.
 *
 * The claim is the first step of the chain that follows a booking, and it
 * used to be awaited bare: anything it threw — a transaction losing to a
 * contending write, the callable unreachable — took the rest of the chain
 * with it, so neither the club's confirmation nor the resort's notice was
 * ever sent. The booking was in the database and nobody was told.
 *
 * The booking is already made by the time this runs, so a confirmation
 * without codes beats no confirmation. The club is told that the codes are
 * missing, which is a thing the resort can put right by hand; a mail that
 * never arrived is not.
 */
async function claimCodesOrNone(
  resortId: string,
  tickets: number
): Promise<string> {
  if (!tickets) return "";
  try {
    return (await claimPromoCodes(resortId, tickets)).join(",");
  } catch (error) {
    console.error("claimPromoCodes:", error);
    notifyWarn(
      "Promo kódy sa nepodarilo prideliť. Rezervácia platí — o kódy požiadajte stredisko."
    );
    return "";
  }
}



const ResortPage: React.FC<ResortPageProps> = ({ resortId, isLoggedIn }) => {
  const [courses, setCourses] = useState<{ id: string; name: string }[]>([]);
  const [seasons, setSeasons] = useState<Record<string, Season[]>>({});
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [courseCapacities, setCourseCapacities] = useState<
    Record<string, number>
  >({});
  const [individualLineCapacities, setIndividualLineCapacities] = useState<
    Record<string, number>
  >({});
  const [weekOffset, setWeekOffset] = useState<Record<string, number>>({});
  const lang = "sk";

  const [selectedSession, setSelectedSession] = useState<{
    date: string;
    session: { startTime: string; endTime: string };
    course: string; // Include course in selectedSession
    lineNumber: number;
    existingDetails?: any;
  } | null>(null);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false); // State to control edit modal
  const [editTraining, setEditTraining] = useState<Training | null>(null);
  const [moveTraining, setMoveTraining] = useState<Training | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [detailsTraining, setDetailsTraining] = useState<Training | null>(null);
  const [isAddToTrainingModalOpen, setIsAddToTrainingModalOpen] =
    useState(false);
  const [addToTrainingSession, setAddToTrainingSession] = useState<{
    date: string;
    session: { startTime: string; endTime: string };
    course: string;
    lineNumber: number;
    sportClub: string;
  } | null>(null);

  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [closeTrackDetails, setCloseTrackDetails] = useState<{
    course: string;
    lineNumber: number;
    date: string;
  } | null>(null);

  const [isShowInfoModalOpen, setisShowInfoModalOpen] = useState(false);
  const handleInfoClick = () => {
    setisShowInfoModalOpen(true);
  };
  /**
   * Whether the viewer runs *this* resort.
   *
   * It used to be the plain `isAdmin` flag, which was the same answer on
   * every resort page in the system — so the administrator of one resort got
   * the resort's own controls (close a trail, book for a club, cancel
   * anybody's training, walk past the end of the season) on a competitor's
   * calendar. `firestore.rules` now refuses those writes, but the buttons
   * should not be there to press.
   */
  const { who } = useAdminIdentity();
  const isAdmin = mayAdminister(who, resortId);
  const viewerUid = localStorage.getItem("userId");

  /**
   * Which page of the day strip the chosen slope is on, and the week it is.
   *
   * Derived, not stored: the window used to be kept as a `Date` beside the
   * offset that produced it, and two pieces of state saying the same thing
   * can disagree. `dayWindowStart` is the rule, and the strip's own days
   * come from `dayWindow` below — both from this one number.
   */
  const weekPage = selectedCourse ? weekOffset[selectedCourse] || 0 : 0;

  /**
   * Where page zero starts: today, or the season's first day when it has not
   * opened yet. Per slope, because each has its own calendar — and read by
   * the window, both arrows and the strip's days, so none of them can
   * disagree about which page is the first one.
   */
  const calendarAnchorIso = useMemo(
    () =>
      calendarAnchor(
        selectedCourse ? seasons[selectedCourse] ?? [] : [],
        todayIso()
      ),
    [seasons, selectedCourse]
  );

  const weekStart = parseISO(dayWindowStart(calendarAnchorIso, weekPage));

  /** How late this resort lets clubs book and change. Defaults until read. */
  const [cutoffs, setCutoffs] = useState<ResortCutoffs>(DEFAULT_CUTOFFS);

  // One rule, read by both the arrow and the handler below. Keeping it in two
  // places is how the arrow stayed lit for ten months of empty weeks after the
  // season had ended.
  const forwardLimitIso = useMemo(
    () =>
      forwardLimit(
        selectedCourse ? seasons[selectedCourse] ?? [] : [],
        isAdmin,
        todayIso(),
        cutoffs.bookingHorizonDays
      ),
    [seasons, selectedCourse, isAdmin, cutoffs.bookingHorizonDays]
  );

  const { bySlot, closureBySlot } = useTrainingWeek(
    resortId,
    selectedCourse,
    weekStart
  );

  const [resortEmail, setResortEmail] = useState<string | null>(null);
  /**
   * Whether this resort hands out promo codes at all.
   *
   * The booking and joining forms ask how many training tickets a club is
   * ordering, and the only thing that number does is decide how many promo
   * codes are mailed. A resort with sending switched off (Jasná, for one)
   * was still asking the question and then ignoring the answer.
   *
   * On until the document says otherwise, like everywhere else the setting
   * is read — an unread resort must not hide a field that belongs there.
   */
  const [promoOn, setPromoOn] = useState(true);
  // The banner's contact, set by the resort in Nastavenia strediska.
  const [contact, setContact] = useState<ResortContact>({ email: "", phone: "" });
  /** Shown in the banner; the id until the resort document arrives. */
  const [resortName, setResortName] = useState<string>(resortId);
  /** The calendar's picked day and block; see CalendarWeek. */
  const [calSelection, setCalSelection] = useState<{ date: string | null; key: string | null }>({ date: null, key: null });
  const [verifyLoadingState, setVerifyLoadingState] = useState(
    LoaderState.Loading
  );


  useEffect(() => {
    const fetchCoursesAndSeasons = async () => {
      try {
        const coursesSnapshot = await readWithRetry(() =>
          getDocs(collection(db, "resorts", resortId, "courses"))
        );
        const fetchedCourses: { id: string; name: string }[] = [];
        const fetchedSeasons: Record<string, Season[]> = {};
        const courseCapacities: Record<string, number> = {};
        const individualLineCapacities: Record<string, number> = {}; // New state for individual line capacities

        for (const doc of coursesSnapshot.docs) {
          const courseName = doc.id;
          const courseData = doc.data();
          fetchedCourses.push({ id: courseName, name: courseData.name });
          courseCapacities[courseName] = courseData.capacity;
          individualLineCapacities[courseName] =
            courseData.individualLineCapacity;

          const seasonsSnapshot = await readWithRetry(() =>
            getDocs(
            collection(
              db,
              "resorts",
              resortId,
              "courses",
              courseName,
              "seasons"
            )
            )
          );
          const allSeasons: Season[] = seasonsSnapshot.docs.map((seasonDoc) => {
            const data = seasonDoc.data();
            return {
              id: seasonDoc.id,
              season: data.season,
              startDate: data.startDate ?? "",
              endDate: data.endDate ?? "",
              weeks: (data.weeks ?? []).map((week: Week) => ({
                ...week,
                days: week.days.map((day: Day) => ({
                  ...day,
                  timeSessions: courseData.timeSessions || [],
                })),
              })),
            };
          });

          // By date, not by what the season is called. See currentSeasons().
          const relevant = currentSeasons(allSeasons, todayIso());
          if (relevant.length > 0) {
            fetchedSeasons[courseName] = relevant;
          }
        }

        const ordered = calendarCourseOrder(fetchedCourses);

        setCourses(ordered);
        setSeasons(fetchedSeasons);
        setCourseCapacities(courseCapacities);
        setIndividualLineCapacities(individualLineCapacities);

        if (ordered.length > 0) {
          setSelectedCourse(ordered[0].id);
        }
      } catch (error) {
        console.error("Error fetching data: ", error);
      } finally {
        // The calendar itself is driven by a listener now, so the page is ready
        // as soon as the courses and seasons it renders have arrived.
        setVerifyLoadingState(LoaderState.Finished);
      }
    };

    const fetchResortEmail = async () => {
      try {
        const resortDoc = await getDoc(doc(db, "resorts", resortId));
        if (resortDoc.exists()) {
          const resortData = resortDoc.data();
          setResortEmail(resortData.email);
          setContact(contactFrom(resortData));
          if (resortData.name) setResortName(resortData.name);
          setCutoffs(cutoffsFrom(resortData));
          setPromoOn(promoSendingOn(resortData));
        } else {
          console.error("Resort document does not exist.");
        }
      } catch (error) {
        console.error("Error fetching resort email: ", error);
      }
    };

    fetchCoursesAndSeasons();
    fetchResortEmail();
  }, [db, resortId]);

  const handleNextWeek = (course: string) => {
    const nextOffset = (weekOffset[course] || 0) + 1;

    // The same comparison the arrow is disabled by, so a click that slipped
    // through anyway cannot land somewhere the arrow would have refused.
    if (dayWindowStart(calendarAnchorIso, nextOffset) <= forwardLimitIso) {
      setWeekOffset((prev) => ({ ...prev, [course]: nextOffset }));
    }
  };

  const handlePreviousWeek = (course: string) => {
    const previousOffset = (weekOffset[course] || 0) - 1;

    // This week is as far back as it goes. The guard used to compare the
    // page's first day with today, which worked only while a page started on
    // today; a Monday-aligned one starts in the past on most days of the
    // week, and comparing dates would have locked the calendar on whichever
    // week it opened on.
    if (previousOffset < 0) return;

    setWeekOffset((prev) => ({ ...prev, [course]: previousOffset }));
  };


  /**
   * Opens the booking form for a free time block.
   *
   * Only reachable from a free block: its card and the detail panel offer Rezervovať, which
   * is what calls this, in its no-training branch alone. A booked block is
   * opened with `onShowDetails` instead. The branch that used to be here read
   * the booking back out of the legacy `reservations` collection — unreachable
   * since the calendar moved onto the trainings model, and it would have
   * returned nothing once that collection is dropped.
   */
  const handleSessionClick = (
    date: string,
    session: { startTime: string; endTime: string },
    course: string,
    lineNumber: number
  ) => {
    if (!isLoggedIn) {
      notifyError("Pre rezervovanie trate je potrebné prihlásenie.");
      return;
    }
    setSelectedSession({ date, session, course, lineNumber });
  };

  const handleReservationSubmit = async (formData: any) => {
    try {
      setVerifyLoadingState(LoaderState.Loading);
      if (!selectedSession) {
        console.error("Error: selectedSession is undefined or null.");
        return;
      }


      const courseDoc = await getDoc(
        doc(db, "resorts", resortId, "courses", selectedSession.course)
      );
      const courseName = courseDoc.exists()
        ? courseDoc.data().name
        : selectedSession.course;

      const userEmail = localStorage.getItem("userEmail");
      const userFirstName = localStorage.getItem("userFirstName");
      const userSecondName = localStorage.getItem("userSecondName");

      const uid = localStorage.getItem("userId");
      if (!uid) {
        notifyError("Musíte sa najprv prihlásiť.");
        return;
      }

      // One transaction over a slot-derived document id. Capacity is checked
      // against what the transaction reads, not against a number captured when
      // the modal opened.
      const { id: trainingId, autoConfirmed } = await createTraining(
        {
          resortId,
          courseId: selectedSession.course,
          date: selectedSession.date,
          session: selectedSession.session,
          lineNumber: selectedSession.lineNumber,
        },
        {
          uid,
          sportClub: localStorage.getItem("userSportClub"),
          firstName: userFirstName,
          secondName: userSecondName,
          email: userEmail,
          tel_number: localStorage.getItem("userTel_number"),
          racers: formData.racers,
          coaches: formData.coaches ?? 0,
          tickets: formData.tickets,
        },
        {
          discipline: formData.discipline,
          category: formData.category,
          courseName,
          capacity: individualLineCapacities[selectedSession.course],
          note: formData.note,
        }
      );

      console.log("Rezervácia úspešne uložená!");

      /*
       * The booking is written, so the club is told — now, not after the
       * mails.
       *
       * It used to wait for all of this: the promo codes out of the pile,
       * the resort's settings, then the club's mail and the resort's, one
       * after another. Measured on the emulator, click to confirmation was
       * 2 389 ms across 24 requests; in production the three Cloud Function
       * calls are the slow part, each able to be a cold start. None of it
       * decides whether the booking happened — `createTraining` did that,
       * above, in one transaction.
       *
       * This is only safe because the confirmation is part of the page.
       * With `alert()` it was not: a modal alert blocks the page's thread,
       * so anything left over could not run until somebody pressed OK —
       * which is exactly the production report ("the mail arrives only when
       * I dismiss the alert") that the awaits were added for. Take the alert
       * away and the handler keeps running while the notice is read.
       */
      const booked = selectedSession;
      setSelectedSession(null);
      notify("Ďakujeme za rezerváciu, tešíme sa na vás.");

      const announce = async () => {
        /*
         * One code per ticket ordered, claimed and spent in one server-side
         * transaction — the browser may not write the resort's pile.
         *
         * After the booking, never before. Claimed first, as it used to be,
         * a slot somebody else had taken a moment earlier left the codes
         * gone from the pile with nobody holding them: the booking was
         * refused and the codes were already spent.
         */
        const promoCodesString = await claimCodesOrNone(
          resortId,
          formData.tickets
        );

        /*
         * Both settings from one read — the address bookings are announced
         * to and the redeem link — rather than the two reads of the same
         * document this used to do. Read now rather than at page load: the
         * resort can change either in Nastavenia strediska, and a club with
         * the calendar open since yesterday would otherwise keep announcing
         * its bookings to the old address.
         */
        const { bookingEmail, promoRedeemUrl } = await resortMailSettings(
          resortId,
          resortEmail
        );

        const sends: Array<Promise<boolean>> = [];
        let clubMail: Promise<boolean> | null = null;

        if (userEmail && userFirstName && userSecondName) {
          clubMail = sendEmail(
            trainingId,
            `Rezervácia tréningu na ${booked.date} je vytvorená`,
            userEmail,
            courseName,
            booked.course,
            booked.date,
            booked.session.startTime,
            booked.session.endTime,
            booked.lineNumber,
            formData.racers,
            formData.discipline,
            formData.category,
            formData.tickets,
            promoCodesString,
            userFirstName,
            userSecondName,
            undefined,
            undefined,
            "USER_SUCCESS_RES",
            autoConfirmed,
            // No codes, no link: the mails without codes never had one.
            promoCodesString ? promoRedeemUrl : ""
          );
          sends.push(clubMail);
        } else {
          console.error("User email is null. Cannot send email.");
        }

        // No address means the resort has switched these announcements off,
        // or never had one — either way there is nobody to tell.
        if (bookingEmail && userEmail && userFirstName && userSecondName) {
          sends.push(
            sendEmail(
              trainingId,
              `Nová rezervácia tréningu na ${booked.date}`,
              bookingEmail,
              courseName,
              booked.course,
              booked.date,
              booked.session.startTime,
              booked.session.endTime,
              booked.lineNumber,
              formData.racers,
              formData.discipline,
              formData.category,
              formData.tickets,
              undefined,
              userFirstName,
              userSecondName,
              localStorage.getItem("userTel_number") || "",
              userEmail,
              "ADMIN_SUCCESS_RES"
            )
          );
        }

        // Together, not one after the other: they are two unrelated mails.
        await Promise.all(sends);

        // The club's own mail is the one that carries its codes, so a
        // failure is worth saying out loud. It used to be a line in the
        // console, which nobody reads — and now that the page no longer
        // waits for the mail, nothing else would hint at it.
        if (clubMail && (await clubMail) === false) {
          notifyWarn(
            "Rezervácia je uložená, ale potvrdzovací e-mail sa nepodarilo odoslať. " +
              "Ozvite sa prosím stredisku."
          );
        }
      };

      announce().catch((error) => {
        console.error("Rezerváciu sa nepodarilo oznámiť:", error);
        notifyWarn(
          "Rezervácia je uložená, ale potvrdzovací e-mail sa nepodarilo odoslať."
        );
      });
    } catch (error) {
      console.error("Error saving reservation: ", error);
      notifyError(
        error instanceof TrainingError || error instanceof ReadOnlyError
          ? error.message
          : "Rezerváciu sa nepodarilo uložiť."
      );
    } finally {
      // In a `finally`, because the spinner replaces the whole calendar.
      //
      // It was switched off on the success path only, so every refusal left
      // it turning for ever and the page had to be reloaded to get the
      // calendar back. The commonest refusal is the one that matters most:
      // two clubs going for the same slot, where the second is told somebody
      // beat them to it and then loses the page that would show them what is
      // still free. Every other handler here already does this.
      setVerifyLoadingState(LoaderState.Finished);
    }
  };

  const handleCloseModal = () => {
    setSelectedSession(null);
  };

  /**
   * One control, two outcomes.
   *
   * A club that merely joined leaves, and the training carries on for everyone
   * else — previously the joined clubs lived in a subcollection of the booking,
   * so cancelling it stranded them. The organising club (or an admin) removing
   * itself cancels the training only when nobody else is left; otherwise the
   * earliest joiner takes it over. The service decides, because only it sees
   * the participant list inside the transaction.
   */
  const handleLeaveOrCancel = async (training: Training) => {
    const uid = localStorage.getItem("userId");
    if (!uid) return;

    const others = Object.keys(training.participants ?? {}).filter(
      (k) => k !== uid
    );
    const isParticipant = !!training.participants?.[uid];
    const cancellingForEveryone = isAdmin && !isParticipant;

    const question = cancellingForEveryone
      ? "Naozaj zrušiť tento tréning pre všetky kluby?"
      : others.length > 0 && training.participants?.[uid]?.role !== "owner"
      ? "Naozaj sa odhlásiť z tohto tréningu?"
      : others.length > 0
      ? "Naozaj sa odhlásiť? Tréning zostane ostatným klubom."
      : "Naozaj zrušiť túto rezerváciu?";

    if (!window.confirm(question)) return;

    setVerifyLoadingState(LoaderState.Loading);
    try {
      // Cancelling for everyone tells the clubs that lose the training; the
      // recipients come off the training itself (see bookingActions).
      if (cancellingForEveryone) {
        await cancelForEveryone(training);
      } else {
        await leaveAndNotify(training, uid);
      }
    } catch (error) {
      console.error("Error leaving training: ", error);
      notifyError(
        error instanceof TrainingError || error instanceof ReadOnlyError
          ? error.message
          : "Pri zrušení rezervácie došlo k chybe."
      );
    } finally {
      // No refetch: the week listener repaints on its own.
      setVerifyLoadingState(LoaderState.Finished);
    }
  };

  const handleEdit = (training: Training) => {
    setEditTraining(training);
    setIsEditModalOpen(true); // Open the edit modal
  };

  /**
   * The resort confirms a booking.
   *
   * Briefly this was the club's own job, each one ticking off its attendance.
   * That asked a club to restate what booking the slot had already said, and
   * left the party that plans trails and lifts around these with no say. It is
   * the resort's again — and it covers the whole training, because a resort
   * accepts the session rather than one club of the three on it.
   *
   * Only offered when the resort has switched automatic confirmation off.
   */
  const handleConfirmTraining = async (training: Training) => {
    if (!isAdmin) return;
    if (
      !window.confirm(
        `Potvrdiť rezerváciu na ${training.date} o ${training.session.startTime}?`
      )
    )
      return;

    try {
      setVerifyLoadingState(LoaderState.Loading);
      await confirmAndNotify(training);
    } catch (error) {
      console.error("Error confirming training: ", error);
      notifyError(
        error instanceof TrainingError || error instanceof ReadOnlyError
          ? error.message
          : "Rezerváciu sa nepodarilo potvrdiť."
      );
    } finally {
      setVerifyLoadingState(LoaderState.Finished);
    }
  };

  /**
   * The resort takes a confirmation back.
   *
   * Confirming locks the booking to the clubs on it, so there has to be a way
   * out that is not "cancel the whole training". Asked for explicitly, because
   * it un-tells the clubs something they were told.
   */
  const handleUnconfirmTraining = async (training: Training) => {
    if (!isAdmin) return;
    if (
      !window.confirm(
        `Zrušiť potvrdenie rezervácie na ${training.date} o ${training.session.startTime}? ` +
          "Kluby ju budú môcť znova meniť."
      )
    )
      return;

    try {
      setVerifyLoadingState(LoaderState.Loading);
      await unconfirmTraining(training.id);
    } catch (error) {
      console.error("Error unconfirming training: ", error);
      notifyError(
        error instanceof TrainingError || error instanceof ReadOnlyError
          ? error.message
          : "Potvrdenie sa nepodarilo zrušiť."
      );
    } finally {
      setVerifyLoadingState(LoaderState.Finished);
    }
  };

  /**
   * Moves a booking to another slot, keeping every club already on it.
   * Previously the only option was delete and rebook, which lost the joiners.
   */
  const handleMoveTraining = async (target: {
    date: string;
    session: { startTime: string; endTime: string };
    lineNumber: number;
  }) => {
    if (!moveTraining) return;
    try {
      setVerifyLoadingState(LoaderState.Loading);
      await moveTrainingTo(moveTraining.id, {
        resortId,
        courseId: moveTraining.courseId,
        ...target,
      });
      setMoveTraining(null);
    } catch (error) {
      console.error("Error moving training: ", error);
      notifyError(
        error instanceof TrainingError
          ? error.message
          : "Trening sa nepodarilo presunut."
      );
    } finally {
      setVerifyLoadingState(LoaderState.Finished);
    }
  };


  const handleAddToTrainingClick = (
    date: string,
    session: { startTime: string; endTime: string },
    course: string,
    lineNumber: number,
    sportClub: string
  ) => {
    setAddToTrainingSession({ date, session, course, lineNumber, sportClub });
    setIsAddToTrainingModalOpen(true);
  };

  const handleAddToTrainingSubmit = async (formData: {
    racers: number;
    coaches?: number;
    tickets?: number;
  }) => {
    if (!addToTrainingSession) return;

    const { date, session, course, lineNumber, sportClub } =
      addToTrainingSession;
    const uid = localStorage.getItem("userId");
    const userEmail = localStorage.getItem("userEmail");
    const userFirstName = localStorage.getItem("userFirstName");
    const userSecondName = localStorage.getItem("userSecondName");

    if (!uid || !userEmail || !userFirstName || !userSecondName) {
      console.error("User information is missing. Cannot add to training.");
      return;
    }

    try {
      setVerifyLoadingState(LoaderState.Loading);

      const trainingId = slotId({
        resortId,
        courseId: course,
        date,
        session,
        lineNumber,
      });

      // The capacity check happens inside the transaction, against the
      // participants it reads there. The old code subtracted from a number the
      // modal had captured when it opened.
      await joinTraining(
        trainingId,
        {
          uid,
          sportClub: localStorage.getItem("userSportClub"),
          firstName: userFirstName,
          secondName: userSecondName,
          email: userEmail,
          tel_number: localStorage.getItem("userTel_number"),
          racers: formData.racers,
          coaches: formData.coaches ?? 0,
          // On the participant too, the same as a booking: the monthly
          // report counts tickets per club, and a joining club's were
          // nowhere.
          tickets: formData.tickets ?? 0,
        },
        individualLineCapacities[course]
      );

      setIsAddToTrainingModalOpen(false);
      setAddToTrainingSession(null);
      notify("Boli ste pridaní na tréning.");

      /*
       * The codes and the mail, after the club has been told — the same
       * shape as a booking's, and for the same reason: nothing here decides
       * whether the club is on the training.
       */
      const announce = async () => {
        /*
         * One code per ticket ordered, here as well.
         *
         * This asked for codes unconditionally and handed exactly one out
         * on every join, while the form had no ticket field at all: a club
         * that ordered nothing was mailed a training ticket, and a club
         * that needed three had no way to say so. The field is in the form
         * now.
         */
        const promoCodesString = await claimCodesOrNone(
          resortId,
          formData.tickets ?? 0
        );

        const sent = await sendEmail(
          trainingId,
          // With diacritics, like every other subject this app sends.
          `Pridanie na tréning ${date} je potvrdené`,
          userEmail,
          undefined,
          course,
          date,
          session.startTime,
          session.endTime,
          lineNumber,
          formData.racers,
          // The `discipline` slot carries the club whose training this is —
          // the template says so, and it was being sent nothing: the mail
          // read "Pridali ste sa ku v deň 2026-12-02", with the club
          // missing.
          sportClub,
          undefined,
          formData.tickets ?? 0,
          promoCodesString,
          userFirstName,
          userSecondName,
          undefined,
          undefined,
          "USER_ADDED_TO_TRAINING",
          undefined,
          // Only when a code actually came out: no codes, no link, no read.
          promoCodesString ? await fetchPromoRedeemUrl(resortId) : ""
        );
        if (!sent) {
          notifyWarn(
            "Ste pridaní na tréning, ale potvrdzovací e-mail sa nepodarilo odoslať. " +
              "Ozvite sa prosím stredisku."
          );
        }
      };

      announce().catch((error) => {
        console.error("Pridanie sa nepodarilo oznámiť:", error);
        notifyWarn(
          "Ste pridaní na tréning, ale potvrdzovací e-mail sa nepodarilo odoslať."
        );
      });
    } catch (error) {
      console.error("Error adding to training: ", error);
      notifyError(
        error instanceof TrainingError
          ? error.message
          : "Pri pridávaní na tréning došlo k chybe."
      );
    } finally {
      setVerifyLoadingState(LoaderState.Finished);
    }
  };

  const handleCloseTrack = async (
    course: string,
    lineNumber: number,
    date: string,
    reason: string,
    session: { startTime: string; endTime: string } | null
  ) => {
    try {
      assertWritable();
      // A whole-day closure and a single-block one are the same document with
      // a different scope, so one query serves both.
      await setDoc(
        doc(
          db,
          "closures",
          closureId(resortId, course, date, lineNumber, session?.startTime)
        ),
        {
          resortId,
          courseId: course,
          date,
          lineNumber,
          scope: session ? "session" : "day",
          session,
          startAt: Timestamp.fromDate(
            new Date(`${date}T${session?.startTime ?? "00:00"}:00`)
          ),
          reason,
          closedAt: new Date(),
          closedBy: localStorage.getItem("userId"),
        }
      );
    } catch (error) {
      console.error("Error closing track: ", error);
      notifyError(
        error instanceof ReadOnlyError
          ? error.message
          : "Trať sa nepodarilo zavrieť."
      );
    }
  };

  const handleOpenTrack = async (
    course: string,
    lineNumber: number,
    date: string,
    /** Omitted for a whole-day closure, given for a single block. */
    startTime?: string
  ) => {
    try {
      assertWritable();
      await deleteDoc(
        doc(
          db,
          "closures",
          closureId(resortId, course, date, lineNumber, startTime)
        )
      );
    } catch (error) {
      console.error("Error reopening track: ", error);
      notifyError(
        error instanceof ReadOnlyError
          ? error.message
          : "Trať sa nepodarilo otvoriť."
      );
    }
  };


  // --- calendar wiring ------------------------------------------------------
  //
  // The calendar is memoised, so everything handed to it has to keep a stable
  // identity between renders — otherwise React.memo compares new objects every
  // time and nothing is actually skipped.

  const viewer = useMemo(
    () => ({
      isLoggedIn,
      isAdmin,
      email: localStorage.getItem("userEmail"),
      // Participants are keyed by Auth uid in the new model.
      uid: viewerUid,
    }),
    [isLoggedIn, isAdmin, viewerUid]
  );

  const trainingFor = useCallback(
    (date: string, startTime: string, endTime: string, lineNumber: number) =>
      bySlot.get(slotKey(date, startTime, endTime, lineNumber)),
    [bySlot]
  );

  const closedTrackFor = useCallback(
    (lineNumber: number, date: string) => {
      const closure = closureBySlot.get(`${date}_ALL_${lineNumber}`);
      return closure ? { reason: closure.reason ?? "" } : undefined;
    },
    [closureBySlot]
  );

  const closureForSessionFor = useCallback(
    (lineNumber: number, date: string) => (startTime: string) => {
      const closure = closureBySlot.get(`${date}_${startTime}_${lineNumber}`);
      return closure ? { reason: closure.reason ?? "" } : undefined;
    },
    [closureBySlot]
  );

  const visibleDaysForSelectedCourse = useMemo(() => {
    if (!selectedCourse) return [];
    const dates = new Set(dayWindow(calendarAnchorIso, weekPage));
    return (seasons[selectedCourse] ?? [])
      .flatMap((s) => s.weeks.flatMap((w) => w.days))
      .filter((d) => dates.has(d.date));
  }, [seasons, selectedCourse, weekPage, calendarAnchorIso]);

  const sessionsForSelectedCourse = useMemo(() => {
    if (!selectedCourse) return [];
    const days = (seasons[selectedCourse] ?? []).flatMap((s) =>
      s.weeks.flatMap((w) => w.days)
    );
    return days.find((d) => d.timeSessions?.length)?.timeSessions ?? [];
  }, [seasons, selectedCourse]);

  const calendarActions = useMemo<CalendarActions>(
    () => ({
      onReserve: (date, session, lineNumber) =>
        handleSessionClick(date, session, selectedCourse ?? "", lineNumber),
      onEdit: (training) => handleEdit(training),
      onLeaveOrCancel: (training) => handleLeaveOrCancel(training),
      onShowDetails: (training) => {
        setDetailsTraining(training);
        setIsDetailsModalOpen(true);
      },
      onJoinTraining: (date, session, lineNumber, sportClub) =>
        handleAddToTrainingClick(
          date,
          session,
          selectedCourse ?? "",
          lineNumber,
          sportClub
        ),
      onConfirm: (training) => handleConfirmTraining(training),
      onUnconfirm: (training) => handleUnconfirmTraining(training),
      onMove: (training) => {
        setMoveTraining(training);
      },
      onCloseTrack: (lineNumber, date) => {
        setCloseTrackDetails({
          course: selectedCourse ?? "",
          lineNumber,
          date,
        });
        setIsCloseModalOpen(true);
      },
      onOpenTrack: (lineNumber, date) =>
        handleOpenTrack(selectedCourse ?? "", lineNumber, date),
      onOpenBlock: (lineNumber, date, startTime) =>
        handleOpenTrack(selectedCourse ?? "", lineNumber, date, startTime),
    }),
    [selectedCourse, isAdmin]
  );

  const courseSeasons = selectedCourse ? seasons[selectedCourse] ?? [] : [];
  // Every current season of the slope in one calendar: seasons may not
  // overlap (see seasons.ts), so their weeks never collide.
  const courseWeeks = useMemo(
    () => courseSeasons.flatMap((s) => s.weeks),
    [courseSeasons]
  );

  return (
    <div className="rc-page">
    <div className="rc resort-page">
      {/*
        The resort's banner. The photo is one shared picture for now: a resort
        has a logo in Storage but no photo of its own yet, which would need an
        upload in the admin screen and a rule beside the logo's.
      */}
      <section className="rc-hero" aria-label={`Stredisko ${resortName}`}>
        <div
          className="rc-hero-img"
          style={{ backgroundImage: `url(${resortHero})` }}
          aria-hidden="true"
        ></div>
        <div className="rc-hero-shade" aria-hidden="true"></div>
        <div className="rc-hero-txt">
          {courseSeasons[0]?.season && (
            <span className="rc-hero-pill">{courseSeasons[0].season}</span>
          )}
          <h1 className="rc-hero-h">{resortName}</h1>
          <p className="rc-hero-sub">Rezervácia tréningových tratí</p>
        </div>
        {(contact.email || contact.phone) && (
          <div className="rc-hero-contact">
            {contact.email && (
              <a href={`mailto:${contact.email}`}>
                <i className="fas fa-envelope" aria-hidden="true"></i>
                {contact.email}
              </a>
            )}
            {contact.phone && (
              <a href={`tel:${contact.phone.replace(/\s+/g, "")}`} className="rc-num">
                <i className="fas fa-phone-alt" aria-hidden="true"></i>
                {contact.phone}
              </a>
            )}
          </div>
        )}
      </section>
      <div className="rc-hero-bar">
        <div className="rc-seg-wrap">
          <span className="rc-seg-lbl" id="rc-seg-lbl">
            Zjazdovka
          </span>
          {/* Phones get a native dropdown: the long slope names do not fit as
              buttons side by side. Shown and hidden by width in the CSS. */}
          <select
            className="rc-seg-select"
            aria-label="Zjazdovka"
            value={selectedCourse ?? ""}
            onChange={(e) => {
              setSelectedCourse(e.target.value);
              setCalSelection({ date: null, key: null });
            }}
          >
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
          <div className="rc-seg" role="group" aria-labelledby="rc-seg-lbl">
            {courses.map((course) => (
              <button
                key={course.id}
                type="button"
                className={"rc-seg-b" + (course.id === selectedCourse ? " on" : "")}
                aria-pressed={course.id === selectedCourse}
                title={course.name}
                onClick={() => {
                  setSelectedCourse(course.id);
                  setCalSelection({ date: null, key: null });
                }}
              >
                {course.name}
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="rc-btn ghost" onClick={handleInfoClick}>
          <i className="far fa-question-circle" aria-hidden="true"></i> Návod
        </button>
      </div>

      {verifyLoadingState === LoaderState.Loading ? (
        <div className="loading-animation-container">
          <LoadingAnimation state={verifyLoadingState} />
        </div>
      ) : (
        <>
          {selectedCourse && courseSeasons.length > 0 && (
            <CalendarWeek
              weeks={courseWeeks}
              weekStart={weekStart}
              capacity={courseCapacities[selectedCourse] || 0}
              individualLineCapacity={individualLineCapacities[selectedCourse] || 0}
              closedTrackFor={closedTrackFor}
              closureForSessionFor={closureForSessionFor}
              trainingFor={trainingFor}
              viewer={viewer}
              cutoffs={cutoffs}
              actions={calendarActions}
              onPreviousWeek={() => handlePreviousWeek(selectedCourse)}
              onNextWeek={() => handleNextWeek(selectedCourse)}
              forwardLimit={forwardLimitIso}
              anchor={calendarAnchorIso}
              lang={lang}
              selection={calSelection}
              onSelectionChange={setCalSelection}
            />
          )}

          {/* A slope with no current season used to render nothing at all — no
              calendar, no explanation — which looks exactly like a broken page
              and is what sent us hunting for a bug in the booking code. */}
          {selectedCourse && !seasons[selectedCourse]?.length && (
            <div className="rc-panel rc-noseason no-season" data-testid="no-season">
              <span className="rc-noseason-ic" aria-hidden="true">
                <i className="far fa-calendar-times"></i>
              </span>
              <div>
                <h2>Pre túto zjazdovku nie je vytvorený žiadny aktuálny sezónny kalendár.</h2>
                <p>
                  {viewer.isAdmin
                    ? "Vytvorte ho v administrácii v časti Sezóny. Kalendár sa zobrazuje podľa dátumov sezóny, nie podľa jej názvu."
                    : "Rezervácie budú dostupné, keď stredisko sezónu vytvorí. Skúste zatiaľ inú zjazdovku."}
                </p>
                {viewer.isAdmin && (
                  <Link to="/AdminPage" className="rc-btn ghost">
                    Otvoriť administráciu
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Modal to reserve a session */}
          {selectedSession && (
            <ReservationModal
              date={selectedSession.date}
              session={selectedSession.session}
              individualLineCapacity={
                individualLineCapacities[selectedSession.course]
              }
              onClose={handleCloseModal}
              onSubmit={handleReservationSubmit}
              askTickets={promoOn}
              course={selectedSession.course}
              isExistingReservation={Boolean(selectedSession.existingDetails)} // Indicate if it's an existing reservation
              existingDetails={selectedSession.existingDetails} // Pass existing reservation details // Pass delete function
              isLoggedIn={isLoggedIn} // Pass login status
            />
          )}

          {/* Modal for adding to training */}
          {isAddToTrainingModalOpen && addToTrainingSession && (
            <AddToTrainingModal
              date={addToTrainingSession.date}
              session={addToTrainingSession.session}
              onClose={() => setIsAddToTrainingModalOpen(false)}
              onSubmit={handleAddToTrainingSubmit}
              askTickets={promoOn}
              course={addToTrainingSession.course}
            />
          )}

          {/* Modal for editing reservation */}
          {isEditModalOpen && editTraining && (
            <EditReservationModal
              training={editTraining}
              individualLineCapacity={
                individualLineCapacities[editTraining.courseId] || 0
              }
              onClose={() => setIsEditModalOpen(false)}
              isLoggedIn={isLoggedIn}
              isAdmin={isAdmin}
              setVerifyLoadingState={setVerifyLoadingState}
            />
          )}

          {isDetailsModalOpen && detailsTraining && (
            <ReservationDetailsModal
              training={detailsTraining}
              onClose={() => setIsDetailsModalOpen(false)}
            />
          )}

          {moveTraining && (
            <MoveTrainingModal
              training={moveTraining}
              days={visibleDaysForSelectedCourse}
              timeSessions={sessionsForSelectedCourse}
              trackCount={courseCapacities[selectedCourse ?? ""] || 0}
              onClose={() => setMoveTraining(null)}
              onSubmit={handleMoveTraining}
            />
          )}

          {isCloseModalOpen && closeTrackDetails && (
            <CloseTrackModal
              isOpen={isCloseModalOpen}
              timeSessions={sessionsForSelectedCourse}
              onClose={() => setIsCloseModalOpen(false)}
              onSubmit={(reason, session) => {
                handleCloseTrack(
                  closeTrackDetails.course,
                  closeTrackDetails.lineNumber,
                  closeTrackDetails.date,
                  reason,
                  session
                );
                setIsCloseModalOpen(false);
              }}
            />
          )}

          {/* Info Modal */}
          {isShowInfoModalOpen && (
            <ShowInfoModal
              isOpen={isShowInfoModalOpen}
              contactEmail={contact.email}
              cutoffs={cutoffs}
              onClose={() => setisShowInfoModalOpen(false)}
            />
          )}
        </>
      )}
    </div>
    </div>
  );
};

export default ResortPage;
