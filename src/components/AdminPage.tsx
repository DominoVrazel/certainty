import { useEffect, useState } from "react";
import "../AdminPage.css";
import { collection, getDocs, doc, getDoc, updateDoc } from "firebase/firestore";
import AddSeasonData from "./AddSeasonData";
import AddResortData from "./AddResortData";
import AddCourseData from "./AddCourseData";
import AddPromocodes from "./AddPromocodes";
import ImageUpload from "./ImageUpload";
import PromoCodeStock from "./admin/PromoCodeStock";

import { authReady, db, logoutUser } from "../services/FirebaseService";
import {
  explainFirebaseError,
  readWithRetry,
} from "../services/resilience";
import MonthlyReport from "./admin/MonthlyReport";
import SeasonWeek from "./admin/SeasonWeek";
import "./admin/AdminDesign.css";
import ZSLLogo from "../assets/images/Logo-ZSL.png";
import { Link } from "react-router-dom";
import Dropdown from "react-bootstrap/Dropdown";
import { READ_ONLY } from "../services/maintenance";
import ResortList from "./admin/ResortList";
import ResortContactPanel from "./admin/ResortContactPanel";
import UserList from "./admin/UserList";
import { useAdminIdentity } from "../hooks/useAdminIdentity";
import {
  administeredResorts,
  fixedResort,
  mayCreateResorts,
  needsResortAssignment,
  type AdminIdentity,
} from "../services/roles";
import LoginModal from "./LoginModal";
import Modal from "./Modal";
import "../Modal.css";
import { autoConfirmFrom, setAutoConfirm, setCutoffs } from "../services/resorts";
import { notifyError } from "../services/toast";
import {
  cutoffsFrom,
  DAY_CUTOFF_TIMES,
  dayCutoffMinutes,
  dayCutoffTime,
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
  const [autoConfirm, setAutoConfirmState] = useState(true);
  const [savingAutoConfirm, setSavingAutoConfirm] = useState(false);
  /** How late this resort lets clubs book and change their bookings. */
  const [cutoffs, setCutoffsState] = useState<ResortCutoffs>(DEFAULT_CUTOFFS);
  const [savingCutoffs, setSavingCutoffs] = useState(false);
  const [users, setUsers] = useState<User[]>([]); // State to hold users
  /** The user whose role is being written, so one row at a time goes quiet. */
  const [savingRole, setSavingRole] = useState<string | null>(null);
  /** Which section of the sidebar is open. */
  const [section, setSection] = useState<Section>("overview");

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

  /** Bumped when a CSV lands, so the stock panel re-reads the pile. */
  const [promoReload, setPromoReload] = useState(0);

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

  // One read of the resort document for everything stored on it, rather than
  // one per setting.
  useEffect(() => {
    if (selectedResort) {
      const fetchResortSettings = async () => {
        try {
          const resortDoc = await getDoc(doc(db, "resorts", selectedResort));
          if (resortDoc.exists()) {
            const data = resortDoc.data();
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
      notifyError(explainFirebaseError(error));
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
      notifyError(explainFirebaseError(error));
    } finally {
      setSavingCutoffs(false);
    }
  };

  /** Which role a row in the user list currently holds, as the select sees it. */
  const roleValue = (u: Pick<User, "isAdmin" | "isSuperAdmin" | "resortId">) =>
    u.isSuperAdmin ? "super" : u.isAdmin ? `admin:${u.resortId ?? ""}` : "club";

  /**
   * Gives somebody a role, or takes it away.
   *
   * Every role is the superadministrator's to give; an administrator gives at
   * most an administrator of their own resort, to an account in their reach
   * that is not their own (`mayChangeRole` and `mayGrant`, which
   * firestore.rules mirrors). Without this control a new resort would have a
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
      notifyError(explainFirebaseError(error));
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

  const resortName =
    resorts.find((r) => r.id === selectedResort)?.name ?? onlyResort?.name ?? "";
  const nav = NAV.filter((n) => n.id !== "resorts" || mayCreateResorts(who));
  const current = nav.find((n) => n.id === section) ?? nav[0];

  const roleLine = who.isSuperAdmin
    ? "správca systému"
    : onlyResort
    ? `administrátor — ${onlyResort.name}`
    : "administrátor bez strediska";

  const logout = async () => {
    await logoutUser();
    localStorage.clear();
    window.location.href = "/";
  };

  const pickResort = (id: string) => {
    setSelectedResort(id || null);
  };

  return (
    <div className="ad">
      {READ_ONLY && (
        <div className="ad-banner warn" role="status">
          <span>
            <b>Prebieha údržba systému.</b> Kalendár si môžete prezerať, ale
            rezervácie sú na chvíľu pozastavené.
          </span>
        </div>
      )}
      {resortsError && (
        <div className="ad-banner err" role="alert" data-testid="resorts-error">
          <span>{resortsError}</span>
          <button type="button" className="ad-btn sm ghost" onClick={() => fetchResorts()}>
            Skúsiť znova
          </button>
        </div>
      )}
      {/*
        An administrator nobody has given a resort to keeps the reach every
        admin had before roles existed — every resort — because the
        alternative, on the day this shipped, was locking the resort out of its
        own calendar. Said out loud rather than left as a quiet permission.
      */}
      {needsResortAssignment(who) && (
        <div className="ad-banner warn" role="status" data-testid="no-resort-role">
          <span>
            Vidíte všetky strediská, pretože váš účet nemá pridelené žiadne.
            Správca systému vám ho vie prideliť v sekcii Používatelia.
          </span>
        </div>
      )}

      <div className="ad-shell">
        <aside className="ad-side">
          <div className="ad-side-top">
            <Link to="/" className="ad-brand">
              <img src={ZSLLogo} alt="Zväz slovenského lyžovania" />
            </Link>
            {/* On a phone the sidebar's foot gives way to the account menu the
                user view has, with who is signed in and as what added to it. */}
            <div className="app-account ad-account-m">
              <Dropdown align="end">
                <Dropdown.Toggle id="ad-account" variant="account" className="app-account-btn">
                  Môj účet
                </Dropdown.Toggle>
                <Dropdown.Menu>
                  <Dropdown.ItemText className="ad-acc-who">
                    <b>
                      {firstName} {secondName}
                    </b>
                    <span>{roleLine}</span>
                  </Dropdown.ItemText>
                  <Dropdown.Divider />
                  <Dropdown.Item
                    as={Link}
                    to={selectedResort ? `/resort/${selectedResort}` : "/"}
                  >
                    Zobraziť kalendár
                  </Dropdown.Item>
                  <Dropdown.Item as={Link} to="/account-settings">
                    Nastavenia účtu
                  </Dropdown.Item>
                  <Dropdown.Divider />
                  <Dropdown.Item className="ad-acc-logout" onClick={logout}>
                    Odhlásiť
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown>
            </div>
          </div>
          <nav className="ad-nav" aria-label="Sekcie administrácie">
            <span className="ad-nav-label">Administrácia</span>
            {nav.map((n) => (
              <button
                key={n.id}
                type="button"
                className={"ad-nav-item" + (n.id === current.id ? " on" : "")}
                aria-current={n.id === current.id ? "page" : undefined}
                onClick={() => setSection(n.id)}
              >
                <i className={n.icon} aria-hidden="true"></i>
                {n.label}
              </button>
            ))}
          </nav>
          <div className="ad-side-foot">
            {/* Who is signed in, and as what — together, apart from the links. */}
            <div className="ad-foot-who">
              <span className="who">
                {firstName} {secondName}
              </span>
              <span className="muted">{roleLine}</span>
            </div>
            {/* The account's links, the same three the phone's Môj účet menu has. */}
            <div className="ad-foot-actions">
              <Link to={selectedResort ? `/resort/${selectedResort}` : "/"}>
                Zobraziť kalendár
              </Link>
              <Link to="/account-settings">Nastavenia účtu</Link>
              <button type="button" className="ad-linkbtn danger" onClick={logout}>
                Odhlásiť
              </button>
            </div>
          </div>
        </aside>

        <main className="ad-main">
          <div className="ad-top">
            <h1 className="ad-h1">{current.title}</h1>
            <div className="ad-top-actions">
              {onlyResort ? (
                <span className="ad-hint" data-testid="settings-resort-fixed">
                  Stredisko: <b>{onlyResort.name}</b>
                </span>
              ) : (
                <label>
                  Stredisko
                  <select
                    id="settings-resort"
                    className="ad-select"
                    value={selectedResort || ""}
                    onChange={(e) => pickResort(e.target.value)}
                  >
                    <option value="">Vyberte stredisko</option>
                    {visibleResorts.map((resort) => (
                      <option key={resort.id} value={resort.id}>
                        {resort.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          <div className="ad-content">
            {current.id === "overview" && (
              <>
                <MonthlyReport resortId={selectedResort ?? undefined} />
                <SeasonWeek
                  resortId={selectedResort}
                  courses={courses}
                  autoConfirm={autoConfirm}
                />
              </>
            )}

            {current.id === "courses" && (
              <AddCourseData
                resortId={selectedResort}
                resortName={resortName}
                onUpdate={handleUpdate}
              />
            )}

            {current.id === "seasons" && (
              <AddSeasonData resortId={selectedResort} resortName={resortName} />
            )}

            {current.id === "settings" && (
              <div className="ad-grid2">
                <section className="ad-panel">
                  <div className="ad-panel-head">
                    <div>
                      <h2 className="ad-panel-title">Pravidlá rezervácií</h2>
                      <p className="ad-panel-sub">Ukladá sa hneď po zmene</p>
                    </div>
                  </div>
                  <div className="ad-setting">
                    <label className="ad-switch" htmlFor="auto-confirm">
                      <input
                        id="auto-confirm"
                        type="checkbox"
                        checked={autoConfirm}
                        disabled={!selectedResort || savingAutoConfirm}
                        onChange={(e) => handleAutoConfirmToggle(e.target.checked)}
                      />
                      <span>
                        <b>Automaticky potvrdzovať rezervácie</b>
                        {/* Both directions, not just the current state:
                            confirming is what you get by switching this OFF. */}
                        <span className="ad-hint" style={{ display: "block", marginTop: 4 }}>
                          {autoConfirm
                            ? "Rezervácia je potvrdená hneď po vytvorení. Po vypnutí potvrdzujete každú rezerváciu v kalendári vy."
                            : "Každú rezerváciu potvrdzujete v kalendári tlačidlom Potvrdiť rezerváciu. Klub o potvrdení dostane e-mail."}
                        </span>
                      </span>
                    </label>
                  </div>
                  {/*
                    * How far ahead a club may book.
                    *
                    * Its own setting rather than a constant, because how
                    * far ahead a resort wants its calendar committed is its
                    * own business: one that grooms to order wants a
                    * fortnight, one that sells a season wants the season.
                    * The administrator is not held to it.
                    */}
                  <div className="ad-setting">
                    <span className="ad-setting-title">
                      Ako ďaleko dopredu môže klub rezervovať
                    </span>
                    <label className="ad-minutes">
                      <input
                        id="booking-horizon-days"
                        className="ad-input"
                        type="number"
                        min={1}
                        max={365}
                        aria-label="Počet dní dopredu"
                        value={cutoffs.bookingHorizonDays}
                        disabled={!selectedResort || savingCutoffs}
                        onChange={(e) =>
                          setCutoffsState({
                            ...cutoffs,
                            bookingHorizonDays: Number(e.target.value),
                          })
                        }
                        onBlur={() => saveCutoffs(cutoffs)}
                      />
                      dní
                    </label>
                    <p className="ad-hint">
                      Klub vidí a rezervuje {cutoffs.bookingHorizonDays} dní
                      dopredu, vrátane posledného. Admin vidí celú sezónu
                      dopredu.
                    </p>
                  </div>
                  {(
                    [
                      ["booking", "Dokedy sa dá rezervovať voľný termín", "Lehota na rezerváciu"],
                      ["change", "Dokedy môže klub meniť a rušiť rezerváciu", "Lehota na zmeny"],
                    ] as const
                  ).map(([which, title, aria]) => {
                    const modeKey = which === "booking" ? "bookingCutoffMode" : "changeCutoffMode";
                    const minKey =
                      which === "booking" ? "bookingCutoffMinutes" : "changeCutoffMinutes";
                    const mode = cutoffs[modeKey];
                    const disabled = !selectedResort || savingCutoffs;
                    return (
                      <div className="ad-setting" key={which}>
                        <span className="ad-setting-title">{title}</span>
                        <div className="ad-seg" role="group" aria-label={aria}>
                          {(
                            [
                              ["day", "Deň vopred"],
                              ["minutes", "Čas pred začiatkom"],
                            ] as const
                          ).map(([value, label]) => (
                            <button
                              key={value}
                              type="button"
                              className={mode === value ? "on" : ""}
                              aria-pressed={mode === value}
                              disabled={disabled}
                              onClick={() =>
                                saveCutoffs({ ...cutoffs, [modeKey]: value as CutoffMode })
                              }
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        {/*
                          * The day mode's own closing time.
                          *
                          * "Deň vopred" alone means midnight, which is no
                          * notice at all for a resort that has to groom the
                          * slope: a club could book tomorrow's block at
                          * 23:50. Only on the booking limit, which is the
                          * one a resort has to act on.
                          */}
                        {which === "booking" && mode === "day" && (
                          <label className="ad-minutes">
                            do
                            {/*
                              * A list rather than a clock field, because the
                              * value that means "no limit" is midnight at the
                              * *end* of the day — 24:00. A time input cannot
                              * hold that and would show 00:00, which reads as
                              * the start of the day and says the opposite.
                              */}
                            <select
                              id="booking-cutoff-day-time"
                              className="ad-select"
                              aria-label="Čas uzávierky deň vopred"
                              value={dayCutoffTime(cutoffs) || "24:00"}
                              disabled={disabled}
                              onChange={(e) =>
                                saveCutoffs({
                                  ...cutoffs,
                                  bookingCutoffDayMinutes: dayCutoffMinutes(
                                    e.target.value
                                  ),
                                })
                              }
                            >
                              {DAY_CUTOFF_TIMES.map((time) => (
                                <option key={time} value={time}>
                                  {time === "24:00" ? "24:00 (polnoc)" : time}
                                </option>
                              ))}
                            </select>
                            dňa predtým
                          </label>
                        )}
                        {mode === "minutes" && (
                          <label className="ad-minutes">
                            <input
                              id={`${which}-cutoff-minutes`}
                              className="ad-input"
                              type="number"
                              min={1}
                              aria-label="Minút pred začiatkom"
                              value={cutoffs[minKey]}
                              disabled={disabled}
                              onChange={(e) =>
                                setCutoffsState({ ...cutoffs, [minKey]: Number(e.target.value) })
                              }
                              onBlur={() => saveCutoffs(cutoffs)}
                            />
                            minút pred začiatkom
                          </label>
                        )}
                        <p className="ad-hint">
                          {which === "change"
                            ? "Vás ako stredisko sa lehoty netýkajú, meniť a rušiť môžete aj potom."
                            : mode === "day"
                            ? dayCutoffTime(cutoffs)
                              ? `Zajtrajší termín sa dá rezervovať do ${dayCutoffTime(
                                  cutoffs
                                )} dnes.`
                              : "V deň tréningu sa už voľný termín rezervovať nedá. Zajtrajší sa dá rezervovať do polnoci."
                            : `Rezervovať sa dá najneskôr ${cutoffs[minKey]} minút pred začiatkom bloku.`}
                        </p>
                      </div>
                    );
                  })}
                </section>

                <div className="ad-col">
                {selectedResort && <ResortContactPanel resortId={selectedResort} />}
                <section className="ad-panel">
                  <div className="ad-panel-head">
                    <div>
                      <h2 className="ad-panel-title">Logo a promokódy</h2>
                      <p className="ad-panel-sub">
                        Logo sa zobrazí v hlavičke namiesto názvu strediska
                      </p>
                    </div>
                  </div>
                  <div className="ad-panel-body">
                    <ImageUpload selectedResort={selectedResort} onImageUpload={handleUpdate} />
                    {selectedResort && (
                      <PromoCodeStock
                        resortId={selectedResort}
                        reloadKey={promoReload}
                      >
                        <AddPromocodes
                          selectedResort={selectedResort}
                          onUpdate={() => {
                            handleUpdate();
                            setPromoReload((n) => n + 1);
                          }}
                        />
                      </PromoCodeStock>
                    )}
                  </div>
                </section>
                </div>
              </div>
            )}

            {current.id === "resorts" && mayCreateResorts(who) && (
              // Bringing a resort into the system, or removing one, is the
              // superadministrator's alone.
              <div className="ad-grid2">
                <ResortList onChanged={handleUpdate} />
                <AddResortData onUpdate={handleUpdate} />
              </div>
            )}

            {current.id === "users" && (
              <UserList
                users={users}
                who={who}
                resorts={resorts}
                savingRole={savingRole}
                roleValue={roleValue}
                onChangeRole={changeUserRole}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

type Section = "overview" | "courses" | "seasons" | "settings" | "resorts" | "users";

/** The sidebar, in order. Strediská is filtered out for all but the superadministrator. */
const NAV: { id: Section; label: string; title: string; icon: string }[] = [
  { id: "overview", label: "Prehľad", title: "Prehľad", icon: "fa fa-chart-bar" },
  { id: "courses", label: "Zjazdovky", title: "Zjazdovky", icon: "fas fa-skiing" },
  { id: "seasons", label: "Sezóny", title: "Sezónne kalendáre", icon: "fa fa-calendar-alt" },
  { id: "settings", label: "Nastavenia strediska", title: "Nastavenia strediska", icon: "fa fa-sliders-h" },
  { id: "resorts", label: "Strediská", title: "Strediská", icon: "fa fa-mountain" },
  { id: "users", label: "Používatelia", title: "Používatelia", icon: "fa fa-users" },
];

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
