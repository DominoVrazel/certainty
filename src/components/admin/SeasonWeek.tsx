import React, { useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { format } from "date-fns";
import { db } from "../../services/FirebaseService";
import { readWithRetry } from "../../services/resilience";
import { calendarCourseOrder } from "../../services/seasons";
import { useTrainingWeek } from "../../hooks/useTrainingWeek";
import {
  moveTraining as moveTrainingTo,
  unconfirmTraining,
  TrainingError,
  type Training,
} from "../../services/trainings";
import { cancelForEveryone, confirmAndNotify } from "../../services/bookingActions";
import { ReadOnlyError } from "../../services/maintenance";
import type { Day, TimeSession } from "../../types/calendar";
import EditReservationModal from "../EditReservationModal";
import MoveTrainingModal from "../MoveTrainingModal";
import ReservationDetailsModal from "../ReservationDetailsModal";
import { notifyError } from "../../services/toast";
import "./SeasonWeek.css";

interface SeasonWeekProps {
  resortId: string | null;
  courses: { id: string; name: string }[];
  /** With automatic confirmation on, nothing waits and no status is shown. */
  autoConfirm: boolean;
}

interface CourseInfo {
  tracks: number;
  lineCapacity: number;
  sessions: TimeSession[];
}

interface SeasonDoc {
  id: string;
  season: string;
  startDate: string;
  weeks: { days: Day[] }[];
}

const SHORT = ["Ne", "Po", "Ut", "St", "Št", "Pi", "So"];
const LONG = ["Nedeľa", "Pondelok", "Utorok", "Streda", "Štvrtok", "Piatok", "Sobota"];
const dm = (iso: string) => format(new Date(iso), "d.M.");

/** Font Awesome 5.15.4 shapes, as the design uses them. */
const TRASH =
  "M32 464a48 48 0 0 0 48 48h288a48 48 0 0 0 48-48V128H32zm272-256a16 16 0 0 1 32 0v224a16 16 0 0 1-32 0zm-96 0a16 16 0 0 1 32 0v224a16 16 0 0 1-32 0zm-96 0a16 16 0 0 1 32 0v224a16 16 0 0 1-32 0zM432 32H312l-9.4-18.7A24 24 0 0 0 281.1 0H166.8a23.72 23.72 0 0 0-21.4 13.3L136 32H16A16 16 0 0 0 0 48v32a16 16 0 0 0 16 16h416a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16z";
const PEN =
  "M290.74 93.24l128.02 128.02-277.99 277.99-114.14 12.6C11.35 513.54-1.56 500.62.14 485.34l12.7-114.22 277.9-277.88zm207.2-19.06l-60.11-60.11c-18.75-18.75-49.16-18.75-67.91 0l-56.55 56.55 128.02 128.02 56.55-56.55c18.75-18.76 18.75-49.16 0-67.91z";

/**
 * "Rezervácie v sezóne" from the admin design: one week of a slope's season,
 * day columns split into tracks, a card per booking with its actions.
 *
 * The actions are the calendar's own: cancelling and confirming go through
 * `bookingActions` (which also mails the clubs), editing and moving open the
 * same windows the resort page does. The week is live, through the same
 * listener the calendar uses, so a change made here or there shows in both.
 */
const SeasonWeek: React.FC<SeasonWeekProps> = ({ resortId, courses: stored, autoConfirm }) => {
  // In the resort calendar's order, so both open on the same slope.
  const courses = useMemo(() => calendarCourseOrder(stored), [stored]);
  const [courseId, setCourseId] = useState<string>("");
  const [seasons, setSeasons] = useState<SeasonDoc[]>([]);
  const [seasonId, setSeasonId] = useState<string>("");
  const [weekIndex, setWeekIndex] = useState(0);
  const [course, setCourse] = useState<CourseInfo | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ training: Training; top: number; left: number } | null>(null);
  const [detail, setDetail] = useState<Training | null>(null);
  const [edit, setEdit] = useState<Training | null>(null);
  const [move, setMove] = useState<Training | null>(null);

  // A resort opens on its first slope, as the calendar does.
  const courseKey = courses.map((c) => c.id).join("|");
  useEffect(() => {
    setCourseId(courses[0]?.id ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resortId, courseKey]);

  // A slope brings its own seasons; its first season and first week open.
  useEffect(() => {
    setSeasons([]);
    setSeasonId("");
    setWeekIndex(0);
    setCourse(null);
    if (!resortId || !courseId) return;
    let live = true;
    (async () => {
      const [courseDoc, seasonSnap] = await Promise.all([
        readWithRetry(() => getDoc(doc(db, "resorts", resortId, "courses", courseId))),
        readWithRetry(() =>
          getDocs(collection(db, "resorts", resortId, "courses", courseId, "seasons"))
        ),
      ]);
      if (!live) return;
      const c = courseDoc.data() ?? {};
      setCourse({
        tracks: c.capacity || 1,
        lineCapacity: c.individualLineCapacity || 0,
        sessions: c.timeSessions || [],
      });
      const list = seasonSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }) as SeasonDoc)
        .sort((a, b) => (a.startDate ?? "").localeCompare(b.startDate ?? ""));
      setSeasons(list);
      // The season running today, or else the latest one: that is the week an
      // admin opens this to look at, not one from two winters ago.
      const today = format(new Date(), "yyyy-MM-dd");
      const allDays = (s: SeasonDoc) => s.weeks.flatMap((w) => w.days.map((d) => d.date));
      const running = list.find((s) => allDays(s).includes(today));
      const chosen = running ?? list[list.length - 1];
      setSeasonId(chosen?.id ?? "");
      const idx = chosen ? chosen.weeks.findIndex((w) => w.days.some((d) => d.date >= today)) : -1;
      setWeekIndex(idx > 0 ? idx : 0);
    })().catch((e) => console.error("Season week:", e));
    return () => {
      live = false;
    };
  }, [resortId, courseId]);

  const season = seasons.find((s) => s.id === seasonId);
  const weeks = season?.weeks ?? [];
  const days: Day[] = (weeks[weekIndex]?.days ?? []).map((d) => ({
    ...d,
    timeSessions: course?.sessions ?? [],
  }));
  const firstDay = days[0]?.date ?? null;
  const weekStart = useMemo(
    () => (firstDay ? new Date(`${firstDay}T00:00:00`) : new Date()),
    [firstDay]
  );
  const { trainings } = useTrainingWeek(
    firstDay ? resortId : null,
    firstDay ? courseId : null,
    weekStart
  );

  const today = format(new Date(), "yyyy-MM-dd");
  const manual = !autoConfirm;

  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 2600);
  };
  const fail = (error: unknown, fallback: string) => {
    console.error(fallback, error);
    notifyError(
      error instanceof TrainingError || error instanceof ReadOnlyError
        ? error.message
        : fallback
    );
  };

  const doCancel = async (t: Training) => {
    setConfirmDel(null);
    try {
      await cancelForEveryone(t);
      flash("Tréning zrušený. Kluby dostanú e-mail.");
    } catch (e) {
      fail(e, "Tréning sa nepodarilo zrušiť.");
    }
  };
  const doConfirm = async (t: Training) => {
    setMenu(null);
    try {
      await confirmAndNotify(t);
      flash("Rezervácia potvrdená. Kluby dostanú e-mail.");
    } catch (e) {
      fail(e, "Rezerváciu sa nepodarilo potvrdiť.");
    }
  };
  const doUnconfirm = async (t: Training) => {
    setMenu(null);
    try {
      await unconfirmTraining(t.id);
      flash("Potvrdenie zrušené. Kluby môžu rezerváciu znova meniť.");
    } catch (e) {
      fail(e, "Potvrdenie sa nepodarilo zrušiť.");
    }
  };
  const doMove = async (target: { date: string; session: TimeSession; lineNumber: number }) => {
    if (!move || !resortId) return;
    try {
      await moveTrainingTo(move.id, { resortId, courseId: move.courseId, ...target });
      setMove(null);
      flash("Tréning presunutý. Kluby zostali prihlásené.");
    } catch (e) {
      fail(e, "Tréning sa nepodarilo presunúť.");
    }
  };

  /** Above the button if it fits, otherwise below; right-aligned to it. */
  const openMenu = (t: Training, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const height = 190;
    const width = 220;
    /*
     * Placed below, the bubble used to run off the foot of the screen — and
     * since `viewport-fit=cover` the foot of the screen is under the phone's
     * navigation bar, so it would run under that. `--safe-bottom` is the
     * inset the stylesheets pad by (App.css).
     */
    const safeB =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--safe-bottom")
      ) || 0;
    const below = Math.min(r.bottom + 6, window.innerHeight - safeB - height - 8);
    const top = r.top - height - 6 >= 8 ? r.top - height - 6 : Math.max(8, below);
    const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8);
    setMenu({ training: t, top, left });
  };

  const tracks = course?.tracks ?? 1;
  const status = (t: Training) =>
    t.status === "confirmed"
      ? { cls: "ok", text: "Potvrdená" }
      : { cls: "wait", text: "Čaká na potvrdenie" };

  return (
    <section className="ad-panel" aria-label="Rezervácie v sezóne">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Rezervácie v sezóne</h2>
          <p className="ad-panel-sub">
            Kto je prihlásený na ktorý deň a trať, s počtom pretekárov
          </p>
        </div>
        <div className="ad-row">
          <select
            className="ad-select"
            style={{ width: 220 }}
            aria-label="Zjazdovka"
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
          >
            <option value="">Vyberte zjazdovku</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            className="ad-select"
            style={{ width: 180 }}
            aria-label="Sezóna"
            value={seasonId}
            onChange={(e) => {
              setSeasonId(e.target.value);
              setWeekIndex(0);
            }}
            disabled={!seasons.length}
          >
            <option value="">Vyberte sezónu</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.season}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!season || !days.length ? (
        <p className="ad-empty">
          Vyberte zjazdovku a sezónu, ktorej rezervácie chcete vidieť.
        </p>
      ) : (
        <>
          <div className="ad-panel-head sw-nav">
            <button
              type="button"
              className="ad-icon-btn"
              aria-label="Predchádzajúci týždeň"
              disabled={weekIndex === 0}
              onClick={() => setWeekIndex((i) => i - 1)}
            >
              ‹
            </button>
            <span className="sw-label">
              Týždeň <span className="ad-num">{weekIndex + 1}</span> z{" "}
              <span className="ad-num">{weeks.length}</span> ·{" "}
              <span className="ad-num">
                {dm(days[0].date)} – {dm(days[days.length - 1].date)}
              </span>
            </span>
            <button
              type="button"
              className="ad-icon-btn"
              aria-label="Nasledujúci týždeň"
              disabled={weekIndex >= weeks.length - 1}
              onClick={() => setWeekIndex((i) => i + 1)}
            >
              ›
            </button>
          </div>
          {toast && (
            <p className="ad-toast" role="status">
              {toast}
            </p>
          )}

          <div className="sw-cal">
            <div className="sw-grid">
              {days.map((d) => {
                const wd = new Date(d.date).getDay();
                return (
                  <div key={d.date} className={"sw-day" + (wd === 0 || wd === 6 ? " weekend" : "")}>
                    <div className="sw-day-head">
                      <span className="d">{SHORT[wd]}</span>
                      <span className="dt">{dm(d.date)}</span>
                    </div>
                    {Array.from({ length: tracks }, (_, i) => i + 1).map((line) => {
                      const list = trainings
                        .filter((t) => t.date === d.date && t.lineNumber === line)
                        .sort((a, b) => a.session.startTime.localeCompare(b.session.startTime));
                      return (
                        <div key={line} className="sw-track">
                          {tracks > 1 && <span className="sw-track-label">Trať {line}</span>}
                          {list.length === 0 && <span className="sw-empty">Bez rezervácií</span>}
                          {list.map((t) => {
                            const clubs = Object.values(t.participants ?? {});
                            const st = status(t);
                            const waiting = manual && t.status !== "confirmed";
                            return (
                              <div key={t.id} className={"sw-booking" + (waiting ? " wait" : "")}>
                                <div className="sw-actions">
                                  <span className="left">
                                    <button
                                      type="button"
                                      className="sw-ico del"
                                      title="Zrušiť tréning"
                                      aria-label={`Zrušiť tréning ${t.session.startTime}`}
                                      onClick={() => setConfirmDel(t.id)}
                                    >
                                      <svg viewBox="0 0 448 512" width="11" height="13" aria-hidden="true">
                                        <path fill="currentColor" d={TRASH} />
                                      </svg>
                                    </button>
                                    {t.date !== today && (
                                      <button
                                        type="button"
                                        className="sw-ico"
                                        title="Upraviť rezerváciu"
                                        aria-label={`Upraviť rezerváciu ${t.session.startTime}`}
                                        onClick={() => setEdit(t)}
                                      >
                                        <svg viewBox="0 0 512 512" width="13" height="13" aria-hidden="true">
                                          <path fill="currentColor" d={PEN} />
                                        </svg>
                                      </button>
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    className="sw-more"
                                    title="Ďalšie akcie"
                                    aria-haspopup="dialog"
                                    onClick={(e) => openMenu(t, e.currentTarget)}
                                  >
                                    ⋯
                                  </button>
                                </div>
                                <div className="sw-top">
                                  <span className="sw-time">
                                    {t.session.startTime}–{t.session.endTime}
                                  </span>
                                  {manual && <span className={"sw-dot " + st.cls} title={st.text}></span>}
                                </div>
                                <span className="sw-disc">{t.discipline || "Tréning"}</span>
                                {clubs.map((p, i) => (
                                  <div key={i} className={"sw-club" + (i > 0 ? " sep" : "")}>
                                    <span className="cn">{p.sportClub}</span>
                                    <span className="cr">{p.racers}</span>
                                  </div>
                                ))}
                                {confirmDel === t.id && (
                                  <div className="ad-confirm">
                                    <span className="grow">Zrušiť tréning pre všetky kluby? Dostanú e-mail.</span>
                                    <button type="button" className="ad-btn sm danger" onClick={() => doCancel(t)}>
                                      Zrušiť
                                    </button>
                                    <button type="button" className="ad-btn sm ghost" onClick={() => setConfirmDel(null)}>
                                      Ponechať
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
          {manual && (
            <div className="sw-legend">
              <span>
                <i className="sw-dot ok"></i>potvrdená
              </span>
              <span>
                <i className="sw-dot wait"></i>čaká na potvrdenie
              </span>
            </div>
          )}
        </>
      )}

      {menu && (
        <>
          <button
            type="button"
            className="sw-catch"
            aria-label="Zavrieť ponuku akcií"
            onClick={() => setMenu(null)}
          ></button>
          <div
            className="sw-pop"
            role="dialog"
            aria-label="Akcie rezervácie"
            style={{ top: menu.top, left: menu.left }}
          >
            <div className="sw-pop-head">
              <span>
                {menu.training.session.startTime}–{menu.training.session.endTime} · trať{" "}
                {menu.training.lineNumber}
              </span>
              <button type="button" className="ad-icon-btn sm" aria-label="Zavrieť" onClick={() => setMenu(null)}>
                ×
              </button>
            </div>
            <span className="sw-pop-sub">
              {LONG[new Date(menu.training.date).getDay()]} {dm(menu.training.date)} ·{" "}
              {menu.training.discipline}
            </span>
            {manual && (
              <span className={"sw-status " + status(menu.training).cls}>
                {status(menu.training).text}
              </span>
            )}
            <div className="sw-menu">
              {manual && menu.training.status !== "confirmed" && menu.training.date >= today && (
                <button type="button" className="ad-btn sm ok" onClick={() => doConfirm(menu.training)}>
                  <i className="fa fa-check" aria-hidden="true"></i> Potvrdiť rezerváciu
                </button>
              )}
              {menu.training.status === "confirmed" &&
                menu.training.confirmedBy === "resort" &&
                menu.training.date >= today && (
                  <button type="button" className="ad-btn sm ghost" onClick={() => doUnconfirm(menu.training)}>
                    <i className="fa fa-undo" aria-hidden="true"></i> Zrušiť potvrdenie
                  </button>
                )}
              <button
                type="button"
                className="ad-btn sm ghost"
                onClick={() => {
                  setDetail(menu.training);
                  setMenu(null);
                }}
              >
                <i className="fa fa-info-circle" aria-hidden="true"></i> Detail
              </button>
              {menu.training.date !== today && (
                <button
                  type="button"
                  className="ad-btn sm ghost"
                  onClick={() => {
                    setMove(menu.training);
                    setMenu(null);
                  }}
                >
                  <i className="fa fa-arrows-alt" aria-hidden="true"></i> Presunúť
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {detail && (
        <ReservationDetailsModal
          training={detail}
          individualLineCapacity={course?.lineCapacity}
          full
          onClose={() => setDetail(null)}
        />
      )}
      {edit && (
        <EditReservationModal
          training={edit}
          individualLineCapacity={course?.lineCapacity ?? 0}
          onClose={() => {
            setEdit(null);
          }}
          isLoggedIn={true}
          isAdmin={true}
          setVerifyLoadingState={() => {}}
        />
      )}
      {move && (
        <MoveTrainingModal
          training={move}
          days={days}
          timeSessions={course?.sessions ?? []}
          trackCount={tracks}
          onClose={() => setMove(null)}
          onSubmit={doMove}
        />
      )}
    </section>
  );
};

export default SeasonWeek;
