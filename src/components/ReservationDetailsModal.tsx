import React from "react";
import Modal from "./Modal";
import { format } from "date-fns";
import type { Training } from "../services/trainings";

interface ReservationDetailsModalProps {
  training: Training;
  /** Kept for callers that still pass it; the panel shows free space now. */
  individualLineCapacity?: number;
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
const ReservationDetailsModal: React.FC<ReservationDetailsModalProps> = ({
  training,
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
