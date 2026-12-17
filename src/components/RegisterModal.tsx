import React, { useRef, useState } from "react";
import { registerUser } from "../services/FirebaseService";
import { httpsCallable } from "firebase/functions";
import { functions } from "../services/FirebaseService";
import { Link } from "react-router-dom";
import { PASSWORD_RULE } from "../services/password";
import {
  FIELD_ORDER,
  LIMITS,
  normalizeRegistration,
  registrationProblems,
  type RegistrationField,
  type RegistrationForm,
  type RegistrationProblems,
} from "../services/registration";
import { notifyWarn } from "../services/toast";
import PhoneField from "./PhoneField";

interface RegisterModalProps {
  setShowRegisterModal: (show: boolean) => void;
  setShowLoginModal: (show: boolean) => void;
}

/**
 * The verification token is created server-side. It used to be generated here
 * and written straight into `verify_user_sessions`, which meant that collection
 * had to be client-writable — and readable tokens let anyone verify, or take
 * over, any account.
 */
async function sendRegistrationEmail(email: string, firstName: string) {
  const startEmailVerification = httpsCallable<
    { email: string; userFirstName: string },
    { ok: boolean }
  >(functions, "startEmailVerification");

  await startEmailVerification({ email, userFirstName: firstName });
}

/** Where focus goes for a field's problem: the element with this id. */
const FIELD_ID: Record<RegistrationField, string> = {
  first_name: "nameInput",
  second_name: "surnameInput",
  email: "emailInput",
  password: "passwordInput",
  ConfirmPassword: "repeatPasswordInput",
  sport_club: "sportClubInput",
  tel_number: "telNumberInput",
  ZSL_code: "ZSLcodeInput",
  consent: "acceptCheckbox",
};

const EMPTY: RegistrationForm = {
  first_name: "",
  second_name: "",
  email: "",
  password: "",
  ConfirmPassword: "",
  sport_club: "",
  tel_number: "",
  ZSL_code: "",
  consent: false,
};

/**
 * Registration. Every field's rule is in `services/registration.ts`; this
 * shows the problems, each under its own field, all at once.
 *
 * `noValidate`: the browser's own checks (type="email") popped a bubble in
 * the browser's language beside the form's Slovak message — and since the
 * submit handler never ran, the message above was whatever the previous
 * attempt had left there.
 */
const RegisterModal: React.FC<RegisterModalProps> = ({
  setShowRegisterModal,
  setShowLoginModal,
}) => {
  const [form, setForm] = useState<RegistrationForm>(EMPTY);
  const [problems, setProblems] = useState<RegistrationProblems>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // A double click delivers both clicks to the same render, where the state
  // above still says "not submitting"; a ref is read as it is now.
  const submitting = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const update = <K extends RegistrationField>(key: K, value: RegistrationForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    // A field being corrected stops being red; the rest keep their message
    // until the next attempt.
    if (problems[key]) setProblems(({ [key]: _gone, ...rest }) => rest);
  };

  const onText = (e: React.ChangeEvent<HTMLInputElement>) =>
    update(e.target.name as RegistrationField, e.target.value);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (submitting.current) return;
    setErrorMessage(null);

    const found = registrationProblems(form);
    setProblems(found);
    const first = FIELD_ORDER.find((f) => found[f]);
    if (first) {
      setErrorMessage("Skontrolujte zvýraznené polia.");
      document.getElementById(FIELD_ID[first])?.focus();
      return;
    }

    submitting.current = true;
    setIsSubmitting(true);
    const clean = normalizeRegistration(form);

    try {
      const { success, message } = await registerUser(
        clean.first_name,
        clean.second_name,
        clean.email,
        clean.password,
        clean.password,
        clean.sport_club,
        clean.tel_number,
        clean.ZSL_code
      );

      if (!success) {
        setErrorMessage(message);
        submitting.current = false;
        setIsSubmitting(false);
        return;
      }

      setShowRegisterModal(false);
      setShowLoginModal(true);
      try {
        await sendRegistrationEmail(clean.email, clean.first_name);
      } catch (err) {
        console.error("Verification mail failed: ", err);
        notifyWarn(
          "Účet je vytvorený, ale overovací e-mail sa nepodarilo odoslať. Napíšte stredisku."
        );
      }
    } catch (error) {
      console.error("Error during registration: ", error);
      setErrorMessage("Registrácia sa nepodarila. Skúste to znova.");
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  /** The red border, the message under the field, and what ties them. */
  const invalid = (field: RegistrationField) =>
    problems[field]
      ? { "aria-invalid": true, "aria-describedby": `${FIELD_ID[field]}-error` }
      : {};
  const fieldClass = (field: RegistrationField) =>
    problems[field] ? "form-control field-invalid" : "form-control";
  const errorFor = (field: RegistrationField) =>
    problems[field] ? (
      <p className="field-error" id={`${FIELD_ID[field]}-error`}>
        {problems[field]}
      </p>
    ) : null;

  return (
    <>
      <div className="RegisterPage-body">
        <div className="regcontainer">
          <h2 className="heading">Registrácia</h2>

          <p className="register-info-req-fields">
            <span style={{ color: "red" }}>*</span> Pre povinné polia
          </p>
          <hr className="register-devider"></hr>
          {errorMessage && (
            <div className="error-message" role="alert">
              {errorMessage}
            </div>
          )}
          <form onSubmit={handleSubmit} noValidate>
            <div className="mb3">
              <label htmlFor="nameInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Krstné meno:
              </label>
              <input
                className={fieldClass("first_name")}
                type="text"
                name="first_name"
                id="nameInput"
                autoComplete="given-name"
                maxLength={LIMITS.name + 10}
                placeholder="Vaše krstné meno"
                value={form.first_name}
                onChange={onText}
                {...invalid("first_name")}
              />
              {errorFor("first_name")}
            </div>
            <div className="mb3">
              <label htmlFor="surnameInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Priezvisko:
              </label>
              <input
                className={fieldClass("second_name")}
                type="text"
                name="second_name"
                id="surnameInput"
                autoComplete="family-name"
                maxLength={LIMITS.name + 10}
                placeholder="Vaše priezvisko"
                value={form.second_name}
                onChange={onText}
                {...invalid("second_name")}
              />
              {errorFor("second_name")}
            </div>
            <div className="mb3">
              <label htmlFor="emailInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Email adresa:
              </label>
              <input
                className={fieldClass("email")}
                type="email"
                name="email"
                id="emailInput"
                autoComplete="email"
                inputMode="email"
                maxLength={LIMITS.email + 10}
                placeholder="Zadajte email"
                value={form.email}
                onChange={onText}
                {...invalid("email")}
              />
              {errorFor("email")}
            </div>
            <div className="mb3">
              <label htmlFor="passwordInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Heslo:
                <span className="info-icon" data-tooltip={PASSWORD_RULE}>
                  <i className="fas fa-info-circle"></i>
                </span>
              </label>
              <input
                className={fieldClass("password")}
                type="password"
                name="password"
                id="passwordInput"
                autoComplete="new-password"
                maxLength={LIMITS.password + 10}
                placeholder="Vaše heslo"
                value={form.password}
                onChange={onText}
                {...invalid("password")}
              />
              {errorFor("password")}
            </div>
            <div className="mb3">
              <label htmlFor="repeatPasswordInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Potvrdiť heslo:
              </label>
              <input
                className={fieldClass("ConfirmPassword")}
                type="password"
                name="ConfirmPassword"
                id="repeatPasswordInput"
                autoComplete="new-password"
                maxLength={LIMITS.password + 10}
                placeholder="Potvrďte heslo"
                value={form.ConfirmPassword}
                onChange={onText}
                {...invalid("ConfirmPassword")}
              />
              {errorFor("ConfirmPassword")}
            </div>
            <div className="mb3">
              <label htmlFor="sportClubInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Športový klub:
              </label>
              <input
                className={fieldClass("sport_club")}
                type="text"
                name="sport_club"
                id="sportClubInput"
                autoComplete="organization"
                maxLength={LIMITS.club + 10}
                placeholder="Váš športový klub"
                value={form.sport_club}
                onChange={onText}
                {...invalid("sport_club")}
              />
              {errorFor("sport_club")}
            </div>

            <div className="mb3">
              <label htmlFor="telNumberInput" className="form-label">
                <span style={{ color: "red" }}>*</span> Telefónne číslo:
                <span
                  className="info-icon"
                  data-tooltip="Vyberte krajinu a napíšte číslo bez predvoľby."
                >
                  <i className="fas fa-info-circle"></i>
                </span>
              </label>
              <PhoneField
                id="telNumberInput"
                name="tel_number"
                value={form.tel_number}
                onChange={(tel) => update("tel_number", tel)}
                invalid={!!problems.tel_number}
                describedBy={problems.tel_number ? "telNumberInput-error" : undefined}
              />
              {errorFor("tel_number")}
            </div>

            <div className="mb3">
              <label htmlFor="ZSLcodeInput" className="form-label">
                Registračné číslo ZSL:
                <span
                  className="info-icon"
                  data-tooltip="3 číslice pre klub, 6 číslic pre pretekára. Overenie a prístup k výhodám členstva vo ZSL."
                >
                  <i className="fas fa-info-circle"></i>
                </span>
              </label>
              <input
                className={fieldClass("ZSL_code")}
                type="text"
                name="ZSL_code"
                id="ZSLcodeInput"
                inputMode="numeric"
                maxLength={9}
                placeholder="ZSL číslo (NEPOVINNÝ ÚDAJ)"
                value={form.ZSL_code}
                onChange={onText}
                {...invalid("ZSL_code")}
              />
              {errorFor("ZSL_code")}
            </div>

            <div className="mb3">
              <div className={problems.consent ? "GDPR-checkbox field-invalid" : "GDPR-checkbox"}>
                <input
                  type="checkbox"
                  id="acceptCheckbox"
                  checked={form.consent}
                  onChange={(e) => update("consent", e.target.checked)}
                  {...invalid("consent")}
                />
                <label htmlFor="acceptCheckbox">
                  Zaškrtnutím tohto políčka súhlasím so spracovaním mojich
                  osobných údajov na účely rezervácie lyžiarskeho tréningu v
                  súlade s{" "}
                  <Link
                    to="/GDPRPage"
                    target="_blank"
                    style={{
                      color: "blue",
                      textDecoration: "underline",
                      marginLeft: "5px",
                    }}
                  >
                    podmienkami ochrany osobných údajov.
                  </Link>{" "}
                  Moje údaje budú použité iba na tento účel a nebudú poskytnuté
                  tretím stranám.
                </label>
              </div>
              {errorFor("consent")}
            </div>

            <button className="RegButton" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Registrujem…" : "Registrovať"}
            </button>
          </form>
        </div>
      </div>
    </>
  );
};

export default RegisterModal;
