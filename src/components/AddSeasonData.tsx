import React, { useState, useEffect } from "react";
import { collection, doc, getDoc, setDoc, getDocs } from "firebase/firestore";
import { rangesOverlap, seasonLabel, todayIso } from "../services/seasons";
import Modal from "./Modal";
import {
  bookingsInRange,
  deleteSeason,
  renameSeason,
  SeasonInUseError,
  updateSeasonRange,
} from "../services/seasonAdmin";
import { explainFirebaseError } from "../services/resilience";
import { db } from "../services/FirebaseService";
import { format, addDays, eachDayOfInterval } from "date-fns";

const dayNames = {
  en: [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ],
  sk: ["Nedeľa", "Pondelok", "Utorok", "Streda", "Štvrtok", "Piatok", "Sobota"],
};

interface Course {
  id: string;
  name: string;
}
interface ExistingSeason {
  id: string;
  season: string;
  startDate: string;
  endDate: string;
}

/** The document id a season name maps to. Historic scheme, kept as it is. */
const seasonDocId = (name: string) => name.replace(/[^a-zA-Z0-9]/g, "_");

/** `YYYY-MM-DD` as the admin reads it, `dd.mm.yyyy`. */
const skDate = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join(".") : iso;

/** Every ISO date inside a message, rewritten for the reader. */
const skDatesIn = (text: string) =>
  text.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3.$2.$1");

const weeksLabel = (n: number) =>
  n === 1 ? "1 týždeň" : n >= 2 && n <= 4 ? `${n} týždne` : `${n} týždňov`;

/**
 * The weeks a season calendar is split into, Monday to Sunday, the last one
 * cut short at the season's end. This is what is stored on the season.
 */
function generateWeeks(startDate: string, endDate: string) {
  const start = new Date(startDate);
  const end = new Date(endDate);

  // Calculate the first Monday before or on the start date
  const firstMonday =
    start.getDay() === 0
      ? addDays(start, 1)
      : addDays(start, -((start.getDay() + 6) % 7));

  const weeks = [];
  let currentStart = firstMonday;

  while (currentStart <= end) {
    const weekEnd = addDays(currentStart, 6);
    // If weekEnd exceeds end date, cap it at end date for incomplete weeks
    const actualWeekEnd = weekEnd > end ? end : weekEnd;

    const days = eachDayOfInterval({
      start: currentStart,
      end: actualWeekEnd,
    }).map((currentDay) => {
      const dayIndex = currentDay.getDay();
      return {
        date: format(currentDay, "yyyy-MM-dd"),
        dayOfWeek: {
          en: dayNames.en[dayIndex],
          sk: dayNames.sk[dayIndex],
        },
      };
    });

    weeks.push({
      startOfWeek: format(currentStart, "yyyy-MM-dd"),
      endOfWeek: format(actualWeekEnd, "yyyy-MM-dd"),
      days,
    });

    currentStart = addDays(currentStart, 7);
  }

  return weeks;
}

const weekCount = (s: ExistingSeason) =>
  s.startDate && s.endDate && s.endDate >= s.startDate
    ? generateWeeks(s.startDate, s.endDate).length
    : 0;

interface AddSeasonDataProps {
  /** The resort the page header has chosen. `null` until there is one. */
  resortId: string | null;
  resortName?: string;
}

/**
 * The "Sezóny" section of the admin screen: a slope's season calendars on the
 * left, a new one on the right. One slope select, in the left panel's head,
 * drives both.
 */
const AddSeasonData: React.FC<AddSeasonDataProps> = ({ resortId }) => {
  const selectedResort = resortId ?? "";
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursesLoaded, setCoursesLoaded] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState<string>("");
  const [seasonName, setSeasonName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  /**
   * The example in the field and the hint, worked out from today rather than
   * written down. The literal "Sezóna 2027/2028" that stood here was read as
   * an instruction and put a season of the wrong name into production.
   */
  const exampleSeason = seasonLabel(todayIso());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  /** What this slope already has, so a clash can be shown rather than saved. */
  const [existing, setExisting] = useState<ExistingSeason[]>([]);
  /**
   * How many bookings sit inside each season, so the delete can say no before
   * it is confirmed. Asking "are you sure?" and only then refusing reads as a
   * choice the admin has, right up to the moment it turns out not to be.
   */
  const [bookings, setBookings] = useState<Record<string, number>>({});
  /** The season whose inline delete confirm is open. One at a time. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [detail, setDetail] = useState<ExistingSeason | null>(null);
  const [editing, setEditing] = useState<ExistingSeason | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingRange, setSavingRange] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const courseName =
    courses.find((c) => c.id === selectedCourse)?.name ?? "—";

  // A different resort is a different set of slopes: start over.
  useEffect(() => {
    setCourses([]);
    setCoursesLoaded(false);
    setSelectedCourse("");
    setError(null);
    setOkMsg(null);
    setListError(null);
    setConfirming(null);
    if (!selectedResort) return;

    let cancelled = false;
    (async () => {
      try {
        const coursesSnapshot = await getDocs(
          collection(db, "resorts", selectedResort, "courses")
        );
        if (cancelled) return;
        const courseList = coursesSnapshot.docs.map((d) => ({
          id: d.id,
          name: d.data().name || d.id, // Fallback to id if name field is missing
        }));
        setCourses(courseList);
        setSelectedCourse(courseList[0]?.id ?? "");
      } catch (err) {
        console.error("Chyba napájania kolekcie courses: ", err);
        if (!cancelled) setListError("Zjazdovky sa nepodarilo načítať.");
      } finally {
        if (!cancelled) setCoursesLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedResort]);

  // The seasons this slope already has. Loaded as soon as there is a slope,
  // because they are what the new one must not clash with — and because an
  // admin who can see them is unlikely to try.
  useEffect(() => {
    setConfirming(null);
    if (!selectedResort || !selectedCourse) {
      setExisting([]);
      setBookings({});
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const snapshot = await getDocs(
          collection(
            db,
            "resorts",
            selectedResort,
            "courses",
            selectedCourse,
            "seasons"
          )
        );
        if (cancelled) return;
        setListError(null);
        setExisting(
          snapshot.docs
            .map((d) => ({
              id: d.id,
              season: d.data().season ?? d.id,
              startDate: d.data().startDate ?? "",
              endDate: d.data().endDate ?? "",
            }))
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
        );

        // Counted on the server; a season can cover hundreds of bookings and
        // the answer is only ever used to decide whether it is zero.
        const counted = await Promise.all(
          snapshot.docs.map(async (d) => {
            const data = d.data();
            if (!data.startDate || !data.endDate) return [d.id, 0] as const;
            return [
              d.id,
              await bookingsInRange(
                selectedCourse,
                data.startDate,
                data.endDate
              ),
            ] as const;
          })
        );
        if (!cancelled) setBookings(Object.fromEntries(counted));
      } catch (err) {
        console.error("Chyba napájania sezón: ", err);
        if (!cancelled)
          setListError("Existujúce sezóny sa nepodarilo načítať.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedResort, selectedCourse, reloadKey]);

  /**
   * Why this season cannot be saved, or null when it can.
   *
   * Overlapping calendars are not a cosmetic problem: the page picks which
   * season to show by date, so two covering the same day would both be
   * rendered, one under the other.
   */
  const clash = (): string | null => {
    if (!seasonName.trim() || !startDate || !endDate) {
      return "Vyplňte názov sezóny aj oba dátumy.";
    }
    if (endDate < startDate) {
      return "Koniec sezóny je pred jej začiatkom.";
    }
    const overlapping = existing.find(
      (e) =>
        !!e.startDate &&
        !!e.endDate &&
        rangesOverlap({ startDate, endDate }, e)
    );
    if (overlapping) {
      return (
        `Prekrýva sa so sezónou „${overlapping.season}“ ` +
        `(${skDate(overlapping.startDate)} – ${skDate(overlapping.endDate)}). ` +
        `Zmeňte dátumy alebo zmažte tú existujúcu.`
      );
    }
    // The id is the name with everything non-alphanumeric replaced, so two
    // different names can land on the same id — and `setDoc` would then
    // silently overwrite a season that does not overlap and was never shown
    // as a clash.
    if (existing.some((e) => e.id === seasonDocId(seasonName))) {
      return "Sezóna s takým názvom už na tejto zjazdovke existuje.";
    }
    return null;
  };

  const addSeasonToDatabase = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    setOkMsg(null);

    if (!selectedResort) {
      setError("Najprv vyberte stredisko.");
      return;
    }
    if (!selectedCourse) {
      setError("Najprv pridajte zjazdovku.");
      return;
    }

    const problem = clash();
    if (problem) {
      setError(problem);
      return;
    }

    setLoading(true);
    const seasonData = {
      season: seasonName,
      startDate,
      endDate,
      weeks: generateWeeks(startDate, endDate),
    };

    try {
      const seasonDocRef = doc(
        db,
        "resorts",
        selectedResort,
        "courses",
        selectedCourse,
        "seasons",
        seasonDocId(seasonName)
      );

      // Checked again against the database, not just against what this form
      // loaded: two admins could be adding a season at the same time, and
      // `setDoc` overwrites without complaint.
      if ((await getDoc(seasonDocRef)).exists()) {
        setError("Sezóna s takým názvom už na tejto zjazdovke existuje.");
        return;
      }

      await setDoc(seasonDocRef, seasonData);
      setExisting((prev) =>
        [...prev, { id: seasonDocRef.id, season: seasonName, startDate, endDate }]
          .sort((a, b) => a.startDate.localeCompare(b.startDate))
      );
      setBookings((prev) => ({ ...prev, [seasonDocRef.id]: 0 }));
      setOkMsg(`Kalendár „${seasonName}“ je pridaný.`);
      setSeasonName("");
      setStartDate("");
      setEndDate("");
    } catch (err) {
      console.error("Chyba pri pridávaní kalendáru: ", err);
      setError(explainFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  const removeSeason = async (e: ExistingSeason) => {
    if (!selectedResort || !selectedCourse) return;
    setDeleting(true);
    setListError(null);
    try {
      await deleteSeason(selectedResort, selectedCourse, e);
      setConfirming(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      console.error("Sezónu sa nepodarilo zmazať: ", err);
      if (err instanceof SeasonInUseError) {
        // Booked since the list was loaded: the confirm turns into the refusal.
        const count = err.bookings;
        setBookings((prev) => ({ ...prev, [e.id]: count }));
      } else {
        setConfirming(null);
        setListError(explainFirebaseError(err));
      }
    } finally {
      setDeleting(false);
    }
  };

  const saveRange = async () => {
    if (!editing || !selectedResort || !selectedCourse) return;
    setEditError(null);

    if (!editing.startDate || !editing.endDate) {
      setEditError("Vyplňte oba dátumy.");
      return;
    }
    if (editing.endDate < editing.startDate) {
      setEditError("Koniec sezóny je pred jej začiatkom.");
      return;
    }

    const newName = editing.season.trim();
    if (newName === "") {
      setEditError("Kalendár potrebuje názov.");
      return;
    }
    // By name, not by id: the id was fixed when the season was created and
    // no longer follows what it is called, so two calendars could end up
    // reading the same in every list an admin and a club look at.
    const sameName = existing.find(
      (other) =>
        other.id !== editing.id &&
        other.season.trim().toLowerCase() === newName.toLowerCase()
    );
    if (sameName) {
      setEditError("Sezóna s takým názvom už na tejto zjazdovke existuje.");
      return;
    }

    // The same rule the new-season form applies, against every other season
    // on this slope. Two calendars covering one day both render, one under
    // the other.
    const hit = existing.find(
      (other) =>
        other.id !== editing.id &&
        other.startDate &&
        other.endDate &&
        rangesOverlap(
          { startDate: editing.startDate, endDate: editing.endDate },
          { startDate: other.startDate, endDate: other.endDate }
        )
    );
    if (hit) {
      setEditError(
        `Prekrýva sa so sezónou „${hit.season}“ ` +
          `(${skDate(hit.startDate)} – ${skDate(hit.endDate)}).`
      );
      return;
    }

    const before = existing.find((x) => x.id === editing.id);
    setSavingRange(true);
    try {
      await updateSeasonRange(
        selectedResort,
        selectedCourse,
        editing.id,
        { startDate: editing.startDate, endDate: editing.endDate },
        {
          startDate: before?.startDate ?? editing.startDate,
          endDate: before?.endDate ?? editing.endDate,
        }
      );
      // After the dates, so a range the rules refuse does not leave the
      // calendar renamed and otherwise unchanged.
      if (newName !== (before?.season ?? "").trim()) {
        await renameSeason(selectedResort, selectedCourse, editing.id, newName);
      }
      setEditing(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      console.error("Obdobie sa nepodarilo uložiť: ", err);
      setEditError(
        err instanceof SeasonInUseError
          ? skDatesIn(err.message)
          : explainFirebaseError(err)
      );
    } finally {
      setSavingRange(false);
    }
  };

  const noResort = (
    <p className="ad-empty">Najprv vyberte stredisko.</p>
  );

  const detailUsed = detail ? bookings[detail.id] : undefined;

  return (
    <div className="ad-grid2">
      {/* ---- the slope's calendars ---- */}
      <section className="ad-panel">
        <div className="ad-panel-head">
          <div>
            <h2 className="ad-panel-title">Sezónne kalendáre</h2>
            <p className="ad-panel-sub">
              Kalendár sa klubom zobrazuje podľa dátumov sezóny
            </p>
          </div>
          <select
            className="ad-select"
            style={{ width: 170 }}
            aria-label="Zjazdovka"
            value={selectedCourse}
            onChange={(e) => {
              setSelectedCourse(e.target.value);
              setError(null);
              setOkMsg(null);
            }}
            disabled={!selectedResort || courses.length === 0 || loading}
          >
            {courses.length === 0 && <option value="">—</option>}
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
        </div>

        {listError && (
          <div className="ad-panel-body">
            <p className="ad-msg-err" role="alert">
              {listError}
            </p>
          </div>
        )}

        {!selectedResort ? (
          noResort
        ) : coursesLoaded && courses.length === 0 ? (
          <p className="ad-empty">Stredisko zatiaľ nemá žiadnu zjazdovku.</p>
        ) : selectedCourse ? (
          // What the slope already has. Shown before the dates are typed, so a
          // clash is apparent rather than something the save has to refuse.
          <div data-testid="existing-seasons">
            {existing.length === 0 ? (
              <p className="ad-empty">
                Na tejto zjazdovke ešte žiadny kalendár nie je.
              </p>
            ) : (
              <ul className="ad-list">
                {existing.map((e) => {
                  const used = bookings[e.id] ?? 0;
                  const weeks = weekCount(e);
                  return (
                    <li key={e.id}>
                      <span className="name">{e.season}</span>
                      {e.startDate && e.endDate ? (
                        <>
                          <span className="meta ad-num">
                            {skDate(e.startDate)} – {skDate(e.endDate)}
                          </span>
                          <span className="meta">{weeksLabel(weeks)}</span>
                        </>
                      ) : (
                        <span className="meta">bez dátumov</span>
                      )}
                      <span className="actions">
                        <button
                          type="button"
                          className="ad-btn sm ghost"
                          aria-label={`Detail ${e.season}`}
                          onClick={() => setDetail(e)}
                        >
                          Detail
                        </button>
                        <button
                          type="button"
                          className="ad-btn sm ghost"
                          aria-label={`Upraviť ${e.season}`}
                          onClick={() => {
                            setEditError(null);
                            setEditing({ ...e });
                          }}
                        >
                          Upraviť
                        </button>
                        <button
                          type="button"
                          className="ad-btn sm ghost danger-text"
                          aria-label={`Zmazať ${e.season}`}
                          onClick={() => setConfirming(e.id)}
                        >
                          Zmazať
                        </button>
                      </span>

                      {confirming === e.id &&
                        (used > 0 ? (
                          <div className="ad-confirm" role="alert">
                            <span className="grow">
                              Kalendár nemožno zmazať, v jeho období je {used}{" "}
                              rezervácií. Bez kalendára by sa nemali kde
                              zobraziť. Najprv ich presuňte alebo zrušte.
                            </span>
                            <button
                              type="button"
                              className="ad-btn sm ghost"
                              onClick={() => setConfirming(null)}
                            >
                              Rozumiem
                            </button>
                          </div>
                        ) : (
                          <div className="ad-confirm">
                            <span className="grow">
                              Zmazať kalendár „{e.season}“? Zjazdovka v tomto
                              období prestane byť rezervovateľná.
                            </span>
                            <button
                              type="button"
                              className="ad-btn sm danger"
                              disabled={deleting}
                              onClick={() => removeSeason(e)}
                            >
                              Zmazať
                            </button>
                            <button
                              type="button"
                              className="ad-btn sm ghost"
                              disabled={deleting}
                              onClick={() => setConfirming(null)}
                            >
                              Ponechať
                            </button>
                          </div>
                        ))}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </section>

      {/* ---- a new calendar for the chosen slope ---- */}
      <section className="ad-panel">
        <div className="ad-panel-head">
          <div>
            <h2 className="ad-panel-title">Nový kalendár</h2>
            <p className="ad-panel-sub">Pre zjazdovku {courseName}</p>
          </div>
        </div>
        {!selectedResort ? (
          noResort
        ) : (
          <form
            className="add-season-form ad-panel-body"
            onSubmit={addSeasonToDatabase}
            noValidate
          >
            <div className="ad-field">
              <label className="ad-field">
                <span>Názov sezóny</span>
                <input
                  type="text"
                  className="ad-input"
                  value={seasonName}
                  onChange={(e) => setSeasonName(e.target.value)}
                  disabled={loading}
                  placeholder={`Sezóna ${exampleSeason}`}
                />
              </label>
              <p className="ad-hint">
                Uveďte rok sezóny v tvare {exampleSeason}.
              </p>
            </div>

            <div className="ad-row">
              <label className="ad-field">
                <span>Začiatok</span>
                <input
                  type="date"
                  className="ad-input ad-num"
                  value={startDate}
                  disabled={loading}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </label>
              <label className="ad-field">
                <span>Koniec</span>
                <input
                  type="date"
                  className="ad-input ad-num"
                  value={endDate}
                  disabled={loading}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </label>
            </div>

            <p className="ad-hint">
              Kalendár sa rozdelí na týždne od pondelka. Nesmie sa prekrývať s
              iným kalendárom tejto zjazdovky.
            </p>

            {error && (
              <p className="ad-msg-err" data-testid="season-error" role="alert">
                {error}
              </p>
            )}
            {okMsg && (
              <p className="ad-msg-ok" role="status">
                {okMsg}
              </p>
            )}

            <div>
              <button type="submit" className="ad-btn" disabled={loading}>
                {loading ? "Pridávam…" : "Pridať kalendár"}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* ---- detail ---- */}
      <Modal show={!!detail} onClose={() => setDetail(null)}>
        {detail && (
          <div className="ad-modal" data-testid="season-detail">
            <h2>{detail.season}</h2>
            <dl className="ad-kv">
              <dt>Zjazdovka</dt>
              <dd>{courseName}</dd>
              <dt>Začiatok</dt>
              <dd className="ad-num">{skDate(detail.startDate) || "—"}</dd>
              <dt>Koniec</dt>
              <dd className="ad-num">{skDate(detail.endDate) || "—"}</dd>
              <dt>Týždňov</dt>
              <dd className="ad-num">{weekCount(detail)}</dd>
              <dt>Rezervácií v období</dt>
              <dd className="ad-num">{detailUsed ?? "…"}</dd>
            </dl>
            <p className="ad-hint">
              Kalendár sa klubom zobrazuje podľa týchto dátumov, nie podľa
              názvu. Týždne začínajú pondelkom.
            </p>
            {(detailUsed ?? 0) > 0 && (
              <p className="ad-hint">
                Kým sú v období rezervácie, kalendár sa nedá zmazať ani skrátiť
                o dni, na ktorých sú.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/*
        The name is only a label. It seeded the document id when the season
        was created and that id stays put, but the days are in `weeks` on
        the same document and no booking refers to a season, so changing
        what it is called changes nothing else.
      */}
      <Modal show={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <div className="ad-modal" data-testid="season-edit">
            <h2>Upraviť kalendár</h2>

            <div className="ad-field">
              <label htmlFor="season-edit-name">Názov</label>
              <input
                id="season-edit-name"
                type="text"
                className="ad-input"
                value={editing.season}
                disabled={savingRange}
                aria-describedby="season-edit-name-hint"
                onChange={(ev) =>
                  setEditing({ ...editing, season: ev.target.value })
                }
              />
              <p id="season-edit-name-hint" className="ad-hint">
                Len označenie pre vás a pre kluby. Dni kalendára ostávajú.
              </p>
            </div>

            <div className="ad-row">
              <label className="ad-field">
                <span>Začiatok</span>
                <input
                  type="date"
                  className="ad-input ad-num"
                  value={editing.startDate}
                  disabled={savingRange}
                  onChange={(ev) =>
                    setEditing({ ...editing, startDate: ev.target.value })
                  }
                />
              </label>
              <label className="ad-field">
                <span>Koniec</span>
                <input
                  type="date"
                  className="ad-input ad-num"
                  value={editing.endDate}
                  disabled={savingRange}
                  onChange={(ev) =>
                    setEditing({ ...editing, endDate: ev.target.value })
                  }
                />
              </label>
            </div>

            <p className="ad-hint">
              Predĺžiť sa dá vždy. Skrátiť len o dni, na ktorých nie sú
              rezervácie.
            </p>

            {editError && (
              <p
                className="ad-msg-err"
                role="alert"
                data-testid="season-edit-error"
              >
                {editError}
              </p>
            )}

            <div className="ad-modal-actions">
              <button
                type="button"
                className="ad-btn ghost"
                disabled={savingRange}
                onClick={() => setEditing(null)}
              >
                Zrušiť
              </button>
              <button
                type="button"
                className="ad-btn"
                disabled={savingRange}
                onClick={saveRange}
              >
                {savingRange ? "Ukladám…" : "Uložiť zmeny"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default AddSeasonData;
