import React, { useEffect, useMemo, useState } from "react";
import { addDays, format } from "date-fns";
import type { Training } from "../../services/trainings";
import type {
  CalendarActions,
  ClosedTrack,
  Day,
  Viewer,
  Week,
} from "../../types/calendar";
import { describeCutoff, type ResortCutoffs } from "../../services/policy";
import { slotState, type SlotState } from "./slotState";
import SlotCard, { freeCount } from "./SlotCard";
import SlotDetail from "./SlotDetail";

interface CalendarWeekProps {
  weeks: Week[];
  weekStart: Date;
  capacity: number;
  individualLineCapacity: number;
  closedTrackFor: (lineNumber: number, date: string) => ClosedTrack | undefined;
  closureForSessionFor: (
    lineNumber: number,
    date: string
  ) => (startTime: string) => ClosedTrack | undefined;
  trainingFor: (
    date: string,
    startTime: string,
    endTime: string,
    lineNumber: number
  ) => Training | undefined;
  viewer: Viewer;
  /** The resort's booking and change deadlines, set by its admin. */
  cutoffs: ResortCutoffs;
  actions: CalendarActions;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  /**
   * Latest date the navigation may reach, `YYYY-MM-DD`. Computed by the page
   * from the role and the loaded days — see `forwardLimit` in the seasons
   * service — so the arrow and the handler cannot disagree about where to stop.
   */
  forwardLimit: string;
  /**
   * First day of page zero, `YYYY-MM-DD` — `calendarAnchor` in the seasons
   * service. The back arrow is dead here, and it is not always today: a
   * season that has not opened yet starts the strip on its own first day.
   */
  anchor: string;
  lang: string;
  /**
   * The picked day and block, owned by the page: the page swaps the calendar
   * for a loader while an action runs, and state kept in here was lost with it
   * — confirming a booking threw the selection back to the first free block.
   */
  selection: { date: string | null; key: string | null };
  onSelectionChange: (selection: { date: string | null; key: string | null }) => void;
}

/** "Piatok" → "Pi": the strip has room for two letters a day. */
const short = (name: string) => name.slice(0, 2);

/**
 * The week as a strip of days, one day as a grid of time × track, and the
 * selected block in a panel beside it (a sheet from the bottom on a phone).
 *
 * It used to draw the whole week at once with every action inside every
 * cell. Seven days of two tracks of three blocks, each with up to seven
 * buttons, was the wall of capitals the redesign set out to replace.
 */
const CalendarWeek: React.FC<CalendarWeekProps> = ({
  weeks,
  weekStart,
  capacity,
  individualLineCapacity,
  closedTrackFor,
  closureForSessionFor,
  trainingFor,
  viewer,
  cutoffs,
  actions,
  onPreviousWeek,
  onNextWeek,
  forwardLimit,
  anchor,
  lang,
  selection,
  onSelectionChange,
}) => {
  const today = format(new Date(), "yyyy-MM-dd");
  const weekIso = format(weekStart, "yyyy-MM-dd");

  const visibleDays = useMemo(() => {
    const inRange = new Set(
      Array.from({ length: 7 }, (_, i) => format(addDays(weekStart, i), "yyyy-MM-dd"))
    );
    /*
     * Nothing already past, and nothing past the limit either.
     *
     * `forwardLimit` is how far this viewer may look — a fortnight for a
     * club, a year for an administrator, and never past the end of the
     * season. It gated the arrow alone, and the arrow compares the *first*
     * day of the next page: a club whose limit fell on 22. 12. could step
     * onto the page starting that day and read the whole week to the 28th,
     * six days past its own limit.
     *
     * The page left open across midnight is the other half: the window
     * starts on today, so only a stale tab can offer yesterday — but a
     * dead tab offering yesterday is worse than a stale one.
     */
    return weeks
      .flatMap((week) => week.days)
      .filter(
        (d) => inRange.has(d.date) && d.date >= today && d.date <= forwardLimit
      );
    // weekIso, not weekStart: the Date carries the clock time it was made at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weeks, weekIso, today, forwardLimit]);

  /** Every block of every visible day, worked out once per render. */
  const slotsByDay = useMemo(() => {
    const nowMs = Date.now();
    const map = new Map<string, SlotState[]>();
    for (const day of visibleDays) {
      const slots: SlotState[] = [];
      for (const session of day.timeSessions ?? []) {
        for (let line = 1; line <= capacity; line += 1) {
          slots.push(
            slotState({
              date: day.date,
              session,
              lineNumber: line,
              training: trainingFor(day.date, session.startTime, session.endTime, line),
              trackClosure: closedTrackFor(line, day.date),
              blockClosure: closureForSessionFor(line, day.date)(session.startTime),
              individualLineCapacity,
              today,
              nowMs,
              cutoffs,
              viewer,
              latestBookable: forwardLimit,
            })
          );
        }
      }
      map.set(day.date, slots);
    }
    return map;
  }, [
    visibleDays,
    capacity,
    trainingFor,
    closedTrackFor,
    closureForSessionFor,
    individualLineCapacity,
    today,
    cutoffs,
    viewer,
    forwardLimit,
  ]);

  const pickedDate = selection.date;
  const selKey = selection.key;
  const setPickedDate = (date: string | null) =>
    onSelectionChange({ date, key: null });
  const setSelKey = (key: string | null) =>
    onSelectionChange({ date: pickedDate, key });
  /** The phone's bottom sheet. Opens on a tap; the desktop panel is always there. */
  const [sheetOpen, setSheetOpen] = useState(false);

  // A new week starts on its own default day. The first run is the mount,
  // which must keep a selection the page carried over a reload of the data.
  const lastWeek = React.useRef(weekIso);
  useEffect(() => {
    if (lastWeek.current === weekIso) return;
    lastWeek.current = weekIso;
    onSelectionChange({ date: null, key: null });
    setSheetOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekIso]);

  /**
   * Which day opens: today when there is something to book on it, otherwise
   * the first day that has — the calendar opens where the viewer can act.
   */
  const defaultDate = useMemo(() => {
    const bookable = (d: Day) =>
      (slotsByDay.get(d.date) ?? []).some((s) => s.kind === "free" && s.mayReserve);
    const t = visibleDays.find((d) => d.date === today);
    if (t && bookable(t)) return t.date;
    return (visibleDays.find(bookable) ?? t ?? visibleDays[0])?.date ?? null;
  }, [visibleDays, slotsByDay, today]);

  // Settle on the default once, so booking the last free block of a day does
  // not move the viewer to another day under their hands.
  useEffect(() => {
    if (!pickedDate && defaultDate) setPickedDate(defaultDate);
  }, [pickedDate, defaultDate]);

  const dayIso =
    pickedDate && visibleDays.some((d) => d.date === pickedDate) ? pickedDate : defaultDate;
  const day = visibleDays.find((d) => d.date === dayIso);
  const daySlots = (dayIso && slotsByDay.get(dayIso)) || [];

  const selected =
    daySlots.find((s) => s.key === selKey) ??
    daySlots.find((s) => s.kind === "booked" && s.isParticipant) ??
    daySlots.find((s) => s.kind === "free" && s.mayReserve) ??
    daySlots[0];

  const select = (slot: SlotState) => {
    setSelKey(slot.key);
    setSheetOpen(true);
  };
  const reserve = (slot: SlotState) =>
    actions.onReserve(slot.date, slot.session, slot.lineNumber);

  const nextWeekStart = format(addDays(weekStart, 7), "yyyy-MM-dd");
  const bookingNote = `Rezervovať sa dá najneskôr ${describeCutoff(cutoffs, "booking")}`;
  const dayTitle = day
    ? `${day.dayOfWeek[lang] ?? ""} ${format(new Date(day.date), "d.M.")}`
    : "";
  const sessions = day?.timeSessions ?? [];

  return (
    <section className="rc-panel" aria-label="Kalendár">
      {/*
       * The days actually below, not the window they were picked from.
       *
       * The window is seven days rolling from today, so it rarely lines up
       * with a season: with a season opening on 2027-01-01 the label read
       * "od 29.12. do 4.1." while the strip offered 1.1. to 4.1. It was
       * promising four days that do not exist.
       */}
      {visibleDays.length > 0 && (
        <div className="rc-week-label">
          Rezervácie od{" "}
          <span className="rc-num">
            {format(new Date(visibleDays[0].date), "d.M.")}
          </span>{" "}
          do{" "}
          <span className="rc-num">
            {format(new Date(visibleDays[visibleDays.length - 1].date), "d.M.")}
          </span>
        </div>
      )}
      <div className="rc-week">
        <button
          type="button"
          className="rc-icon-btn"
          onClick={onPreviousWeek}
          /*
           * Back is dead on the first page, lit on any later one: the
           * window's first day is the anchor on page one and seven days
           * further out on each page after it.
           *
           * Compared against the anchor rather than today, because they are
           * not the same date while a season is still to open — and against
           * today this arrow would have been lit on page one with a handler
           * that refuses to go anywhere, which is a button that lies.
           */
          disabled={weekIso <= anchor}
          aria-label="Predchádzajúci týždeň"
        >
          ‹
        </button>
        <div className="rc-days" role="tablist" aria-label="Dni týždňa">
          {visibleDays.map((d) => {
            const on = d.date === dayIso;
            const count = d.date === today ? "dnes" : freeCount(slotsByDay.get(d.date) ?? []);
            const hasFree = d.date !== today && !!count;
            return (
              <button
                key={d.date}
                type="button"
                role="tab"
                aria-selected={on}
                className={"rc-day" + (on ? " on" : "") + (hasFree ? " has-free" : "")}
                onClick={() => {
                  setPickedDate(d.date);
                  setSheetOpen(false);
                }}
              >
                <b>{short(d.dayOfWeek[lang] ?? "")}</b>
                <span className="rc-d">{format(new Date(d.date), "d.M.")}</span>
                <span className="rc-n">{count || "plno"}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="rc-icon-btn"
          onClick={onNextWeek}
          disabled={nextWeekStart > forwardLimit}
          aria-label="Nasledujúci týždeň"
        >
          ›
        </button>
      </div>

      {!day ? (
        <p className="rc-empty">Nedostupný žiadny ďalší tréningový deň.</p>
      ) : (
        <div className={"rc-body" + (sheetOpen ? " sheet-open" : "")}>
          <div className="rc-gridwrap">
            <div
              className="rc-grid"
              style={{
                gridTemplateColumns: `104px repeat(${capacity}, minmax(140px, 1fr))`,
              }}
            >
              <span />
              {Array.from({ length: capacity }, (_, i) => {
                const line = i + 1;
                const closed = !!closedTrackFor(line, day.date);
                return (
                  <span
                    key={line}
                    className={"rc-colhead" + (viewer.isAdmin ? " admin" : "")}
                  >
                    <span>Trať {line}</span>
                    {viewer.isAdmin && (
                      <button
                        type="button"
                        className="rc-btn ghost sm track-toggle-button"
                        onClick={() =>
                          closed
                            ? actions.onOpenTrack(line, day.date)
                            : actions.onCloseTrack(line, day.date)
                        }
                      >
                        <i
                          className={closed ? "fa fa-unlock-alt" : "fa fa-lock"}
                          aria-hidden="true"
                        ></i>{" "}
                        {closed ? "Otvoriť" : "Zavrieť"}
                      </button>
                    )}
                  </span>
                );
              })}
              {sessions.map((session) => (
                <React.Fragment key={session.startTime}>
                  <span className="rc-time rc-num">
                    {session.startTime}–{session.endTime}
                  </span>
                  {daySlots
                    .filter((s) => s.session.startTime === session.startTime)
                    .map((s) => (
                      <SlotCard
                        key={s.key}
                        slot={s}
                        selected={s.key === selected?.key}
                        onSelect={select}
                        onReserve={reserve}
                        bookingNote={bookingNote}
                      />
                    ))}
                </React.Fragment>
              ))}
            </div>
            <div className="rc-legend" aria-label="Legenda">
              <span>
                <i className="rc-sw free"></i>voľné
              </span>
              <span>
                <i className="rc-sw booked"></i>rezervované
              </span>
              <span>
                <i className="rc-sw closed"></i>zatvorené
              </span>
            </div>
          </div>

          {selected && (
            <aside
              className="rc-side"
              aria-label="Vybraný blok"
              data-testid="slot-detail"
            >
              <span className="rc-grab" aria-hidden="true"></span>
              <button
                type="button"
                className="rc-sheet-x"
                onClick={() => setSheetOpen(false)}
                aria-label="Zavrieť detail"
              >
                ×
              </button>
              <SlotDetail
                slot={selected}
                dayLabel={dayTitle}
                viewer={viewer}
                cutoffs={cutoffs}
                actions={actions}
              />
            </aside>
          )}
          <div
            className="rc-sheet-back"
            onClick={() => setSheetOpen(false)}
            aria-hidden="true"
          ></div>
        </div>
      )}
    </section>
  );
};

export default React.memo(CalendarWeek);
