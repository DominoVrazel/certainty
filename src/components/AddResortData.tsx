import React, { useState } from "react";
import { collection, doc, setDoc } from "firebase/firestore";
import { db } from "../services/FirebaseService";
import { AUTO_CONFIRM_FIELD } from "../services/resorts";

interface AddResortDataProps {
  onUpdate: () => void;
}

const validateEmail = (email: string) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

/**
 * The superadministrator's form for a new resort: a name and the address the
 * booking notices go to. One panel, the right half of the Strediská grid.
 */
// `onUpdate` stays in the props for the parent; the page still reloads after
// a resort is added, because the header menu reads the resort list once.
const AddResortData: React.FC<AddResortDataProps> = () => {
  const [resortName, setResortName] = useState("");
  const [resortEmail, setResortEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addResortToDatabase = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!resortName.trim()) {
      setError("Zadajte názov strediska.");
      return;
    }

    if (!validateEmail(resortEmail)) {
      setError("E-mail administrátora nie je platný.");
      return;
    }

    setLoading(true);
    try {
      const resortDocRef = doc(
        collection(db, "resorts"),
        resortName.replace(/[^a-zA-Z0-9]/g, "_")
      );
      await setDoc(resortDocRef, {
        name: resortName,
        email: resortEmail,
        // Written out rather than left to the reader's default, so the
        // setting is visible in the console and can be flipped either way.
        [AUTO_CONFIRM_FIELD]: true,
      });

      window.location.reload();
    } catch (err) {
      console.error("Chyba pri pridávaní strediska do databázy: ", err);
      setError("Stredisko sa nepodarilo pridať.");
      setLoading(false);
    }
  };

  return (
    <div className="ad-panel">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Pridať stredisko</h2>
          <p className="ad-panel-sub">Automatické potvrdzovanie bude zapnuté</p>
        </div>
      </div>
      <form
        // add-resort-form is the handle the role tests look for. AdminPage.css
        // pads it in vw, so the panel's own spacing is restated inline.
        className="ad-panel-body add-resort-form"
        style={{ padding: 18, margin: 0 }}
        onSubmit={addResortToDatabase}
        noValidate
      >
        <label className="ad-field">
          <span>Názov strediska</span>
          <input
            type="text"
            className="ad-input"
            value={resortName}
            onChange={(e) => setResortName(e.target.value)}
            placeholder="napr. Kubínska hoľa"
          />
        </label>
        {/* A div, not a label, so the hint below can be a paragraph and
            stays out of the field's accessible name. */}
        <div className="ad-field">
          <span>
            <label
              htmlFor="add-resort-email"
              style={{ margin: 0, font: "inherit" }}
            >
              E-mail administrátora
            </label>
          </span>
          <input
            id="add-resort-email"
            type="email"
            className="ad-input"
            value={resortEmail}
            onChange={(e) => setResortEmail(e.target.value)}
            placeholder="skola@stredisko.sk"
            aria-describedby="add-resort-email-hint"
          />
          <p className="ad-hint" id="add-resort-email-hint">
            Sem chodia upozornenia na nové rezervácie.
          </p>
        </div>
        {error && (
          <p className="ad-msg-err" role="alert">
            {error}
          </p>
        )}
        <div className="ad-row">
          <button type="submit" className="ad-btn" disabled={loading}>
            {loading ? "Pridávam…" : "Pridať stredisko"}
          </button>
        </div>
      </form>
    </div>
  );
};

export default AddResortData;
