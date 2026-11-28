import React, { useEffect, useState } from "react";
import CourseList from "./admin/CourseList";
import { collection, doc, setDoc } from "firebase/firestore";
import { db } from "../services/FirebaseService";
import "../AddCourseData.css";

/**
 * The "Zjazdovky" section of the admin screen: the slopes the resort has on
 * the left, a form for a new one on the right.
 *
 * Works on the one resort picked in the page header. There is no resort
 * dropdown in here any more — the header is the only place a resort is chosen.
 */

interface TimeSession {
  startTime: string;
  endTime: string;
}

interface AddCourseDataProps {
  /** The resort chosen in the page header, or null before one is. */
  resortId: string | null;
  resortName?: string;
  onUpdate?: () => void;
}

const defaultSessions = (): TimeSession[] => [
  { startTime: "09:00", endTime: "11:00" },
];

const AddCourseData: React.FC<AddCourseDataProps> = ({
  resortId,
  resortName,
  onUpdate,
}) => {
  const [courseName, setCourseName] = useState("");
  /** How many lines the slope has (stored as `capacity`). */
  const [courseCapacity, setCourseCapacity] = useState(1);
  const [individualLineCapacity, setIndividualLineCapacity] = useState(10);
  const [timeSessions, setTimeSessions] = useState<TimeSession[]>(defaultSessions);
  const [loading, setLoading] = useState(false);
  /** Bumped after a slope is added, so the list reloads. */
  const [listVersion, setListVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // A message about the previous resort means nothing under the next one.
  useEffect(() => {
    setError(null);
    setSuccess(null);
  }, [resortId]);

  const handleSessionChange = (
    index: number,
    key: keyof TimeSession,
    value: string
  ) => {
    const updated = [...timeSessions];
    updated[index] = { ...updated[index], [key]: value };
    setTimeSessions(updated);
  };

  const addCourseToDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resortId) return;
    setError(null);
    setSuccess(null);

    const name = courseName.trim();
    if (!name) {
      setError("Zadajte názov zjazdovky.");
      return;
    }
    if (courseCapacity < 1 || individualLineCapacity < 1) {
      setError("Počet tratí aj pretekárov na trať musí byť aspoň 1.");
      return;
    }
    for (const session of timeSessions) {
      if (!session.startTime || !session.endTime) {
        setError("Každý blok potrebuje začiatok aj koniec.");
        return;
      }
      if (session.startTime >= session.endTime) {
        setError(
          `Blok ${session.startTime} – ${session.endTime} končí skôr, než začína.`
        );
        return;
      }
    }

    setLoading(true);
    try {
      // The document id is derived from the name once, here, and never
      // changes afterwards: every booking refers to the slope by it.
      const courseDocRef = doc(
        collection(doc(collection(db, "resorts"), resortId), "courses"),
        name.replace(/[^a-zA-Z0-9]/g, "_")
      );
      await setDoc(courseDocRef, {
        name,
        capacity: courseCapacity,
        individualLineCapacity,
        timeSessions: timeSessions.filter((s) => s.startTime && s.endTime),
      });
      onUpdate?.();
      setListVersion((v) => v + 1);
      setSuccess(
        `Zjazdovka „${name}“ je pridaná do strediska ${resortName ?? resortId}.`
      );
      setCourseName("");
      setCourseCapacity(1);
      setIndividualLineCapacity(10);
      setTimeSessions(defaultSessions());
    } catch (err) {
      console.error("Chyba pri pridávaní zjazdovky: ", err);
      setError("Chyba pri pridávaní zjazdovky.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ad-grid2">
      <CourseList resortId={resortId} refreshKey={listVersion} onChanged={onUpdate} />

      <section className="ad-panel">
        <div className="ad-panel-head">
          <div>
            <h2 className="ad-panel-title">Pridať zjazdovku</h2>
            <p className="ad-panel-sub">Počet tratí, kapacita a tréningové bloky</p>
          </div>
        </div>

        {!resortId ? (
          <p className="ad-empty">Najprv vyberte stredisko.</p>
        ) : (
          <form
            className="ad-panel-body add-course-form"
            onSubmit={addCourseToDatabase}
            noValidate
          >
            <label className="ad-field">
              <span>Názov zjazdovky</span>
              <input
                type="text"
                className="ad-input"
                value={courseName}
                onChange={(e) => setCourseName(e.target.value)}
                disabled={loading}
                placeholder="napr. Zjazdovka C"
              />
            </label>

            <div className="ad-row">
              <div className="ad-field">
                <span>Počet tratí</span>
                <input
                    className="ad-input ad-num"
                    type="number"
                    aria-label="Počet tratí"
                    value={courseCapacity}
                    onChange={(e) => setCourseCapacity(Number(e.target.value))}
                    min={1}
                    disabled={loading}
                  />
                <p className="ad-hint">Koľko slalomov sa dá postaviť naraz</p>
              </div>

              <div className="ad-field">
                <span>Pretekárov na trať</span>
                <input
                    className="ad-input ad-num"
                    type="number"
                    aria-label="Pretekárov na trať"
                    value={individualLineCapacity}
                    onChange={(e) => setIndividualLineCapacity(Number(e.target.value))}
                    min={1}
                    disabled={loading}
                  />
                <p className="ad-hint">Maximum na jednej trati v jednom bloku</p>
              </div>
            </div>

            <div className="ad-field">
              <span>Tréningové bloky</span>
              <div className="ad-sessions">
                {timeSessions.map((session, index) => (
                  <div className="ad-session" key={index}>
                    <input
                      type="time"
                      className="ad-input"
                      aria-label="Začiatok bloku"
                      value={session.startTime}
                      onChange={(e) =>
                        handleSessionChange(index, "startTime", e.target.value)
                      }
                      disabled={loading}
                    />
                    <span>–</span>
                    <input
                      type="time"
                      className="ad-input"
                      aria-label="Koniec bloku"
                      value={session.endTime}
                      onChange={(e) =>
                        handleSessionChange(index, "endTime", e.target.value)
                      }
                      disabled={loading}
                    />
                    <button
                      type="button"
                      className="ad-icon-btn danger"
                      aria-label="Odobrať blok"
                      onClick={() =>
                        setTimeSessions(timeSessions.filter((_, i) => i !== index))
                      }
                      disabled={timeSessions.length <= 1 || loading}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div>
                <button
                  type="button"
                  className="ad-btn sm ghost"
                  onClick={() =>
                    setTimeSessions([...timeSessions, { startTime: "", endTime: "" }])
                  }
                  disabled={loading}
                >
                  + Pridať blok
                </button>
              </div>
            </div>

            {error && (
              <p className="ad-msg-err" role="alert">
                {error}
              </p>
            )}
            {success && (
              <p className="ad-msg-ok" role="status">
                {success}
              </p>
            )}

            <div>
              <button type="submit" className="ad-btn" disabled={loading}>
                {loading ? "Pridávam…" : "Pridať zjazdovku"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};

export default AddCourseData;
