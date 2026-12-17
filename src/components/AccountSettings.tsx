import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../services/FirebaseService";
import { User } from "../App";
import "../AccountSettings.css";
import LoadingAnimation, { LoaderState } from "./LoadingAnimation";
import { normalizePhone } from "../services/phone";
import { cleanText, FIELD_ORDER, normalizeZsl, profileProblems } from "../services/registration";
import PhoneField from "./PhoneField";

interface AccountSettingsProps {
  user: User | null;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
}

const AccountSettings: React.FC<AccountSettingsProps> = ({ user, setUser }) => {
  const [formData, setFormData] = useState<User>({
    firstName: "",
    secondName: "",
    tel_number: "",
    sportClub: "",
    ZSL_code: "",
    isAdmin: false,
  });
  const [verifyLoadingState, setVerifyLoadingState] = useState(
    LoaderState.Loading
  );

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  // Back to wherever they came from — the calendar, or the admin screen. A
  // page opened straight from a link has nowhere to go back to in the app, so
  // that one goes to the start page instead of out of the site.
  const goBack = () => (location.key === "default" ? navigate("/") : navigate(-1));
  const backButton = (
    <button type="button" className="acc-back" onClick={goBack}>
      <i className="fas fa-arrow-left" aria-hidden="true"></i> Späť
    </button>
  );
  const [saving, setSaving] = useState(false);
  const email = (formData as User & { email?: string }).email;

  useEffect(() => {
    const fetchUserData = async () => {
      const userId = localStorage.getItem("userId"); // Assuming user ID is stored in localStorage

      if (userId) {
        const userDocRef = doc(db, "users", userId);
        const userDoc = await getDoc(userDocRef);

        if (userDoc.exists()) {
          const userData = userDoc.data() as User;
          setUser(userData);
          setFormData(userData);
        } else {
          console.error("No such user!");
        }
      } else {
        console.error("User ID is not available in localStorage.");
      }

      setVerifyLoadingState(LoaderState.Finished);
    };

    fetchUserData();
  }, [setUser]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData({
      ...formData,
      [name]: value,
    });
    setSaved(false);
  };

  //   const handleUpdate = (updatedData: User) => {
  //     setUser(updatedData);
  //     localStorage.setItem("userFirstName", updatedData.firstName);
  //     localStorage.setItem("userSecondName", updatedData.secondName);
  //     localStorage.setItem("userTelNumber", updatedData.tel_number);
  //     localStorage.setItem("userSportClub", updatedData.sportClub);
  //     localStorage.setItem("userZSL_code", updatedData.ZSL_code);
  //   };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // The same rules as registration (services/registration.ts), so the
    // profile cannot be saved into a shape it could not be created in.
    const problems = profileProblems({
      first_name: formData.firstName,
      second_name: formData.secondName,
      sport_club: formData.sportClub,
      tel_number: formData.tel_number,
      ZSL_code: formData.ZSL_code ?? "",
    });
    const first = FIELD_ORDER.find((f) => problems[f]);
    if (first) {
      setErrorMessage(problems[first] ?? null);
      return;
    }
    const updated = {
      ...formData,
      firstName: cleanText(formData.firstName),
      secondName: cleanText(formData.secondName),
      sportClub: cleanText(formData.sportClub),
      tel_number: normalizePhone(formData.tel_number),
      ZSL_code: normalizeZsl(formData.ZSL_code),
    };

    const userId = localStorage.getItem("userId");

    if (userId) {
      const userDocRef = doc(db, "users", userId);
      setSaving(true);
      try {
        await updateDoc(userDocRef, { ...updated });
        setUser(updated); // Update state in App component
        setFormData(updated);
        localStorage.setItem("userFirstName", updated.firstName);
        localStorage.setItem("userSecondName", updated.secondName);
        localStorage.setItem("userSportClub", updated.sportClub);
        localStorage.setItem("userZSL_code", updated.ZSL_code);
        setErrorMessage(null);
        setSaved(true);
      } catch (error) {
        console.error("Error updating account settings: ", error);
        setErrorMessage("Údaje sa nepodarilo uložiť. Skúste to znova.");
      } finally {
        setSaving(false);
      }
    } else {
      console.error("User ID is not available in localStorage.");
      setErrorMessage("Nie ste prihlásený. Prihláste sa a skúste to znova.");
    }
  };

  if (!user) {
    return (
      <div className="acc-page">
        <div className="acc-top">{backButton}</div>
        <div className="acc-card">
          <h1>Nastavenia účtu</h1>
          <p className="acc-intro">Na zmenu údajov sa najprv prihláste.</p>
        </div>
      </div>
    );
  }

  if (verifyLoadingState === LoaderState.Loading) {
    return (
      <div className="loading-animation-container">
        <LoadingAnimation state={verifyLoadingState} />
      </div>
    );
  }

  return (
    <div className="acc-page">
      <div className="acc-top">{backButton}</div>
      <div className="acc-card">
        <h1>Nastavenia účtu</h1>
        <p className="acc-intro">
          Údaje, pod ktorými rezervujete a ktoré stredisko vidí pri vašich
          rezerváciách.
        </p>
        {email && (
          <p className="acc-email">
            <i className="fas fa-envelope" aria-hidden="true"></i> {email}
          </p>
        )}

        <form className="acc-form" onSubmit={handleSubmit} noValidate>
          <div className="acc-row">
            <label className="acc-field">
              <span>Meno</span>
              <input
                type="text"
                name="firstName"
                autoComplete="given-name"
                value={formData.firstName}
                onChange={handleInputChange}
              />
            </label>
            <label className="acc-field">
              <span>Priezvisko</span>
              <input
                type="text"
                name="secondName"
                autoComplete="family-name"
                value={formData.secondName}
                onChange={handleInputChange}
              />
            </label>
          </div>
          <div className="acc-field">
            <label htmlFor="acc-phone">Telefónne číslo</label>
            <PhoneField
              id="acc-phone"
              name="tel_number"
              value={formData.tel_number}
              onChange={(tel_number) => {
                setFormData({ ...formData, tel_number });
                setSaved(false);
              }}
            />
            <small>Vyberte krajinu, číslo napíšte bez predvoľby.</small>
          </div>
          <label className="acc-field">
            <span>Športový klub</span>
            <input
              type="text"
              name="sportClub"
              value={formData.sportClub}
              onChange={handleInputChange}
            />
          </label>
          <label className="acc-field">
            <span>
              ZSL číslo <em>nepovinné</em>
            </span>
            <input
              type="text"
              name="ZSL_code"
              inputMode="numeric"
              className="acc-num"
              value={formData.ZSL_code}
              onChange={handleInputChange}
            />
            <small>Pre klub 3 číslice, pre pretekára 6 číslic.</small>
          </label>

          {errorMessage && (
            <p className="acc-msg err" role="alert">
              {errorMessage}
            </p>
          )}
          {saved && (
            <p className="acc-msg ok" role="status">
              <i className="fas fa-check" aria-hidden="true"></i> Údaje sú uložené.
            </p>
          )}

          <button type="submit" className="acc-submit" disabled={saving}>
            {saving ? "Ukladám…" : "Uložiť zmeny"}
          </button>
        </form>
      </div>
    </div>
  );
};

export default AccountSettings;
