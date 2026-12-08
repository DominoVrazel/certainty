import React from "react";
import { cancelLabel, plural, type SlotState } from "./slotState";
import type { CalendarActions, Viewer } from "../../types/calendar";
import { describeCutoff, type ResortCutoffs } from "../../services/policy";
import { notifyError } from "../../services/toast";

interface SlotDetailProps {
  slot: SlotState;
  /** "Piatok 27.11." */
  dayLabel: string;
  viewer: Viewer;
  cutoffs: ResortCutoffs;
  actions: CalendarActions;
}

/**
 * The selected block: what it is, who is on it, and every action on it.
 *
 * The conditions come from `slotState`, the same object the card was drawn
 * from, so the card and the panel cannot disagree about what is allowed.
 */
const SlotDetail: React.FC<SlotDetailProps> = ({
  slot,
  dayLabel,
  viewer,
  cutoffs,
  actions,
}) => {
  const time = `${slot.session.startTime}–${slot.session.endTime}`;
  const sub = (
    <div className="rc-sub">
      {dayLabel} · <span className="rc-num">{time}</span> · trať {slot.lineNumber}
    </div>
  );

  if (slot.kind === "free") {
    return (
      <>
        <div>
          <h3>Voľný blok</h3>
          {sub}
        </div>
        <p className="rc-p">
          Na tejto trati je v tomto čase voľno. Rezervujete celú trať pre svoj
          klub, ďalšie kluby sa môžu pridať do naplnenia kapacity.
        </p>
        {slot.mayReserve ? (
          <button
            type="button"
            className="rc-btn go"
            onClick={() => actions.onReserve(slot.date, slot.session, slot.lineNumber)}
          >
            Rezervovať
          </button>
        ) : (
          <p className="rc-note">
            Rezervovať sa dá najneskôr {describeCutoff(cutoffs, "booking")} —
            na tento blok už nie.
          </p>
        )}
        {viewer.isAdmin && (
          <button
            type="button"
            className="rc-btn ghost rc-block"
            onClick={() => actions.onCloseTrack(slot.lineNumber, slot.date)}
          >
            <i className="fa fa-lock" aria-hidden="true"></i> Zavrieť tento blok
          </button>
        )}
      </>
    );
  }

  if (slot.kind === "closed") {
    return (
      <>
        <div>
          <h3>Zatvorené</h3>
          {sub}
        </div>
        <dl className="rc-kv">
          <dt>Dôvod uzávierky</dt>
          <dd>{slot.reason || "Neuvedený"}</dd>
        </dl>
        {viewer.isAdmin && (
          <button
            type="button"
            className="rc-btn ghost rc-block"
            onClick={() =>
              slot.wholeTrack
                ? actions.onOpenTrack(slot.lineNumber, slot.date)
                : actions.onOpenBlock(slot.lineNumber, slot.date, slot.session.startTime)
            }
          >
            <i className="fa fa-unlock-alt" aria-hidden="true"></i>{" "}
            {slot.wholeTrack ? "Otvoriť trať na celý deň" : "Otvoriť tento blok"}
          </button>
        )}
      </>
    );
  }

  const t = slot.training;
  const status =
    t.status !== "confirmed"
      ? { cls: "wait", text: "Čaká na potvrdenie" }
      : t.confirmedBy === "resort"
      ? { cls: "ok", text: "Potvrdené strediskom" }
      : null;

  return (
    <>
      <div>
        <h3>{t.discipline || "Tréning"}</h3>
        {sub}
      </div>
      {(slot.isParticipant || status) && (
        <div className="rc-tags">
          {slot.isParticipant && <span className="rc-tag mine">Môj tréning</span>}
          {status && <span className={"rc-tag " + status.cls}>{status.text}</span>}
        </div>
      )}
      <dl className="rc-kv">
        <dt>Kategória</dt>
        <dd>{t.category || "—"}</dd>
        <dt>Voľných miest</dt>
        <dd className="rc-num">
          {slot.racersFree} z {slot.capacity}
        </dd>
        <dt>Trénerov</dt>
        <dd className="rc-num">{t.coachesTotal ?? 0}</dd>
        <dt>Poznámka</dt>
        <dd>{t.note || "Bez poznámky"}</dd>
      </dl>

      <div className="rc-clublist" data-testid="slot-clubs">
        {slot.participants.map(([uid, p]) => (
          <div className="rc-club" key={uid}>
            <div className="rc-club-row">
              <b>{p.sportClub}</b>
              <span className="rc-num">
                {p.racers} pret. ·{" "}
                {p.coaches ?? 0}{" "}
                {plural(p.coaches ?? 0, "tréner", "tréneri", "trénerov")}
              </span>
            </div>
            {p.tel_number && <div className="rc-muted rc-num">{p.tel_number}</div>}
          </div>
        ))}
      </div>

      {slot.clubLocked && slot.isParticipant && (
        <p className="rc-note" data-testid="locked-note">
          Rezerváciu potvrdilo stredisko. Zmeny a zrušenie už riešte s ním.
        </p>
      )}
      {slot.closedToClub && !slot.clubLocked && (
        <p className="rc-note" data-testid="cutoff-note">
          Zmeny sú uzavreté. Rezerváciu bolo možné meniť a rušiť najneskôr{" "}
          {describeCutoff(cutoffs, "change")}. Potrebujete ešte niečo zmeniť?
          Ozvite sa stredisku.
        </p>
      )}

      <div className="rc-actions">
        {slot.canJoin && (
          <button
            type="button"
            className="rc-btn brand add-to-training-button"
            onClick={() => {
              if (!viewer.isLoggedIn) {
                notifyError("Musíte sa najprv prihlásiť.");
                return;
              }
              /*
               * Every club already on the training, not just the one that
               * booked it. The mail says who you are joining, and with two
               * clubs on a training it named the owner alone.
               */
              actions.onJoinTraining(
                slot.date,
                slot.session,
                slot.lineNumber,
                [
                  ...new Set(
                    slot.participants
                      .map(([, p]) => (p.sportClub ?? "").trim())
                      .filter(Boolean)
                  ),
                ].join(",")
              );
            }}
          >
            Pridať sa na tréning
          </button>
        )}
        {slot.canConfirm && (
          <button
            type="button"
            className="rc-btn ok accept-training-button"
            onClick={() => actions.onConfirm(t)}
          >
            <i className="fa fa-check" aria-hidden="true"></i> Potvrdiť rezerváciu
          </button>
        )}
        {slot.canUnconfirm && (
          <button
            type="button"
            className="rc-btn ghost rc-block"
            onClick={() => actions.onUnconfirm(t)}
          >
            <i className="fa fa-undo" aria-hidden="true"></i> Zrušiť potvrdenie
          </button>
        )}
        {slot.mayEditNow && (
          <button
            type="button"
            className="rc-btn ghost rc-block handler-edit"
            onClick={() => actions.onEdit(t)}
          >
            <i className="fas fa-pen" aria-hidden="true"></i>{" "}
            {slot.isOwner || viewer.isAdmin ? "Upraviť rezerváciu" : "Upraviť svoju účasť"}
          </button>
        )}
        {slot.canMove && (
          <button
            type="button"
            className="rc-btn ghost rc-block"
            onClick={() => actions.onMove(t)}
          >
            <i className="fa fa-arrows-alt" aria-hidden="true"></i> Presunúť
          </button>
        )}
        <button
          type="button"
          className="rc-btn ghost rc-block detail-button"
          onClick={() => actions.onShowDetails(t)}
        >
          <i className="fa fa-info-circle" aria-hidden="true"></i> Detail
        </button>
        {slot.mayCancelNow && (
          <button
            type="button"
            className="rc-btn ghost rc-block danger handler-delete"
            onClick={() => actions.onLeaveOrCancel(t)}
          >
            <i className="fas fa-trash-alt" aria-hidden="true"></i> {cancelLabel(slot)}
          </button>
        )}
      </div>
    </>
  );
};

export default React.memo(SlotDetail);
