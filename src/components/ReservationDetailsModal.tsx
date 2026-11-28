import React from "react";
import Modal from "./Modal";
import { format } from "date-fns";
import type { Training } from "../services/trainings";

interface ReservationDetailsModalProps {
  training: Training;
  /** Capacity of one track, for "Pretekárov spolu {n} z {cap}" in the full view. */
  individualLineCapacity?: number;
  /**
   * Everything about the booking. The admin's season week opens it with no
   * panel beside it; the calendar opens the short version, because its panel
   * already shows the rest.
   */
  full?: boolean;
  onClose: () => void;
}

/**
 * The few facts about a booking the calendar's detail panel does not show.
 *
 * It used to repeat the whole booking — category, discipline, track, free
 * places, the clubs, the date and time — all of which now sit in the panel the
 * button is in. What is left is who made it, when, how it came to be
 * confirmed, and the totals across clubs.
 */
const DAYS = ["Nedeľa", "Pondelok", "Utorok", "Streda", "Štvrtok", "Piatok", "Sobota"];

const ReservationDetailsModal: React.FC<ReservationDetailsModalProps> = ({
  training,
  individualLineCapacity,
  full,
  onClose,
}) => {
  const participants = Object.values(training.participants ?? {});
  const owner = participants.find((p) => p.role === "owner") ?? participants[0];

  const status =
    training.status !== "confirmed"
      ? "Čaká na potvrdenie strediskom"
      : training.confirmedBy === "resort"
      ? "Potvrdená strediskom"
      : "Potvrdená automaticky";

  if (full) {
    return (
      <Modal show={true} onClose={onClose}>
        <div className="reservation-details-modal">
          <h2 className="heading">Detail rezervácie</h2>
          <dl className="rd-kv">
            <dt>Deň</dt>
            <dd>
              {DAYS[new Date(training.date).getDay()]} {formatDate(training.date)}
            </dd>
            <dt>Čas</dt>
            <dd className="rc-num">
              {training.session.startTime}–{training.session.endTime}
            </dd>
            <dt>Trať</dt>
            <dd>{training.lineNumber}</dd>
            <dt>Disciplína</dt>
            <dd>{training.discipline || "—"}</dd>
            <dt>Kategória</dt>
            <dd>{training.category || "—"}</dd>
            <dt>Stav</dt>
            <dd>{status}</dd>
            <dt>Pretekárov spolu</dt>
            <dd>
              {training.racersTotal}
              {individualLineCapacity ? ` z ${individualLineCapacity}` : ""}
            </dd>
            <dt>Vytvoril</dt>
            <dd>
              {owner?.firstName} {owner?.secondName}
              <small>{formatTimestamp(training.createdAt)}</small>
            </dd>
            <dt>Poznámka</dt>
            <dd style={{ whiteSpace: "pre-line" }}>{training.note || "Bez poznámky"}</dd>
            <dt>Prihlásené kluby</dt>
            <dd>
              {participants.map((p, i) => (
                <div key={i} className="rd-club">
                  <span>
                    {p.sportClub}
                    {p.tel_number ? ` · ${p.tel_number}` : ""}
                  </span>
                  <span className="rc-num">{p.racers}</span>
                </div>
              ))}
            </dd>
          </dl>
        </div>
      </Modal>
    );
  }

  return (
    <Modal show={true} onClose={onClose}>
      <div className="reservation-details-modal">
        <h2 className="heading">Detail rezervácie</h2>
        <p className="rd-sub">
          {training.discipline || "Tréning"} · {formatDate(training.date)} ·{" "}
          {training.session.startTime}–{training.session.endTime} · trať{" "}
          {training.lineNumber}
        </p>
        <dl className="rd-kv">
          <dt>Rezervoval/a</dt>
          <dd>
            {owner?.firstName} {owner?.secondName}
            {owner?.sportClub && <small>{owner.sportClub}</small>}
          </dd>
          <dt>Vytvorená</dt>
          <dd>{formatTimestamp(training.createdAt)}</dd>
          <dt>Stav</dt>
          <dd>{status}</dd>
          <dt>Spolu</dt>
          <dd>
            {training.racersTotal} pretekárov · {training.coachesTotal ?? 0} trénerov ·{" "}
            {participants.length}{" "}
            {participants.length === 1 ? "klub" : participants.length < 5 ? "kluby" : "klubov"}
          </dd>
        </dl>
      </div>
    </Modal>
  );
};

function formatTimestamp(timestamp: any) {
  if (!timestamp) return "—";
  const date =
    timestamp instanceof Object && "seconds" in timestamp
      ? new Date(timestamp.seconds * 1000)
      : new Date(timestamp);
  return `${format(date, "d.M.yyyy")} o ${format(date, "HH:mm")}`;
}

function formatDate(date: string) {
  return format(new Date(date), "d.M.yyyy");
}

export default ReservationDetailsModal;
