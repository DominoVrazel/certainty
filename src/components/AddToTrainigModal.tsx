import React, { useState, useEffect } from "react";
import Modal from "./Modal";

interface ReservationModalProps {
  date: string;
  session: { startTime: string; endTime: string };
  onClose: () => void;
  onSubmit: (formData: any) => void;
  course: string;
  isExistingReservation?: boolean; // New prop to indicate if it's an existing reservation
  existingDetails?: any; // Add this prop to pass existing reservation details
  /** Whether to ask for tickets — see ReservationModal. */
  askTickets?: boolean;
}

const ReservationModal: React.FC<ReservationModalProps> = ({
  date,
  session,
  onClose,
  onSubmit,
  course,
  isExistingReservation = false, // Default to false if not provided
  existingDetails = {},
  askTickets = true,
}) => {
  const [racers, setRacers] = useState<number>(1);
  const [coaches, setCoaches] = useState<number>(0);
  /**
   * Tickets, the same as when booking a free block.
   *
   * A club joining somebody else's training needs lift tickets for its own
   * racers just as much, and the promo code it is mailed is one per ticket.
   * This form did not ask — and the page asked for a code anyway, so a club
   * that ordered nothing was sent one.
   */
  const [tickets, setTickets] = useState<number>(0);
  const [discipline, setDiscipline] = useState<string>("Slalom"); // Default discipline
  const [category, setCategory] = useState<string>("Žiaci");
  useEffect(() => {
    // Populate form fields with existing reservation details if applicable
    if (isExistingReservation && existingDetails) {
      setRacers(existingDetails.racers || 1); // Set to existing racers count
      setDiscipline(existingDetails.discipline || "Slalom"); // Set to existing discipline
      setCategory(existingDetails.category || "Žiaci"); // Set to existing category
    }
  }, [isExistingReservation, existingDetails]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // `coaches` too: it was collected by the field below and then dropped
    // here, so the training's coach count never moved when a club joined.
    onSubmit({ racers, coaches, tickets, discipline, course, category });
    onClose(); // Close the modal after submission
  };

  return (
    <Modal show={true} onClose={onClose}>
      <div className="reservation-modal">
        {isExistingReservation ? (
          <div>
            <h2 className="heading">Existujúca rezervácia:</h2>
            <br></br>
            <p>
              Rezervoval:
              {` ${existingDetails.user.firstName} ${existingDetails.user.secondName}`}
            </p>
            <p>Počet pretekárov: {existingDetails.racers || "N/A"}</p>
            <p>Disciplína: {existingDetails.discipline || "N/A"}</p>
            <p>Status rezervácie: {existingDetails.status || "N/A"}</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <h2 className="heading">Pridať sa na tréning</h2>
            <br></br>
            <p>Dátum: {date}</p>
            <p>
              Čas: {session.startTime} - {session.endTime}
            </p>
            {/* Number of racers input */}
            <div className="form-group">
              <label htmlFor="racers">Počet pretekárov:</label>
              <input
                className="form-control"
                id="racers"
                type="number"
                value={racers}
                min={1}
                onChange={(e) => setRacers(parseInt(e.target.value))}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="coaches">Počet trénerov:</label>
              <input
                className="form-control"
                id="coaches"
                type="number"
                value={coaches}
                min={0}
                onChange={(e) => setCoaches(parseInt(e.target.value) || 0)}
              />
            </div>
            {askTickets && (
              <div className="form-group">
                <label htmlFor="tickets">Množstvo tréningových lístkov:</label>
                <span
                  className="info-icon"
                  data-tooltip="Ak máte sezónne lístky zadajte množstvo 0."
                >
                  <i className="fas fa-info-circle"></i>
                </span>
                <input
                  className="form-control"
                  id="tickets"
                  type="number"
                  value={tickets}
                  min={0}
                  onChange={(e) => setTickets(parseInt(e.target.value) || 0)}
                  required
                />
              </div>
            )}
            <button className="RegButton" type="submit">
              Rezervovať
            </button>
          </form>
        )}
      </div>
    </Modal>
  );
};

export default ReservationModal;
