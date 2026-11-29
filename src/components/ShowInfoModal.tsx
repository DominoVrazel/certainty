import React, { useState } from "react";
import Modal from "./Modal";
import whatsapp_skupina_QR from "../assets/images/whatsapp_skupina_QR.png";
import { describeCutoff, type ResortCutoffs } from "../services/policy";

interface ShowInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The resort's contact address, from Nastavenia strediska. */
  contactEmail?: string;
  /** The resort's own deadlines, so the guide cannot contradict the calendar. */
  cutoffs: ResortCutoffs;
}

type Tab = "booking" | "changes" | "contact";

const TABS: { id: Tab; label: string }[] = [
  { id: "booking", label: "Rezervácia" },
  { id: "changes", label: "Úprava a zrušenie" },
  { id: "contact", label: "Kontakt" },
];

/**
 * "Návod ako postupovať" — three tabs of text.
 *
 * It used to be nine cropped screenshots of an interface that no longer
 * exists, captioned with button names the redesign renamed. A screenshot of a
 * screen is the one kind of documentation that cannot be kept true by the
 * compiler, and this one had already drifted.
 *
 * The deadlines come from `describeCutoff`, the same call the calendar and the
 * slot detail make. A guide that says "deň vopred" while the resort set 120
 * minutes is the screen and the database disagreeing about what is allowed —
 * in prose, where nothing would catch it.
 */
const ShowInfoModal: React.FC<ShowInfoModalProps> = ({
  isOpen,
  onClose,
  contactEmail,
  cutoffs,
}) => {
  const [tab, setTab] = useState<Tab>("booking");

  return (
    <Modal show={isOpen} onClose={onClose}>
      <div className="help-modal">
        <h2 className="help-title">Návod ako postupovať</h2>

        <div className="help-tabs" role="tablist" aria-label="Návod">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`help-tab${tab === id ? " is-active" : ""}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="help-body" role="tabpanel">
          {tab === "booking" && (
            <>
              <ol className="help-steps">
                <li>Vyberte zjazdovku a deň.</li>
                <li>
                  Kliknite na voľný blok a potom na <b>Rezervovať</b>.
                </li>
                <li>
                  Vyplňte počet pretekárov, trénerov a lístkov. Ak na tréningu
                  ešte zostane miesto, iný klub sa k nemu môže pridať.
                </li>
              </ol>
              <p className="help-hint">
                Rezervovať sa dá najneskôr {describeCutoff(cutoffs, "booking")}.
              </p>
            </>
          )}

          {tab === "changes" && (
            <>
              <p>
                Kliknite na svoj tréning. V jeho detaile ho upravíte alebo
                zrušíte. Ak sú na tréningu aj iné kluby, len sa z neho
                odhlásite a tréning im zostane.
              </p>
              <p className="help-hint">
                Meniť a rušiť sa dá najneskôr {describeCutoff(cutoffs, "change")}.
                Rezerváciu, ktorú potvrdilo stredisko, už meníte cez stredisko.
              </p>
            </>
          )}

          {tab === "contact" && (
            <>
              {contactEmail && (
                <p>
                  Otázky posielajte na{" "}
                  <a href={`mailto:${contactEmail}`}>
                    <b>{contactEmail}</b>
                  </a>
                  .
                </p>
              )}
              <p>Najaktuálnejšie informácie sú vo WhatsApp skupine strediska.</p>
              <img
                src={whatsapp_skupina_QR}
                alt="QR kód WhatsApp skupiny strediska"
                className="help-qr"
              />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default ShowInfoModal;
