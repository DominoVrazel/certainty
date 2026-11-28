import React, { useState } from "react";
import type { SlotState } from "./slotState";
import { plural } from "./slotState";

interface SlotCardProps {
  slot: SlotState;
  selected: boolean;
  onSelect: (slot: SlotState) => void;
  onReserve: (slot: SlotState) => void;
  /** Bookable blocks say so in the card; past the deadline, why not. */
  bookingNote: string;
}

/**
 * One block on one track, as a card in the day grid.
 *
 * A summary only: the card selects, and the panel beside the grid (a sheet
 * from the bottom on a phone) carries the details and every action except
 * the one a free block is there for — reserving it.
 */
const SlotCard: React.FC<SlotCardProps> = ({
  slot,
  selected,
  onSelect,
  onReserve,
  bookingNote,
}) => {
  const [clubsOpen, setClubsOpen] = useState(false);

  const select = () => onSelect(slot);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select();
    }
  };

  let cls = "rc-cell";
  let label = "";
  if (slot.kind === "free") {
    cls += " free" + (slot.bookingOpen ? "" : " late");
    label = slot.bookingOpen ? "Voľný blok" : "Voľný blok, už sa nedá rezervovať";
  } else if (slot.kind === "closed") {
    cls += " closed";
    label = "Zatvorené, " + slot.reason;
  } else {
    cls += (slot.isParticipant ? " mine" : "") + (slot.racersFree === 0 ? " full" : "");
    label = `${slot.training.discipline ?? "Tréning"}, ${slot.participants
      .map(([, p]) => p.sportClub)
      .join(", ")}`;
  }
  if (selected) cls += " sel";

  return (
    <div
      className={cls}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={label}
      onClick={select}
      onKeyDown={onKey}
      data-testid="slot-card"
    >
      <span className="rc-trk">Trať {slot.lineNumber}</span>

      {slot.kind === "free" && (
        <>
          <span className="rc-lbl">
            {slot.bookingOpen ? "Voľné" : "Voľné, už sa nedá rezervovať"}
          </span>
          {!slot.bookingOpen && <span className="rc-meta">{bookingNote}</span>}
          {slot.mayReserve && (
            <button
              type="button"
              className="rc-cta"
              onClick={() => onReserve(slot)}
            >
              Rezervovať
            </button>
          )}
        </>
      )}

      {slot.kind === "closed" && (
        <>
          <span className="rc-disc">Zatvorené</span>
          <span className="rc-meta">{slot.reason || "Blok je uzavretý"}</span>
        </>
      )}

      {slot.kind === "booked" && <BookedSummary slot={slot} clubsOpen={clubsOpen} setClubsOpen={setClubsOpen} />}
    </div>
  );
};

const BookedSummary: React.FC<{
  slot: Extract<SlotState, { kind: "booked" }>;
  clubsOpen: boolean;
  setClubsOpen: (open: boolean) => void;
}> = ({ slot, clubsOpen, setClubsOpen }) => {
  const t = slot.training;
  const clubs = slot.participants.map(([uid, p]) => (
    <span className="rc-crow" key={uid}>
      <span className="rc-one">
        <b>Klub:</b> {p.sportClub}
      </span>
      <span>
        <b>Pretekárov:</b> <span className="rc-num">{p.racers}</span>
      </span>
    </span>
  ));
  const n = slot.participants.length;

  return (
    <>
      {slot.isParticipant && <span className="rc-tag mine">Môj tréning</span>}
      <span className="rc-hd">
        <span className="rc-disc">{t.discipline || "Tréning"}</span>
        <span className="rc-cap">
          {slot.racersFree > 0 ? (
            <>
              <b>VOĽNÝCH:</b>{" "}
              <span className="rc-num">
                {slot.racersFree} / {slot.capacity}
              </span>
            </>
          ) : (
            <b>OBSADENÉ</b>
          )}
        </span>
      </span>
      <span className="rc-hd sub">
        <span className="rc-meta">{t.category}</span>
        {/*
          Only what somebody decided. A booking waiting for the resort says so;
          one the resort confirmed by hand says so too. An automatic
          confirmation decided nothing, so it is not announced on every card.
        */}
        {t.status !== "confirmed" ? (
          <span className="rc-st wait">Čaká na potvrdenie</span>
        ) : t.confirmedBy === "resort" ? (
          <span className="rc-st ok">
            <i className="fa fa-check" aria-hidden="true"></i> Potvrdené
          </span>
        ) : null}
      </span>
      {n === 1 && <span className="rc-clubs">{clubs}</span>}
      {n > 1 && (
        <>
          <button
            type="button"
            className={"rc-clubs-toggle" + (clubsOpen ? " open" : "")}
            aria-expanded={clubsOpen}
            onClick={(e) => {
              // Opening the list should not also move the selection.
              e.stopPropagation();
              setClubsOpen(!clubsOpen);
            }}
          >
            <i className="fa fa-caret-down" aria-hidden="true"></i>
            <b>
              {clubsOpen ? "SKRYŤ KLUBY" : "ZOBRAZIŤ KLUBY"} ({n})
            </b>
          </button>
          {clubsOpen && <span className="rc-clubs in-drop">{clubs}</span>}
        </>
      )}
    </>
  );
};

export function freeCount(slots: SlotState[]) {
  const n = slots.filter((s) => s.kind === "free" && s.bookingOpen).length;
  return n ? `${n} ${plural(n, "voľný", "voľné", "voľných")}` : "";
}

export default React.memo(SlotCard);
