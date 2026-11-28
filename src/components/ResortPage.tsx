import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection,
  getDocs,
  getDoc,
  doc,
  deleteDoc,
  where,
  query,
  setDoc,
  updateDoc,
  Timestamp,
} from "firebase/firestore";
import { format, addDays, set } from "date-fns";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "../services/FirebaseService";
import { Link } from "react-router-dom";

import ReservationModal from "./ReservationModal";
import EditReservationModal from "./EditReservationModal";
import ReservationDetailsModal from "./ReservationDetailsModal";
import AddToTrainingModal from "./AddToTrainigModal";
import CloseTrackModal from "./CloseTrackModal";
import ShowInfoModal from "./ShowInfoModal";
import { fetchPromoCodes, deletePromoCodes } from "./getPromoCodes";

import LoadingAnimation, { LoaderState } from "./LoadingAnimation";
import CalendarWeek from "./calendar/CalendarWeek";
import MoveTrainingModal from "./MoveTrainingModal";
import { slotKey, useTrainingWeek } from "../hooks/useTrainingWeek";
import { currentSeasons, forwardLimit, todayIso } from "../services/seasons";
import { cutoffsFrom, DEFAULT_CUTOFFS, type ResortCutoffs } from "../services/policy";
import { readWithRetry } from "../services/resilience";
import { useAdminIdentity } from "../hooks/useAdminIdentity";
import { mayAdminister } from "../services/roles";
import { ReadOnlyError, assertWritable } from "../services/maintenance";
import {
  cancelTraining,
  confirmTraining,
  unconfirmTraining,
  createTraining,
  closureId,
  getTraining,
  joinTraining,
  leaveTraining,
  // Aliased: the page already has state called moveTraining.
  moveTraining as moveTrainingTo,
  slotId,
  TrainingError,
  type Training,
} from "../services/trainings";
import type {
  CalendarActions,
  Day,
  ReservationDetails,
  Season,
  User,
  Week,
} from "../types/calendar";

import "../Modal.css";
import "../ResortPage.css";
import "../Calendar.css";
import "./calendar/ResortCalendar.css";
import resortHero from "../assets/images/resort-hero.jpg";

/**
 * The resort's contact for the banner, as the app already hardcodes it in
 * ShowInfoModal. Temporary: it becomes a setting in the admin screen, and then
 * comes from the resort document like the name does.
 */
const RESORT_CONTACT: Record<string, { email: string; phone?: string }> = {
  bachledka: { email: "skola@bachledka.sk" },
};

interface ResortPageProps {
  resortId: string;
  isLoggedIn: boolean;
}






const ResortPage: React.FC<ResortPageProps> = ({ resortId, isLoggedIn }) => {
  const [courses, setCourses] = useState<{ id: string; name: string }[]>([]);
  const [seasons, setSeasons] = useState<Record<string, Season[]>>({});
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [currentDates, setCurrentDates] = useState<Record<string, Date>>({});
  const [courseCapacities, setCourseCapacities] = useState<
    Record<string, number>
  >({});
  const [individualLineCapacities, setIndividualLineCapacities] = useState<
    Record<string, number>
  >({});
  const [weekOffset, setWeekOffset] = useState<Record<string, number>>({});
  const lang = "sk";
  const [reservationStatus, setReservationStatus] = useState<
    "vytvorená" | "prijata" | "zrusena"
  >("vytvorená"); // NEW: Reservation status state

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

  const weekStart = selectedCourse
    ? currentDates[selectedCourse] || new Date()
    : new Date();

  // One rule, read by both the arrow and the handler below. Keeping it in two
  // places is how the arrow stayed lit for ten months of empty weeks after the
  // season had ended.
  const forwardLimitIso = useMemo(
    () =>
      forwardLimit(
        selectedCourse ? seasons[selectedCourse] ?? [] : [],
        isAdmin,
        todayIso()
      ),
    [seasons, selectedCourse, isAdmin]
  );

  const { bySlot, closureBySlot } = useTrainingWeek(
    resortId,
    selectedCourse,
    weekStart
  );

  const [resortEmail, setResortEmail] = useState<string | null>(null);
  /** Shown in the banner; the id until the resort document arrives. */
  const [resortName, setResortName] = useState<string>(resortId);
  /** The calendar's picked day and block; see CalendarWeek. */
  const [calSelection, setCalSelection] = useState<{ date: string | null; key: string | null }>({ date: null, key: null });
  /** How late this resort lets clubs book and change. Defaults until read. */
  const [cutoffs, setCutoffs] = useState<ResortCutoffs>(DEFAULT_CUTOFFS);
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

        if (fetchedCourses.length > 1) {
          const secondCourse = fetchedCourses.splice(1, 1)[0];
          fetchedCourses.unshift(secondCourse);
        }

        setCourses(fetchedCourses);
        setSeasons(fetchedSeasons);
        setCourseCapacities(courseCapacities);
        setIndividualLineCapacities(individualLineCapacities);

        if (fetchedCourses.length > 0) {
          setSelectedCourse(fetchedCourses[0].id);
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
          if (resortData.name) setResortName(resortData.name);
          setCutoffs(cutoffsFrom(resortData));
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

  function formatDate(date: string) {
    return format(new Date(date), "dd.MM");
  }

  const handleNextWeek = (course: string) => {
    const nextOffset = (weekOffset[course] || 0) + 1;
    const nextDate = addDays(new Date(), nextOffset * 7);

    // The same comparison the arrow is disabled by, so a click that slipped
    // through anyway cannot land somewhere the arrow would have refused.
    if (format(nextDate, "yyyy-MM-dd") <= forwardLimitIso) {
      setWeekOffset((prev) => ({ ...prev, [course]: nextOffset }));
      setCurrentDates((prev) => ({
        ...prev,
        [course]: nextDate,
      }));
    }
  };

  const handlePreviousWeek = (course: string) => {
    const previousOffset = (weekOffset[course] || 0) - 1;
    const previousDate = addDays(new Date(), previousOffset * 7);

    if (previousDate >= new Date()) {
      setWeekOffset((prev) => ({ ...prev, [course]: previousOffset }));
      setCurrentDates((prev) => ({
        ...prev,
        [course]: previousDate,
      }));
    }
  };
  const getDaysInRange = (startDate: Date, daysCount: number) => {
    const days = [];
    for (let i = 0; i < daysCount; i++) {
      days.push(addDays(startDate, i));
    }
    return days;
  };


  const sendEmail = async (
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
    autoConfirmed?: boolean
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
      alert("Pre rezervovanie trate je potrebné prihlásenie.");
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

      const ZSL_code = localStorage.getItem("userZSL_code") || "";
      let promoCodesString = "";

      if (formData.tickets > 0) {
        const promoCodes = await fetchPromoCodes(resortId, ZSL_code);
        promoCodesString = promoCodes.map((promo) => promo.code).join(",");
        await deletePromoCodes(resortId, promoCodes);
      }
      // const promoCodes = await fetchPromoCodes(resortId, ZSL_code);
      // const promoCodesString = promoCodes.map((promo) => promo.code).join(",");

      // await deletePromoCodes(resortId, promoCodes);

      const userEmail = localStorage.getItem("userEmail");
      const userFirstName = localStorage.getItem("userFirstName");
      const userSecondName = localStorage.getItem("userSecondName");

      const uid = localStorage.getItem("userId");
      if (!uid) {
        alert("Musíte sa najprv prihlásiť.");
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

      const useremailSubject = `Úspešná rezervácie tréningu na ${selectedSession.date}`;
      const useremailIdentifier = "USER_SUCCESS_RES";

      // send email to user
      if (userEmail && userFirstName && userSecondName) {
        sendEmail(
          trainingId,
          useremailSubject,
          userEmail,
          courseName,
          selectedSession.course,
          selectedSession.date,
          selectedSession.session.startTime,
          selectedSession.session.endTime,
          selectedSession.lineNumber,
          formData.racers,
          formData.discipline,
          formData.category,
          formData.tickets,
          promoCodesString,
          userFirstName,
          userSecondName,
          undefined,
          undefined,
          useremailIdentifier,
          autoConfirmed
        );
      } else {
        console.error("User email is null. Cannot send email.");
      }

      const adminEmailSubject = `Nová rezervácia tréningu na ${selectedSession.date}`;
      const adminEmailRecipient = resortEmail || "";
      const adminemailIdentifier = "ADMIN_SUCCESS_RES";
      const userTelNumber = localStorage.getItem("userTel_number") || "";

      if (userEmail && userFirstName && userSecondName) {
        sendEmail(
          trainingId,
          adminEmailSubject,
          adminEmailRecipient,
          courseName,
          selectedSession.course,
          selectedSession.date,
          selectedSession.session.startTime,
          selectedSession.session.endTime,
          selectedSession.lineNumber,
          formData.racers,
          formData.discipline,
          formData.category,
          formData.tickets,
          undefined,
          userFirstName,
          userSecondName,
          userTelNumber,
          userEmail,
          adminemailIdentifier
        );
      } else {
        console.error("Admin email is null. Cannot send email.");
      }

      console.log("Rezervácia úspešne uložená!");

      setSelectedSession(null);

      alert("Ďakujeme za rezerváciu, tešíme sa na vás.");
    } catch (error) {
      console.error("Error saving reservation: ", error);
      alert(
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
      if (cancellingForEveryone) {
        await cancelTraining(training.id);
      } else {
        await leaveTraining(training.id, uid);
      }

      // The clubs that lose the training are the ones who need telling, so the
      // recipients come off the training itself. Reading them from
      // localStorage addressed the mail to whoever was clicking — which, since
      // only an admin ever gets here, meant the admin told themselves and the
      // affected clubs heard nothing.
      if (cancellingForEveryone) {
        await Promise.all(
          Object.values(training.participants ?? {}).map((p) =>
            p.email
              ? sendEmail(
                  undefined,
                  `Zrušený tréning ${training.date} ${training.session.startTime}`,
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
                  "USER_DELETE_RES"
                )
              : Promise.resolve()
          )
        );
      }
    } catch (error) {
      console.error("Error leaving training: ", error);
      alert(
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
      await confirmTraining(training.id);

      // The clubs on it are the ones who need telling.
      await Promise.all(
        Object.values(training.participants ?? {}).map((p) =>
          p.email
            ? sendEmail(
                training.id,
                `Vaša rezervácia na ${training.date} bola potvrdená`,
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
                "USER_ACCEPTED_RES"
              )
            : Promise.resolve()
        )
      );
    } catch (error) {
      console.error("Error confirming training: ", error);
      alert(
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
      alert(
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
      alert(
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
  }) => {
    if (!addToTrainingSession) return;

    const { date, session, course, lineNumber } = addToTrainingSession;
    const uid = localStorage.getItem("userId");
    const userEmail = localStorage.getItem("userEmail");
    const userFirstName = localStorage.getItem("userFirstName");
    const userSecondName = localStorage.getItem("userSecondName");
    const ZSL_code = localStorage.getItem("userZSL_code") || "";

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
        },
        individualLineCapacities[course]
      );

      const promoCodes = await fetchPromoCodes(resortId, ZSL_code);
      const promoCodesString = promoCodes.map((promo) => promo.code).join(",");
      await deletePromoCodes(resortId, promoCodes);

      sendEmail(
        trainingId,
        `Uspesna rezervacia treningu na ${date}`,
        userEmail,
        undefined,
        course,
        date,
        session.startTime,
        session.endTime,
        lineNumber,
        formData.racers,
        undefined,
        undefined,
        undefined,
        promoCodesString,
        userFirstName,
        userSecondName,
        undefined,
        undefined,
        "USER_ADDED_TO_TRAINING"
      );

      setIsAddToTrainingModalOpen(false);
      setAddToTrainingSession(null);
      alert("Boli ste pridani na trening.");
    } catch (error) {
      console.error("Error adding to training: ", error);
      alert(
        error instanceof TrainingError
          ? error.message
          : "Pri pridavani na trening doslo k chybe."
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
      alert(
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
      alert(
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
    const dates = new Set(
      Array.from({ length: 7 }, (_, i) =>
        format(addDays(weekStart, i), "yyyy-MM-dd")
      )
    );
    return (seasons[selectedCourse] ?? [])
      .flatMap((s) => s.weeks.flatMap((w) => w.days))
      .filter((d) => dates.has(d.date));
  }, [seasons, selectedCourse, weekStart]);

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
  const contact = RESORT_CONTACT[resortId.toLowerCase()];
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
        {contact && (
          <div className="rc-hero-contact">
            <a href={`mailto:${contact.email}`}>
              <i className="fas fa-envelope" aria-hidden="true"></i>
              {contact.email}
            </a>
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
              weekStart={currentDates[selectedCourse] || new Date()}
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
