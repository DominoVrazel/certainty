import { useEffect, useState } from "react";
import Modal from "../Modal";
import {
  CourseInUseError,
  courseBookingCounts,
  courseUsage,
  deleteCourse,
  listCourses,
  updateCourse,
  type Course,
  type CourseUsage,
  type TimeSession,
} from "../../services/courses";
import { explainFirebaseError } from "../../services/resilience";
import { whyNotDeletable } from "../../services/policy";

/**
 * The slopes a resort already has, and what can be done to them.
 *
 * They could only ever be created. There was no list, no way to correct a
 * typo in a name, no way to add a time block, and no way to remove the test
 * slope somebody made once and left behind — so the dropdown every club picks
 * from carried it for good.
 *
 * Laid out like the season calendars above it, which had the same problem and
 * the same answer.
 */

interface CourseListProps {
  resortId: string | null;
  /** Bumped by the parent after it adds a slope, so the list refreshes. */
  refreshKey?: number;
  onChanged?: () => void;
}

const emptySession = (): TimeSession => ({ startTime: "", endTime: "" });

export default function CourseList({
  resortId,
  refreshKey = 0,
  onChanged,
}: CourseListProps) {
  const [courses, setCourses] = useState<Course[]>([]);
  /**
   * How much each slope carries, so the bin can be dead before it is clicked.
   *
   * Asking "are you sure?" and only then refusing is a worse answer than not
   * offering: it reads as a choice the admin has, right up to the moment it
   * turns out not to be.
   */
  const [counts, setCounts] = useState<
    Record<string, { trainings: number; closures: number }>
  >({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<Course | null>(null);
  const [detailUsage, setDetailUsage] = useState<CourseUsage | null>(null);
  const [editing, setEditing] = useState<Course | null>(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const load = async () => {
    if (!resortId) {
      setCourses([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const loaded = await listCourses(resortId);
      setCourses(loaded);

      // Counted on the server, so a slope with nine hundred bookings costs
      // no more to ask about than an empty one.
      const pairs = await Promise.all(
        loaded.map(async (c) => [c.id, await courseBookingCounts(c.id)] as const)
      );
      setCounts(Object.fromEntries(pairs));
    } catch (err) {
      console.error("Zjazdovky sa nepodarilo načítať: ", err);
      setError(explainFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resortId, refreshKey]);

  const openDetail = async (course: Course) => {
    setDetail(course);
    setDetailUsage(null);
    if (!resortId) return;
    try {
      setDetailUsage(await courseUsage(resortId, course.id));
    } catch (err) {
      // The configuration is worth showing even if the counts are not
      // available; they are context, not the point of the window.
      console.error("Využitie zjazdovky sa nepodarilo načítať: ", err);
    }
  };

  const remove = async (course: Course) => {
    if (!resortId) return;

    // Checked before the question, not after it.
    const blocked = whyNotDeletable(counts[course.id] ?? { trainings: 0, closures: 0 });
    if (blocked) {
      alert(blocked);
      return;
    }

    if (
      !window.confirm(
        `Naozaj zmazať zjazdovku „${course.name}“? Zmažú sa aj jej sezónne kalendáre.`
      )
    )
      return;

    try {
      await deleteCourse(resortId, course.id);
      await load();
      onChanged?.();
    } catch (err) {
      console.error("Zjazdovku sa nepodarilo zmazať: ", err);
      alert(
        err instanceof CourseInUseError ? err.message : explainFirebaseError(err)
      );
    }
  };

  if (!resortId) return null;

  return (
    <div className="form-group existing-courses" data-testid="existing-courses">
      <span className="form-label">Existujúce tréningové zjazdovky:</span>

      {loading && <p className="form-hint">Načítavam…</p>}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && courses.length === 0 && (
        <p className="form-hint">V tomto stredisku ešte žiadna nie je.</p>
      )}

      {courses.length > 0 && (
        <ul className="existing-courses-list">
          {courses.map((c) => (
            <li key={c.id}>
              <span className="course-name">{c.name}</span>
              <span className="course-meta">
                {c.capacity} {c.capacity === 1 ? "trať" : c.capacity < 5 ? "trate" : "tratí"}
                {" · "}
                {c.individualLineCapacity} na trať
                {" · "}
                {c.timeSessions.length}{" "}
                {c.timeSessions.length === 1 ? "blok" : c.timeSessions.length < 5 ? "bloky" : "blokov"}
              </span>
              <span className="course-actions">
                <button
                  type="button"
                  title="Detail zjazdovky"
                  aria-label={`Detail ${c.name}`}
                  onClick={() => openDetail(c)}
                >
                  <i className="fas fa-info-circle"></i>
                </button>
                <button
                  type="button"
                  title="Upraviť zjazdovku"
                  aria-label={`Upraviť ${c.name}`}
                  onClick={() => {
                    setEditError(null);
                    setEditing({
                      ...c,
                      timeSessions: c.timeSessions.length
                        ? c.timeSessions.map((s) => ({ ...s }))
                        : [emptySession()],
                    });
                  }}
                >
                  <i className="fas fa-pen"></i>
                </button>
                {(() => {
                  const used = counts[c.id];
                  const locked = !!used && (used.trainings > 0 || used.closures > 0);
                  return (
                    <button
                      type="button"
                      className={locked ? "danger locked" : "danger"}
                      title={
                        locked
                          ? `Nedá sa zmazať — ${used.trainings} rezervácií, ${used.closures} uzávierok`
                          : "Zmazať zjazdovku"
                      }
                      aria-label={`Zmazať ${c.name}`}
                      onClick={() => remove(c)}
                    >
                      <i className="fas fa-trash-alt"></i>
                    </button>
                  );
                })()}
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* ------------------------------------------------------- detail --- */}
      <Modal show={!!detail} onClose={() => setDetail(null)}>
        {detail && (
          <div className="course-detail" data-testid="course-detail">
            <h3>{detail.name}</h3>
            <p>
              <b>Počet tratí:</b> {detail.capacity}
              <br />
              <b>Kapacita na jednu trať:</b> {detail.individualLineCapacity}{" "}
              pretekárov
            </p>
            <p>
              <b>Tréningové bloky:</b>
            </p>
            {detail.timeSessions.length === 0 ? (
              <p className="form-hint">Žiadne — na tejto zjazdovke sa nedá rezervovať.</p>
            ) : (
              <ul>
                {detail.timeSessions.map((s, i) => (
                  <li key={`${s.startTime}-${i}`}>
                    {s.startTime} – {s.endTime}
                  </li>
                ))}
              </ul>
            )}

            {/* What it would cost to change or remove it. */}
            {detailUsage && (
              <p className="form-hint" data-testid="course-usage">
                Rezervácií: <b>{detailUsage.trainings}</b> · uzávierok:{" "}
                <b>{detailUsage.closures}</b> · sezónnych kalendárov:{" "}
                <b>{detailUsage.seasons}</b>
                {detailUsage.trainings > 0 && (
                  <>
                    <br />
                    Kým sú na nej rezervácie, zmazať sa nedá. Presuňte ich na
                    inú zjazdovku, alebo ju len prestaňte ponúkať tým, že jej
                    necháte skončiť sezónny kalendár.
                  </>
                )}
              </p>
            )}

            <p className="form-hint">
              Identifikátor: <code>{detail.id}</code> — nemení sa ani pri
              premenovaní, lebo sa naň odkazuje každá rezervácia.
            </p>
          </div>
        )}
      </Modal>

      {/* --------------------------------------------------------- edit --- */}
      <Modal show={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <div className="course-edit" data-testid="course-edit">
            <h3>Upraviť zjazdovku</h3>

            <div className="form-group">
              <label className="form-label">
                Názov:
                <input
                  type="text"
                  className="form-string-input"
                  value={editing.name}
                  disabled={saving}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                />
              </label>
            </div>

            <div className="form-group">
              <label className="form-label">
                Počet tratí:
                <input
                  type="number"
                  className="form-string-input"
                  min={1}
                  value={editing.capacity}
                  disabled={saving}
                  onChange={(e) =>
                    setEditing({ ...editing, capacity: Number(e.target.value) })
                  }
                />
              </label>
            </div>

            <div className="form-group">
              <label className="form-label">
                Kapacita na jednu trať:
                <input
                  type="number"
                  className="form-string-input"
                  min={1}
                  value={editing.individualLineCapacity}
                  disabled={saving}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      individualLineCapacity: Number(e.target.value),
                    })
                  }
                />
              </label>
            </div>

            <div className="form-group">
              <span className="form-label">Tréningové bloky:</span>
              {editing.timeSessions.map((s, i) => (
                <div className="course-session-row" key={i}>
                  <input
                    type="time"
                    value={s.startTime}
                    disabled={saving}
                    onChange={(e) => {
                      const next = [...editing.timeSessions];
                      next[i] = { ...next[i], startTime: e.target.value };
                      setEditing({ ...editing, timeSessions: next });
                    }}
                  />
                  <span>–</span>
                  <input
                    type="time"
                    value={s.endTime}
                    disabled={saving}
                    onChange={(e) => {
                      const next = [...editing.timeSessions];
                      next[i] = { ...next[i], endTime: e.target.value };
                      setEditing({ ...editing, timeSessions: next });
                    }}
                  />
                  <button
                    type="button"
                    className="danger"
                    disabled={saving}
                    onClick={() =>
                      setEditing({
                        ...editing,
                        timeSessions: editing.timeSessions.filter(
                          (_, j) => j !== i
                        ),
                      })
                    }
                  >
                    Odobrať
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="training-times-button"
                disabled={saving}
                onClick={() =>
                  setEditing({
                    ...editing,
                    timeSessions: [...editing.timeSessions, emptySession()],
                  })
                }
              >
                Pridať blok
              </button>
            </div>

            {editError && (
              <p className="form-error" role="alert" data-testid="course-edit-error">
                {editError}
              </p>
            )}

            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={async () => {
                if (!resortId) return;
                setEditError(null);

                if (!editing.name.trim()) {
                  setEditError("Zjazdovka musí mať názov.");
                  return;
                }
                if (editing.capacity < 1 || editing.individualLineCapacity < 1) {
                  setEditError("Počet tratí aj kapacita musia byť aspoň 1.");
                  return;
                }
                const bad = editing.timeSessions.find(
                  (s) => s.startTime && s.endTime && s.endTime <= s.startTime
                );
                if (bad) {
                  setEditError(
                    `Blok ${bad.startTime} – ${bad.endTime} končí skôr, než začína.`
                  );
                  return;
                }

                setSaving(true);
                try {
                  await updateCourse(resortId, editing.id, {
                    name: editing.name,
                    capacity: editing.capacity,
                    individualLineCapacity: editing.individualLineCapacity,
                    timeSessions: editing.timeSessions,
                  });
                  setEditing(null);
                  await load();
                  onChanged?.();
                } catch (err) {
                  console.error("Zjazdovku sa nepodarilo uložiť: ", err);
                  setEditError(
                    err instanceof CourseInUseError
                      ? err.message
                      : explainFirebaseError(err)
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? "Ukladám…" : "Uložiť zmeny"}
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
