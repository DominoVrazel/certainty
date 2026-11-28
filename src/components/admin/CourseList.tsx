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
 * Rendered as the left panel of the "Zjazdovky" section (AddCourseData holds
 * the add form on the right).
 */

interface CourseListProps {
  /** The resort chosen in the page header; null shows "pick one first". */
  resortId: string | null;
  /** Bumped by the parent after it adds a slope, so the list refreshes. */
  refreshKey?: number;
  onChanged?: () => void;
}

type Counts = { trainings: number; closures: number };

const emptySession = (): TimeSession => ({ startTime: "", endTime: "" });

/** 1 / 2–4 / 5+ (and 0), the way Slovak counts. */
const plural = (n: number, one: string, few: string, many: string) =>
  n === 1 ? one : n >= 2 && n <= 4 ? few : many;

export default function CourseList({
  resortId,
  refreshKey = 0,
  onChanged,
}: CourseListProps) {
  const [courses, setCourses] = useState<Course[]>([]);
  /**
   * How much each slope carries, so Zmazať can say "you can't" before it
   * asks "are you sure?" — asking and only then refusing reads as a choice the
   * admin has, right up to the moment it turns out not to be.
   */
  const [counts, setCounts] = useState<Record<string, Counts>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** The one slope whose inline delete confirm is open. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [detail, setDetail] = useState<Course | null>(null);
  const [detailUsage, setDetailUsage] = useState<CourseUsage | null>(null);
  const [editing, setEditing] = useState<Course | null>(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const load = async () => {
    if (!resortId) {
      setCourses([]);
      setCounts({});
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
    setConfirming(null);
    setDetail(null);
    setEditing(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resortId, refreshKey]);

  const openDetail = async (course: Course) => {
    setConfirming(null);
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

  const openEdit = (c: Course) => {
    setConfirming(null);
    setEditError(null);
    setEditing({
      ...c,
      timeSessions: c.timeSessions.length
        ? c.timeSessions.map((s) => ({ ...s }))
        : [emptySession()],
    });
  };

  const remove = async (course: Course) => {
    if (!resortId) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteCourse(resortId, course.id);
      setConfirming(null);
      await load();
      onChanged?.();
    } catch (err) {
      console.error("Zjazdovku sa nepodarilo zmazať: ", err);
      if (err instanceof CourseInUseError) {
        // Booked since the list was counted: the confirm turns into the
        // refusal, with the fresh numbers.
        const { trainings, closures } = err.usage;
        setCounts((prev) => ({ ...prev, [course.id]: { trainings, closures } }));
      } else {
        setDeleteError(explainFirebaseError(err));
      }
    } finally {
      setDeleting(false);
    }
  };

  const save = async () => {
    if (!resortId || !editing) return;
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
      setEditError(`Blok ${bad.startTime} – ${bad.endTime} končí skôr, než začína.`);
      return;
    }

    setSaving(true);
    try {
      // updateCourse runs policy.wouldHideBookings and throws its message
      // ("Na trati … sú rezervácie…", "Na blokoch … sú rezervácie…").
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
        err instanceof CourseInUseError ? err.message : explainFirebaseError(err)
      );
    } finally {
      setSaving(false);
    }
  };

  const setEditSession = (i: number, key: keyof TimeSession, value: string) => {
    if (!editing) return;
    const next = [...editing.timeSessions];
    next[i] = { ...next[i], [key]: value };
    setEditing({ ...editing, timeSessions: next });
  };

  const detailInUse =
    !!detailUsage && (detailUsage.trainings > 0 || detailUsage.closures > 0);

  return (
    <section className="ad-panel" data-testid="existing-courses">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Zjazdovky strediska</h2>
          <p className="ad-panel-sub">Z týchto si kluby vyberajú pri rezervácii</p>
        </div>
      </div>

      {!resortId ? (
        <p className="ad-empty">Najprv vyberte stredisko.</p>
      ) : error ? (
        <div className="ad-panel-body">
          <p className="ad-msg-err" role="alert">
            {error}
          </p>
        </div>
      ) : loading && courses.length === 0 ? (
        <p className="ad-empty">Načítavam…</p>
      ) : courses.length === 0 ? (
        <p className="ad-empty">V tomto stredisku ešte žiadna zjazdovka nie je.</p>
      ) : (
        <ul className="ad-list">
          {courses.map((c) => {
            const lines = c.capacity;
            const blocks = c.timeSessions.length;
            const used = counts[c.id] ?? { trainings: 0, closures: 0 };
            const inUse = whyNotDeletable(used) !== null;
            return (
              <li key={c.id}>
                <span className="name">{c.name}</span>
                <span className="meta">
                  {lines} {plural(lines, "trať", "trate", "tratí")}
                  {" · "}
                  {c.individualLineCapacity} na trať
                  {" · "}
                  {blocks} {plural(blocks, "blok", "bloky", "blokov")}
                </span>
                <span className="actions">
                  <button
                    type="button"
                    className="ad-btn sm ghost"
                    aria-label={`Detail ${c.name}`}
                    onClick={() => openDetail(c)}
                  >
                    Detail
                  </button>
                  <button
                    type="button"
                    className="ad-btn sm ghost"
                    aria-label={`Upraviť ${c.name}`}
                    onClick={() => openEdit(c)}
                  >
                    Upraviť
                  </button>
                  <button
                    type="button"
                    className="ad-btn sm ghost danger-text"
                    aria-label={`Zmazať ${c.name}`}
                    onClick={() => {
                      setDeleteError(null);
                      setConfirming(confirming === c.id ? null : c.id);
                    }}
                  >
                    Zmazať
                  </button>
                </span>

                {confirming === c.id &&
                  (inUse ? (
                    <div className="ad-confirm" role="alert">
                      <span className="grow" data-testid="course-usage">
                        Zjazdovku nemožno zmazať, má{" "}
                        <span className="ad-num">{used.trainings}</span> rezervácií
                        a <span className="ad-num">{used.closures}</span>{" "}
                        uzávierok. Presuňte rezervácie na inú zjazdovku (v
                        kalendári tlačidlom Presunúť), alebo ju len prestaňte
                        ponúkať tak, že necháte skončiť jej sezónny kalendár.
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
                        {deleteError ??
                          `Zmazať zjazdovku „${c.name}“? Zmažú sa aj jej sezónne kalendáre.`}
                      </span>
                      <button
                        type="button"
                        className="ad-btn sm danger"
                        disabled={deleting}
                        onClick={() => remove(c)}
                      >
                        {deleting ? "Mažem…" : "Zmazať"}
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

      {/* ------------------------------------------------------- detail --- */}
      <Modal show={!!detail} onClose={() => setDetail(null)}>
        {detail && (
          <div className="ad-modal" data-testid="course-detail">
            <h2>{detail.name}</h2>
            <dl className="ad-kv">
              <dt>Počet tratí</dt>
              <dd className="ad-num">{detail.capacity}</dd>
              <dt>Na jednu trať</dt>
              <dd>
                <span className="ad-num">{detail.individualLineCapacity}</span>{" "}
                pretekárov
              </dd>
              <dt>Rezervácií</dt>
              <dd className="ad-num">{detailUsage ? detailUsage.trainings : "…"}</dd>
              <dt>Uzávierok</dt>
              <dd className="ad-num">{detailUsage ? detailUsage.closures : "…"}</dd>
              <dt>Sezónnych kalendárov</dt>
              <dd className="ad-num">{detailUsage ? detailUsage.seasons : "…"}</dd>
            </dl>

            <div className="ad-field">
              <span>Tréningové bloky</span>
              {detail.timeSessions.length === 0 ? (
                <p className="ad-hint">Žiadne, na tejto zjazdovke sa nedá rezervovať.</p>
              ) : (
                <div className="ad-chips">
                  {detail.timeSessions.map((s, i) => (
                    <span className="ad-chip ad-num" key={`${s.startTime}-${i}`}>
                      {s.startTime}–{s.endTime}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {detailInUse && (
              <p className="ad-hint">
                Kým sú na nej rezervácie, zmazať sa nedá. Presuňte ich na inú
                zjazdovku, alebo nechajte skončiť jej sezónny kalendár.
              </p>
            )}

            <p className="ad-hint">
              Identifikátor <code className="ad-code">{detail.id}</code> sa pri
              premenovaní nemení, odkazuje sa naň každá rezervácia.
            </p>
          </div>
        )}
      </Modal>

      {/* --------------------------------------------------------- edit --- */}
      <Modal show={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <div className="ad-modal" data-testid="course-edit">
            <h2>Upraviť zjazdovku</h2>

            <label className="ad-field">
              <span>Názov</span>
              <input
                type="text"
                className="ad-input"
                value={editing.name}
                disabled={saving}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </label>

            <div className="ad-row">
              <label className="ad-field">
                <span>Počet tratí</span>
                <input
                  type="number"
                  className="ad-input ad-num"
                  min={1}
                  value={editing.capacity}
                  disabled={saving}
                  onChange={(e) =>
                    setEditing({ ...editing, capacity: Number(e.target.value) })
                  }
                />
              </label>
              <label className="ad-field">
                <span>Pretekárov na trať</span>
                <input
                  type="number"
                  className="ad-input ad-num"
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

            <div className="ad-field">
              <span>Tréningové bloky</span>
              <div className="ad-sessions">
                {editing.timeSessions.map((s, i) => (
                  <div className="ad-session" key={i}>
                    <input
                      type="time"
                      className="ad-input"
                      aria-label="Začiatok bloku"
                      value={s.startTime}
                      disabled={saving}
                      onChange={(e) => setEditSession(i, "startTime", e.target.value)}
                    />
                    <span>–</span>
                    <input
                      type="time"
                      className="ad-input"
                      aria-label="Koniec bloku"
                      value={s.endTime}
                      disabled={saving}
                      onChange={(e) => setEditSession(i, "endTime", e.target.value)}
                    />
                    <button
                      type="button"
                      className="ad-icon-btn danger"
                      aria-label="Odobrať blok"
                      disabled={saving}
                      onClick={() =>
                        setEditing({
                          ...editing,
                          timeSessions: editing.timeSessions.filter((_, j) => j !== i),
                        })
                      }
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
                  disabled={saving}
                  onClick={() =>
                    setEditing({
                      ...editing,
                      timeSessions: [...editing.timeSessions, emptySession()],
                    })
                  }
                >
                  + Pridať blok
                </button>
              </div>
            </div>

            {editError && (
              <p className="ad-msg-err" role="alert" data-testid="course-edit-error">
                {editError}
              </p>
            )}

            <div className="ad-modal-actions">
              <button
                type="button"
                className="ad-btn ghost"
                disabled={saving}
                onClick={() => setEditing(null)}
              >
                Zrušiť
              </button>
              <button
                type="button"
                className="ad-btn"
                disabled={saving}
                onClick={save}
              >
                {saving ? "Ukladám…" : "Uložiť zmeny"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
