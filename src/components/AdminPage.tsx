import { useEffect, useState } from "react";
import "../AdminPage.css";
import {
  collection,
  getDocs,
  doc,
  deleteDoc,
  getDoc,
  updateDoc,
  query,
  where,
} from "firebase/firestore";
import AddSeasonData from "./AddSeasonData";
import AddResortData from "./AddResortData";
import AddCourseData from "./AddCourseData";
import AddPromocodes from "./AddPromocodes";
import ImageUpload from "./ImageUpload";

import LoadingAnimation, { LoaderState } from "./LoadingAnimation";
import { authReady, db } from "../services/FirebaseService";
import {
  explainFirebaseError,
  readWithRetry,
} from "../services/resilience";
import MonthlyReport from "./admin/MonthlyReport";
import ResortList from "./admin/ResortList";
import { useAdminIdentity } from "../hooks/useAdminIdentity";
import {
  administeredResorts,
  fixedResort,
  mayAssignRoles,
  mayCreateResorts,
  needsResortAssignment,
  type AdminIdentity,
} from "../services/roles";
import LoginModal from "./LoginModal";
import Modal from "./Modal";
import "../Modal.css";
import { autoConfirmFrom, setAutoConfirm, setCutoffs } from "../services/resorts";
import {
  cutoffsFrom,
  DEFAULT_CUTOFFS,
  type CutoffMode,
  type ResortCutoffs,
} from "../services/policy";

interface Resort {
  id: string;
  name: string; // Resort name from Firestore
}

interface Course {
  id: string;
  name: string; // Course name from Firestore
}

interface Season {
  id: string; // Add an id for the document reference
  season: string; // This should match the structure in Firestore
  weeks: Array<any>; // This can be typed more specifically based on your data structure
}

interface PromoCode {
  id: string;
  code: string;
  Promo_name: string;
}

interface User {
  id: string;
  email: string;
  firstName: string;
  secondName: string;
  tel_number: string;
  sportClub: string;
  ZSL_code: string;
  isAdmin: boolean;
  /** Administers every resort, and may create them. */
  isSuperAdmin?: boolean;
  /** The one resort a resort administrator administers. */
  resortId?: string | null;
  ownRacers: number; // Required field
}

interface Reservation {
  id: string;
  date: string;
  discipline: string;
  reservationDetails: {
    resort: string;
    course: string;
    courseName?: string;
  };
  availableRacers: number;
  user: {
    email: string;
    firstName: string;
    secondName: string;
    ownRacers: number;
    sportClub: string;
  };
  addedUsers?: User[];
}

/**
 * The admin screen itself.
 *
 * Only rendered for an administrator — see the guard at the bottom of this
 * file, which is also why `who` arrives as a prop rather than being read here:
 * by the time this mounts, the question has been answered.
 *
 * `who` decides which resorts this screen is about. A resort administrator
 * administers one, so every dropdown asking them to pick a resort is a
 * question with a single answer — and one they can answer wrong, on somebody
 * else's resort. Those disappear for them, and `resorts` is filtered to what
 * they may touch so nothing further down can reach past it. See
 * src/services/roles.ts; the enforcement is in firestore.rules, this is what
 * is worth showing.
 */
function AdminScreen({ who }: { who: AdminIdentity }) {
  const [firstName, setFirstName] = useState<string | null>(null);
  const [secondName, setSecondName] = useState<string | null>(null);
  const [resorts, setResorts] = useState<Resort[]>([]);
  const [selectedResort, setSelectedResort] = useState<string | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<string | null>(null); // State to hold the selected season
  const [currentWeekIndex, setCurrentWeekIndex] = useState(0); // State for current week index
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([]);
  const [autoConfirm, setAutoConfirmState] = useState(true);
  const [savingAutoConfirm, setSavingAutoConfirm] = useState(false);
  /** How late this resort lets clubs book and change their bookings. */
  const [cutoffs, setCutoffsState] = useState<ResortCutoffs>(DEFAULT_CUTOFFS);
  const [savingCutoffs, setSavingCutoffs] = useState(false);
  const [users, setUsers] = useState<User[]>([]); // State to hold users
  /** The user whose role is being written, so one row at a time goes quiet. */
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const lang = "sk";
  const [verifyLoadingState, setVerifyLoadingState] = useState(
    LoaderState.Loading
  );
  const [activeTab, setActiveTab] = useState<string>("resortData");

  // Retrieve the user's details from session storage when the component mounts
  useEffect(() => {
    const storedFirstName = localStorage.getItem("userFirstName");
    const storedSecondName = localStorage.getItem("userSecondName");
    setFirstName(storedFirstName);
    setSecondName(storedSecondName);
  }, []);

  /** Set when the resort list could not be loaded, so the screen can say so. */
  const [resortsError, setResortsError] = useState<string | null>(null);

  /** Of everything loaded, what this administrator is allowed to work on. */
  const visibleResorts = administeredResorts(who, resorts);

  /**
   * The resort there is no point asking about: a resort administrator's own.
   * `null` for a superadministrator, who really does have a choice.
   */
  const onlyResort = fixedResort(who, resorts);

  const visibleKey = visibleResorts.map((r) => r.id).join("|");

  /**
   * Keeps the selection inside what the role allows.
   *
   * Two jobs. For a resort administrator it pins the selection to their own
   * resort, which is what lets the settings block, the promo codes, the logo
   * upload and the statistics tab work with no dropdown at all. For everybody
   * it drops a selection that is no longer theirs — the role arrives one
   * round trip after the resort list, so for a moment the old behaviour
   * (first resort in the system) is what got selected.
   */
  useEffect(() => {
    if (onlyResort) {
      setSelectedResort((current) =>
        current === onlyResort.id ? current : onlyResort.id
      );
      return;
    }
    setSelectedResort((current) =>
      current && visibleResorts.some((r) => r.id === current)
        ? current
        : visibleResorts[0]?.id ?? null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyResort?.id, visibleKey]);

  /**
   * Loads the resorts every dropdown on this screen is built from.
   *
   * With a deadline and a couple of retries, because without them a stalled
   * connection left every dropdown here empty for ever: no error, no second
   * attempt, nothing to click. An admin saw a screen that looked loaded and
   * was not, and the only way out was to reload the page.
   */
  const fetchResorts = async () => {
    setResortsError(null);
    try {
      const querySnapshot = await readWithRetry(() =>
        getDocs(collection(db, "resorts"))
      );
      const resortsData: Resort[] = [];
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        resortsData.push({
          id: doc.id,
          name: data.name, // Assuming you have a "name"
        });
      });

      setResorts(resortsData);

      // Default to the first resort so the statistics tab has something to
      // report on without the admin picking from a dropdown first.
      setSelectedResort((current) => current ?? resortsData[0]?.id ?? null);
    } catch (error) {
      console.error("Chyba napájania kolekcie resorts: ", error);
      setResortsError(explainFirebaseError(error));
    }
  };

  useEffect(() => {
    fetchResorts();
  }, [db]);

  const handleUpdate = async () => {
    try {
      const resortsSnapshot = await getDocs(collection(db, "resorts"));
      const resortsData: Resort[] = [];

      resortsSnapshot.forEach((doc) => {
        const data = doc.data();
        resortsData.push({
          id: doc.id,
          name: data.name, // Assuming you have a "name" field in the resort document
        });
      });

      // Optionally, update the state with fetched resorts
      setResorts(resortsData); // If you want to update the resorts state
    } catch (error) {
      console.error("Error fetching resorts: ", error);
    }
  };

  useEffect(() => {
    if (selectedResort) {
      const fetchCourses = async () => {
        try {
          const coursesSnapshot = await getDocs(
            collection(db, "resorts", selectedResort, "courses")
          );
          const coursesData: Course[] = [];
          coursesSnapshot.forEach((doc) => {
            const data = doc.data();
            coursesData.push({
              id: doc.id,
              name: data.name,
            });
          });
          setCourses(coursesData);
        } catch (error) {
          console.error("Chyba napájania kolekcie courses: ", error);
        }
      };
      fetchCourses();
    }
  }, [selectedResort, db]);

  // Fetch seasons when a course is selected
  useEffect(() => {
    if (selectedResort && selectedCourse) {
      const fetchSeasons = async () => {
        try {
          const seasonsSnapshot = await getDocs(
            collection(
              db,
              "resorts",
              selectedResort,
              "courses",
              selectedCourse,
              "seasons"
            )
          );
          const seasonsData: Season[] = [];
          seasonsSnapshot.forEach((doc) => {
            const data = doc.data();
            seasonsData.push({
              id: doc.id, // Document ID
              season: data.season,
              weeks: data.weeks,
            });
          });
          setSeasons(seasonsData);
        } catch (error) {
          console.error("Chyba napájania kolekcie seasons: ", error);
        }
      };
      fetchSeasons();
    }
  }, [selectedResort, selectedCourse, db]);

  // One read of the resort document for everything stored on it, rather than
  // one per setting.
  useEffect(() => {
    if (selectedResort) {
      const fetchResortSettings = async () => {
        try {
          const resortDoc = await getDoc(doc(db, "resorts", selectedResort));
          if (resortDoc.exists()) {
            const data = resortDoc.data();
            // A resort with no promo codes has no field at all, and mapping
            // over undefined threw before the rest of the settings could load.
            const promoCodesData = (data.promocodes ?? []).map(
              (promo: any, index: number) => ({
                id: index.toString(),
                code: promo.Code,
                Promo_name: promo.Promo_name,
              })
            );
            setPromoCodes(promoCodesData);
            setAutoConfirmState(autoConfirmFrom(data));
            setCutoffsState(cutoffsFrom(data));
          } else {
            console.log("No such document!");
          }
        } catch (error) {
          console.error("Chyba napájania nastavení strediska: ", error);
        }
      };
      fetchResortSettings();
    }
  }, [selectedResort, db]);

  /**
   * Turns automatic confirmation on or off for this resort.
   *
   * On — the default — a booking counts as confirmed the moment it is made, so
   * nobody has to click anything. Off puts the club back in charge of saying it
   * is coming.
   */
  const handleAutoConfirmToggle = async (enabled: boolean) => {
    if (!selectedResort) return;
    const previous = autoConfirm;
    setAutoConfirmState(enabled);
    setSavingAutoConfirm(true);
    try {
      await setAutoConfirm(selectedResort, enabled);
    } catch (error) {
      console.error("Nastavenie sa nepodarilo uložiť: ", error);
      setAutoConfirmState(previous);
      alert(explainFirebaseError(error));
    } finally {
      setSavingAutoConfirm(false);
    }
  };

  /**
   * Saves a deadline the moment it changes, like the toggle above it.
   *
   * Optimistic, with the previous value put back if the write fails: an
   * admin who sees the field change and then finds it did not stick has been
   * told something untrue about their own resort.
   */
  const saveCutoffs = async (next: ResortCutoffs) => {
    if (!selectedResort) return;
    const previous = cutoffs;
    setCutoffsState(next);
    setSavingCutoffs(true);
    try {
      await setCutoffs(selectedResort, next);
    } catch (error) {
      console.error("Nastavenie sa nepodarilo uložiť: ", error);
      setCutoffsState(previous);
      alert(explainFirebaseError(error));
    } finally {
      setSavingCutoffs(false);
    }
  };

  /** Which role a row in the user list currently holds, as the select sees it. */
  const roleValue = (u: User) =>
    u.isSuperAdmin ? "super" : u.isAdmin ? `admin:${u.resortId ?? ""}` : "club";

  /**
   * Gives somebody a role, or takes it away.
   *
   * The superadministrator's own job: an administrator cannot promote
   * themselves or anybody else (firestore.rules refuses a write that changes
   * `isAdmin`, `isSuperAdmin` or `resortId` unless it comes from a
   * superadministrator), so without this control a new resort would have a
   * calendar and nobody able to run it.
   *
   * All three fields are written every time, including the ones being
   * cleared. Leaving a stale `resortId` on a demoted account would otherwise
   * sit in the database waiting to mean something again.
   */
  const changeUserRole = async (userId: string, value: string) => {
    const next = value.startsWith("admin:")
      ? {
          isAdmin: true,
          isSuperAdmin: false,
          resortId: value.slice("admin:".length) || null,
        }
      : value === "super"
      ? { isAdmin: true, isSuperAdmin: true, resortId: null }
      : { isAdmin: false, isSuperAdmin: false, resortId: null };

    setSavingRole(userId);
    try {
      await updateDoc(doc(db, "users", userId), next);
      setUsers((current) =>
        current.map((u) => (u.id === userId ? { ...u, ...next } : u))
      );
    } catch (error) {
      console.error("Rolu sa nepodarilo uložiť: ", error);
      alert(explainFirebaseError(error));
    } finally {
      setSavingRole(null);
    }
  };

  const fetchUsers = async () => {
    try {
      const querySnapshot = await getDocs(collection(db, "users"));
      const usersData: User[] = [];
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        usersData.push({
          id: doc.id,
          email: data.email,
          firstName: data.firstName,
          secondName: data.secondName,
          tel_number: data.tel_number,
          sportClub: data.sportClub,
          ZSL_code: data.ZSL_code,
          isAdmin: data.isAdmin,
          isSuperAdmin: data.isSuperAdmin === true,
          resortId: typeof data.resortId === "string" ? data.resortId : null,
          ownRacers: data.ownRacers,
        });
      });
      setUsers(usersData);
    } catch (error) {
      console.error("Error fetching users: ", error);
    }
  };

  useEffect(() => {
    // Listing users is admin-only, so the auth token has to be attached before
    // the query goes out — otherwise it is denied and the list renders empty.
    authReady.then(fetchUsers);
  }, [db]);

  /**
   * Loads the bookings the admin calendar shows.
   *
   * This used to read the entire `reservations` collection and then one
   * subcollection per booking — 705 documents and 705 sequential round trips.
   * It ran on mount, saturated the connection and starved every other read on
   * the page, which is why the resort list beside it came back empty.
   *
   * Now it reads a bounded window of `trainings`, where participants travel
   * inside the booking.
   *
   * The window has to follow what the admin is looking at. It used to be a
   * fixed month back and six forward, while the calendar below lets them walk
   * every week of a season — so a season starting earlier than that window
   * rendered its first weeks completely empty, which reads as "nobody booked"
   * rather than "not loaded". On a season running July to January that was
   * thirteen weeks of twenty-seven showing nothing.
   */
  const fetchReservations = async (range?: { from: string; to: string }) => {
    try {
      setVerifyLoadingState(LoaderState.Loading);

      const from = new Date();
      from.setMonth(from.getMonth() - 1);
      const to = new Date();
      to.setMonth(to.getMonth() + 6);
      const iso = (d: Date) => d.toISOString().slice(0, 10);

      const fromDate = range?.from ?? iso(from);
      const toDate = range?.to ?? iso(to);

      const snap = await getDocs(
        query(
          collection(db, "trainings"),
          where("date", ">=", fromDate),
          where("date", "<=", toDate)
        )
      );

      const reservationsData: Reservation[] = snap.docs.map((d) => {
        const t = d.data() as any;
        const participants = Object.values(t.participants ?? {}) as any[];
        const owner =
          participants.find((p) => p.role === "owner") ?? participants[0] ?? {};

        return {
          id: d.id,
          date: t.date,
          discipline: t.discipline,
          reservationDetails: {
            resort: t.resortId,
            course: t.courseId,
            courseName: t.courseName,
          },
          availableRacers: t.racersTotal,
          user: {
            email: owner.email,
            firstName: owner.firstName,
            secondName: owner.secondName,
            ownRacers: owner.racers,
            sportClub: owner.sportClub,
          },
          addedUsers: participants
            .filter((p) => p.role !== "owner")
            .map((p) => ({
              email: p.email,
              firstName: p.firstName,
              secondName: p.secondName,
              ownRacers: p.racers,
              sportClub: p.sportClub,
            })) as User[],
        };
      });

      setReservations(reservationsData);
    } catch (error) {
      console.error("Error fetching reservations: ", error);
    } finally {
      setVerifyLoadingState(LoaderState.Finished);
    }
  };


  /**
   * Nothing is fetched until a season is chosen.
   *
   * This used to run on mount. The bookings it loads are rendered only inside
   * the season block below, so on a page where no season had been picked the
   * work was wasted — and it was not free: with a full season in the database
   * the query returns hundreds of documents, and every other read on the page
   * goes down the same connection. The resort dropdowns beside it came back
   * empty and stayed empty, which is the symptom that made the admin screen
   * look broken under load.
   *
   * The range follows the season the admin picked, over exactly the days its
   * calendar can show. Derived from the weeks rather than from `startDate`/`endDate`,
   * because the weeks are what the grid below renders — the two would have to
   * agree, and this way they cannot disagree.
   */
  useEffect(() => {
    if (!selectedSeason) return;
    const season = seasons.find((s) => s.id === selectedSeason);
    const dates = (season?.weeks ?? [])
      .flatMap((w) => w.days ?? [])
      .map((d) => d.date)
      .filter(Boolean)
      .sort();
    if (dates.length === 0) return;
    fetchReservations({ from: dates[0], to: dates[dates.length - 1] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSeason, seasons]);

  const handleDeletePromoCode = async (promoCodeId: string) => {
    if (!selectedResort) return;
    try {
      const resortDocRef = doc(db, "resorts", selectedResort);
      const resortDoc = await getDoc(resortDocRef);
      if (resortDoc.exists()) {
        const data = resortDoc.data();
        const updatedPromoCodes = data.promocodes.filter(
          (promo: any, index: number) => index.toString() !== promoCodeId
        );
        await updateDoc(resortDocRef, { promocodes: updatedPromoCodes });
        setPromoCodes((prevPromoCodes) =>
          prevPromoCodes.filter((promoCode) => promoCode.id !== promoCodeId)
        );
      }
    } catch (error) {
      console.error("Error deleting promo code: ", error);
    }
  };

  const handleNextWeek = () => {
    setCurrentWeekIndex((prevIndex) => prevIndex + 1);
  };

  const handlePreviousWeek = () => {
    setCurrentWeekIndex((prevIndex) => Math.max(prevIndex - 1, 0));
  };

  /*
   * Deleting a resort lives in ResortList now, under the form that creates
   * one. What stood here deleted the document and nothing else: the slopes
   * and season calendars underneath survived as orphans no query would ever
   * list, every booking kept pointing at a resort that no longer existed, and
   * a failure was swallowed into the console. There was also no question
   * asked, next to a button labelled "Zrušiť" in the middle of the statistics
   * tab.
   */

  // Delete course from Firestore
  const handleDeleteCourse = async (courseId: string) => {
    if (!selectedResort) return;
    try {
      await deleteDoc(doc(db, "resorts", selectedResort, "courses", courseId));
      setCourses((prevCourses) =>
        prevCourses.filter((course) => course.id !== courseId)
      );
      setSelectedCourse(null);
      setSelectedSeason(null);
    } catch (error) {
      console.error("Error deleting course: ", error);
    }
  };

  // Delete season from Firestore
  const handleDeleteSeason = async (seasonId: string) => {
    if (!selectedResort || !selectedCourse) return;
    try {
      await deleteDoc(
        doc(
          db,
          "resorts",
          selectedResort,
          "courses",
          selectedCourse,
          "seasons",
          seasonId
        )
      );
      setSeasons((prevSeasons) =>
        prevSeasons.filter((season) => season.id !== seasonId)
      );
      setSelectedSeason(null);
    } catch (error) {
      console.error("Error deleting season: ", error);
    }
  };

  return (
    <>
      <div className="AppBody">
        <div className="AppBody-header">
          <p>
            {who.isSuperAdmin
              ? "VITAJ, SPRÁVCA SYSTÉMU"
              : onlyResort
              ? `VITAJ, ADMINISTRÁTOR — ${onlyResort.name.toUpperCase()}`
              : "VITAJ, ADMINISTRÁTOR"}
          </p>{" "}
          <p className="info-text">
            Personalizuj si kalendár svojho strediska, nahraj logo svojho
            strediska či vytvor promokódy. Taktiež môžeš pozrieť kalendár so
            štatistikou všetkých svojích rezervácii.{" "}
          </p>
        </div>

        {/*
          An empty dropdown is indistinguishable from a resort that has none.
          If the list could not be loaded, say so and offer the retry, rather
          than leaving the screen looking finished.
        */}
        {/*
          An administrator nobody has given a resort to. They keep the reach
          every admin had before roles existed — every resort — because the
          alternative, on the day this shipped, was locking the resort out of
          its own calendar. Said out loud rather than left as a quiet
          permission: it is the superadministrator who closes it.
        */}
        {needsResortAssignment(who) && (
          <div className="load-error" role="status" data-testid="no-resort-role">
            <span>
              Vidíte všetky strediská, pretože váš účet nemá pridelené žiadne.
              Správca systému vám ho vie prideliť v záloźke „Štatistiky
              strediska“.
            </span>
          </div>
        )}

        {resortsError && (
          <div className="load-error" role="alert" data-testid="resorts-error">
            <span>{resortsError}</span>
            <button type="button" onClick={() => fetchResorts()}>
              Skúsiť znova
            </button>
          </div>
        )}

        <div className="admin-tabs-menu">
          <button
            className={`creation-tabs-button ${
              activeTab === "resortData" ? "active" : ""
            }`}
            onClick={() => setActiveTab("resortData")}
          >
            Tvorba strediska
          </button>
          <button
            className={`stats-tabs-button ${
              activeTab === "usersCalendar" ? "active" : ""
            }`}
            onClick={() => setActiveTab("usersCalendar")}
          >
            Štatistiky strediska
          </button>
        </div>
        {activeTab === "resortData" && (
          <>
            <div className="creationTab">
              <div className="resortSetupContainer">
                {/*
                  Bringing a new resort into the system is the
                  superadministrator's alone. A resort administrator would see
                  a form whose every write firestore.rules refuses.
                */}
                {mayCreateResorts(who) && (
                  <div className="addResortData">
                    <AddResortData onUpdate={handleUpdate} />
                    {/* What already exists, and the only place a resort can
                        be removed. A resort nobody has booked on yet is a
                        typo to undo; one with bookings is not. */}
                    <ResortList onChanged={handleUpdate} />
                  </div>
                )}
                <div className="AddCourseData">
                  <AddCourseData onUpdate={handleUpdate} lockedResort={onlyResort} />
                </div>
                <div className="AddSeasonData">
                  <AddSeasonData lockedResort={onlyResort} />
                </div>
              </div>

              <div className="add-content-container">
                <h2 className="form-heading">
                  Nastavenia strediska
                </h2>
                {onlyResort ? (
                  <p className="form-hint" data-testid="settings-resort-fixed">
                    Stredisko: <b>{onlyResort.name}</b>
                  </p>
                ) : (
                  <div className="form-group">
                    <label className="form-label-content">
                      Vyberte si stredisko:
                      <select
                        id="settings-resort"
                        value={selectedResort || ""}
                        onChange={(e) => {
                          setSelectedResort(e.target.value);
                          setPromoCodes([]); // Reset promo codes when resort changes
                        }}
                      >
                        <option value="">Vyberte stredisko</option>
                        {visibleResorts.map((resort) => (
                          <option key={resort.id} value={resort.id}>
                            {resort.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label-content" htmlFor="auto-confirm">
                    <input
                      id="auto-confirm"
                      type="checkbox"
                      checked={autoConfirm}
                      disabled={!selectedResort || savingAutoConfirm}
                      onChange={(e) => handleAutoConfirmToggle(e.target.checked)}
                    />{" "}
                    Automaticky potvrdzovať rezervácie
                  </label>
                  {/*
                    Both directions, not just the current state. Confirming is
                    the thing you get by switching this OFF, so an admin reading
                    only "what it does now" cannot tell how to reach it.
                  */}
                  <p className="form-hint">
                    {autoConfirm
                      ? "Zapnuté: rezervácia je potvrdená hneď po vytvorení a nikto nemusí nič robiť. Vypnutím preberáte potvrdzovanie na seba — každú rezerváciu potvrdíte v kalendári tlačidlom POTVRDIŤ REZERVÁCIU."
                      : "Vypnuté: každú rezerváciu potvrdzujete vy, v kalendári tlačidlom POTVRDIŤ REZERVÁCIU. Klub o potvrdení dostane e-mail. Zapnutím sa rezervácie potvrdzujú automaticky."}
                  </p>
                </div>

                {/*
                  The two deadlines, below the toggle because they answer the
                  same question from the other side: the toggle decides who
                  confirms, these decide how late a club may still act.

                  Both default to what the app did before they existed, so a
                  resort that never opens this screen sees no change.
                */}
                <div className="form-group">
                  <label className="form-label-content" htmlFor="booking-cutoff-mode">
                    Dokedy sa dá rezervovať voľný termín
                  </label>
                  <div className="cutoff-row">
                    <select
                      id="booking-cutoff-mode"
                      className="form-control"
                      value={cutoffs.bookingCutoffMode}
                      disabled={!selectedResort || savingCutoffs}
                      onChange={(e) =>
                        saveCutoffs({
                          ...cutoffs,
                          bookingCutoffMode: e.target.value as CutoffMode,
                        })
                      }
                    >
                      <option value="day">deň vopred (v deň tréningu už nie)</option>
                      <option value="minutes">určitý čas pred začiatkom</option>
                    </select>
                    {cutoffs.bookingCutoffMode === "minutes" && (
                      <label className="cutoff-minutes">
                        <input
                          id="booking-cutoff-minutes"
                          className="form-control"
                          type="number"
                          min={1}
                          value={cutoffs.bookingCutoffMinutes}
                          disabled={!selectedResort || savingCutoffs}
                          onChange={(e) =>
                            setCutoffsState({
                              ...cutoffs,
                              bookingCutoffMinutes: Number(e.target.value),
                            })
                          }
                          onBlur={() => saveCutoffs(cutoffs)}
                        />{" "}
                        minút pred začiatkom
                      </label>
                    )}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label-content" htmlFor="change-cutoff-mode">
                    Dokedy môže klub meniť a rušiť svoju rezerváciu
                  </label>
                  <div className="cutoff-row">
                    <select
                      id="change-cutoff-mode"
                      className="form-control"
                      value={cutoffs.changeCutoffMode}
                      disabled={!selectedResort || savingCutoffs}
                      onChange={(e) =>
                        saveCutoffs({
                          ...cutoffs,
                          changeCutoffMode: e.target.value as CutoffMode,
                        })
                      }
                    >
                      <option value="day">deň vopred (v deň tréningu už nie)</option>
                      <option value="minutes">určitý čas pred začiatkom</option>
                    </select>
                    {cutoffs.changeCutoffMode === "minutes" && (
                      <label className="cutoff-minutes">
                        <input
                          id="change-cutoff-minutes"
                          className="form-control"
                          type="number"
                          min={1}
                          value={cutoffs.changeCutoffMinutes}
                          disabled={!selectedResort || savingCutoffs}
                          onChange={(e) =>
                            setCutoffsState({
                              ...cutoffs,
                              changeCutoffMinutes: Number(e.target.value),
                            })
                          }
                          onBlur={() => saveCutoffs(cutoffs)}
                        />{" "}
                        minút pred začiatkom
                      </label>
                    )}
                  </div>
                  <p className="form-hint">
                    Vás ako stredisko sa tieto lehoty netýkajú — meniť a rušiť
                    môžete aj potom.
                  </p>
                </div>

                <div className="Image-promos-subcont">
                  <AddPromocodes
                    selectedResort={selectedResort}
                    onUpdate={handleUpdate}
                  />

                  <ImageUpload
                    selectedResort={selectedResort}
                    onImageUpload={handleUpdate}
                  />
                </div>
              </div>
            </div>
          </>
        )}
        {activeTab === "usersCalendar" && (
          <>
            <div className="statisticsTab">
              <MonthlyReport resortId={selectedResort ?? undefined} />
              <div className="siteUsers">
                <h4>Všetci používatelia</h4>
                {users.length > 0 ? (
                  <div className="users-list">
                    <ul data-testid="users-list">
                      {users.map((user) => (
                        <li key={user.id}>
                          <span className="user-text">
                            {user.firstName} {user.secondName} ({user.email}) (
                            {user.tel_number}) ({user.sportClub}) (
                            {user.ZSL_code ? user.ZSL_code : "nezadaný ZSL kód"})
                          </span>
                          {/*
                            Roles are the superadministrator's to hand out.
                            Everybody else sees what the account is, because
                            knowing who runs which resort is useful and
                            changing it is not theirs.
                          */}
                          {mayAssignRoles(who) ? (
                            <select
                              className="user-role-select"
                              aria-label={`Rola pre ${user.email}`}
                              value={roleValue(user)}
                              disabled={savingRole === user.id}
                              onChange={(e) =>
                                changeUserRole(user.id, e.target.value)
                              }
                            >
                              <option value="club">klub</option>
                              {resorts.map((resort) => (
                                <option
                                  key={resort.id}
                                  value={`admin:${resort.id}`}
                                >
                                  administrátor — {resort.name}
                                </option>
                              ))}
                              {user.isAdmin && !user.resortId && !user.isSuperAdmin && (
                                <option value="admin:">
                                  administrátor — bez strediska
                                </option>
                              )}
                              <option value="super">správca systému</option>
                            </select>
                          ) : (
                            user.isAdmin && (
                              <span className="user-role">
                                {user.isSuperAdmin
                                  ? "správca systému"
                                  : `administrátor${
                                      user.resortId ? ` — ${user.resortId}` : ""
                                    }`}
                              </span>
                            )
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p>Žiadni užívatelia</p>
                )}
              </div>

              <div className="all-reservations">
                <h4 className="all-reservations-heading">Moje rezervácie</h4>
                <div className="block">
                  <div className="dokument-managment">
                    <h4>Výber kalendára</h4>
                    {onlyResort ? (
                      <p className="form-hint">
                        Stredisko: <b>{onlyResort.name}</b>
                      </p>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center" }}>
                        <label className="form-label">Vyberte si stredisko:</label>
                        <select
                          className="reservations-form-select"
                          value={selectedResort || ""}
                          onChange={(e) => {
                            setSelectedResort(e.target.value);
                            setSelectedCourse(null);
                            setSelectedSeason(null);
                          }}
                        >
                          <option value="">Vyberte stredisko</option>
                          {visibleResorts.map((resort) => (
                            <option key={resort.id} value={resort.id}>
                              {resort.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {selectedResort && (
                      <div>
                        <label className="form-label">Vyberte si zjazdovku:</label>
                        <div style={{ display: "flex", alignItems: "center" }}>
                          <select
                            className="reservations-form-select"
                            value={selectedCourse || ""}
                            onChange={(e) => {
                              setSelectedCourse(e.target.value);
                              setSelectedSeason(null); // Reset selected season when course changes
                            }}
                          >
                            <option value="">Vyberte zjazdovku</option>
                            {courses.map((course) => (
                              <option key={course.id} value={course.id}>
                                {course.name}
                              </option>
                            ))}
                          </select>
                          {selectedCourse && (
                            <button
                              className="cancel-button"
                              onClick={() => handleDeleteCourse(selectedCourse)}
                              style={{ marginLeft: "10px" }}
                            >
                              Zrušiť
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {selectedCourse && (
                      <div>
                        <label className="form-label">Vyberte si sezónu:</label>
                        <div style={{ display: "flex", alignItems: "center" }}>
                          <select
                            className="reservations-form-select"
                            value={selectedSeason || ""}
                            onChange={(e) => setSelectedSeason(e.target.value)}
                          >
                            <option value="">Select Season</option>
                            {seasons.map((season) => (
                              <option key={season.id} value={season.id}>
                                {season.season}
                              </option>
                            ))}
                          </select>
                          {selectedSeason && (
                            <button
                              className="cancel-button"
                              onClick={() => handleDeleteSeason(selectedSeason)}
                              style={{ marginLeft: "10px" }}
                            >
                              Zrušiť
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {selectedSeason && (
                    <div className="seasons-container">
                      {seasons
                        .filter((season) => season.id === selectedSeason)
                        .map((season) => (
                          <div key={season.id} className="season">
                            {/* <h3>{season.season}</h3> */}
                            <div className="week-navigation2">
                              <button
                                onClick={handlePreviousWeek}
                                disabled={currentWeekIndex === 0}
                              >
                                &#8592; {/* Left Arrow */}
                              </button>
                              <h4>
                                Týždeň sezóny {currentWeekIndex + 1}. z{" "}
                                {season.weeks.length}
                              </h4>
                              <button
                                onClick={handleNextWeek}
                                disabled={
                                  currentWeekIndex >= season.weeks.length - 1
                                }
                              >
                                &#8594; {/* Right Arrow */}
                              </button>
                            </div>
                            {verifyLoadingState === LoaderState.Loading ? (
                              <div className="loading-animation-container">
                                <LoadingAnimation state={verifyLoadingState} />
                              </div>
                            ) : (
                              season.weeks.length > 0 && (
                                <div className="calendar-week2">
                                  {season.weeks[currentWeekIndex].days.map(
                                    (day: any) => (
                                      <div
                                        key={day.date}
                                        className="calendar-day2"
                                      >
                                        <div className="day2">{`${day.dayOfWeek[lang]}, ${day.date}`}</div>

                                        {reservations
                                          .filter(
                                            (reservation) =>
                                              reservation.date === day.date &&
                                              reservation.reservationDetails
                                                .resort === selectedResort &&
                                              reservation.reservationDetails
                                                .course === selectedCourse
                                          )
                                          .map((reservation) => (
                                            <div
                                              key={reservation.id}
                                              className="reservation2"
                                            >
                                              <br></br>
                                              <p>
                                                <b>{reservation.discipline}</b>
                                              </p>
                                              <p>
                                                {reservation.user.sportClub}{" "}
                                                <b>
                                                  {reservation.user.ownRacers}
                                                </b>
                                              </p>
                                              <hr></hr>
                                              {reservation.addedUsers &&
                                                reservation.addedUsers.map(
                                                  (user) => (
                                                    <div key={user.email}>
                                                      <p>
                                                        {user.sportClub}{" "}
                                                        <b>{user.ownRacers}</b>
                                                        <hr></hr>
                                                      </p>
                                                    </div>
                                                  )
                                                )}
                                            </div>
                                          ))}
                                      </div>
                                    )
                                  )}
                                </div>
                              )
                            )}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/**
 * Who gets to see any of this.
 *
 * The route had no guard at all: anybody who typed /AdminPage got the whole
 * screen, signed out. The reads behind it were already refused by
 * `firestore.rules`, so no data leaked — but the forms were all there, the
 * screen quietly filled itself with permission errors, and with roles it had
 * become the page that creates resorts and hands out administrator rights.
 * Offering that to a stranger is wrong even when every button would fail.
 *
 * The check is the user's own document, read through `useAdminIdentity`, not
 * the localStorage flag the header uses: that one is a hint anybody can type
 * into their own browser. It is still only a screen — the rules are what
 * actually hold — but it should not be a screen that lies about what the
 * person can do.
 *
 * The screen is a separate component below the guard rather than an early
 * return inside it, so that none of its loading effects run for somebody who
 * is not going to see the result.
 */
function AdminPage() {
  const { who, loading } = useAdminIdentity();
  /** The sign-in window can be closed; the message behind it stays. */
  const [showLogin, setShowLogin] = useState(true);

  if (loading) {
    return <div className="route-loading">Načítavam…</div>;
  }

  if (!who.isAdmin) {
    const signedIn = !!localStorage.getItem("userEmail");
    return (
      <div className="AppBody" data-testid="admin-denied">
        <div className="AppBody-header">
          <p>TÁTO STRÁNKA JE LEN PRE ADMINISTRÁTOROV</p>
          <p className="info-text">
            {signedIn
              ? "Váš účet nespravuje žiadne stredisko. Ak si myslíte, že by mal, ozvite sa správcovi systému."
              : "Prihláste sa účtom strediska."}
          </p>
        </div>
        <Modal show={!signedIn && showLogin} onClose={() => setShowLogin(false)}>
          <LoginModal />
        </Modal>
      </div>
    );
  }

  return <AdminScreen who={who} />;
}

export default AdminPage;
