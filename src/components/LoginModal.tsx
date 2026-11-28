import React, { useState, useEffect } from "react";
import { loginUser } from "../services/FirebaseService";
import { httpsCallable } from "firebase/functions";
import { functions } from "../services/FirebaseService";

function LoginModal() {
  // State to store form data
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  /** Good news after a reset was requested — kept apart from errors, which are red. */
  const [notice, setNotice] = useState<string | null>(null);

  //const navigate = useNavigate();

  // Check if user is already logged in when the component mounts
  useEffect(() => {
    const loggedInUser = localStorage.getItem("userEmail");
    const userFirstName = localStorage.getItem("userFirstName");
  }, []);

  // Function to handle login logic
  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); // Prevent the default form submission
    setErrorMessage(null);
    try {
      // Call the loginUser function with email and password
      const { success, message, userData } = await loginUser(email, password); // Assuming this returns user data including sportclub

      if (success) {
        if (userData && userData.sportClub && userData.isVerified) {
          localStorage.setItem("userSportClub", userData.sportClub); // Store sport club in session storage
          localStorage.setItem("isVerified", userData.isVerified); // Store verification status in session storage
        }

        // After successful login, retrieve user details from session storage
        const userFirstName = localStorage.getItem("userFirstName");

        // Set the welcome message
        if (userFirstName) {
          window.location.reload();
        }
      } else {
        setErrorMessage(message); // Set error message if login fails
      }
    } catch (error) {
      setErrorMessage("Chyba pri prihlasovaní. Skúste znova."); // Set error message if login fails
    }
  };

  const sendEmail = async (
    subject: string,
    recipient: string,
    emailIdentifier: string,
    uuid: string
  ) => {
    const sendEmailFunction = httpsCallable<{
      emailData: {
        recipient: string;
        subject: string;
        emailIdentifier: string;
        uuid: string;
      };
    }>(functions, "sendEmail");
    try {
      const result = await sendEmailFunction({
        emailData: {
          recipient,
          subject,
          emailIdentifier,
          uuid,
        },
      });
      console.log("Email sent:", result);
    } catch (error) {
      console.error("Error sending email:", error);
    }
  };

  const handleForgottenPassSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setErrorMessage(null);
    try {
      // The token is created and e-mailed server-side. Doing it here forced
      // `user_sessions` to be client-writable, and the old existence check
      // told anyone whether an address was registered.
      const startPasswordReset = httpsCallable<
        { email: string },
        { ok: boolean }
      >(functions, "startPasswordReset");

      await startPasswordReset({ email: resetEmail });

      setNotice(
        "Email na obnovenie hesla bol odoslaný. Ak neprichádza, počkajte 10 minút alebo skontrolujte SPAM."
      );
      setShowResetPassword(false);
    } catch (error) {
      setErrorMessage(
        "Chyba pri odosielaní emailu na obnovenie hesla. Skúste znova."
      );
    }
  };

  /*
    Password reset is a window of its own: the link swaps the login form for
    the reset form inside the same frame, rather than growing a second form
    under the first.
  */
  if (showResetPassword) {
    return (
      <div className="RegisterPage-body">
        <div className="regcontainer">
          <h2 className="heading">Obnovenie hesla</h2>
          <p className="modal-help">
            Pošleme vám e-mail s odkazom, cez ktorý si nastavíte nové heslo.
          </p>
          {errorMessage && <div className="error-message">{errorMessage}</div>}
          <form onSubmit={handleForgottenPassSubmit} noValidate>
            <div className="mb3">
              <label htmlFor="reset_email" className="form-label">
                E-mail, s ktorým sa prihlasujete
              </label>
              <input
                className="form-control"
                type="email"
                id="reset_email"
                placeholder="Váš email"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                required
              />
            </div>
            <button className="RegButton" type="submit">
              Odoslať
            </button>
            <button
              className="modal-back"
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setShowResetPassword(false);
              }}
            >
              Späť na prihlásenie
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="RegisterPage-body">
        <div className="regcontainer">
          <h2 className="heading">Prihlásenie</h2>
          {notice && <div className="notice-message">{notice}</div>}
          {errorMessage && <div className="error-message">{errorMessage}</div>}
          <form onSubmit={handleLogin} noValidate>
            <div className="mb3">
              <label htmlFor="login_email" className="form-label">
                Zadajte Váš email:
              </label>
              <input
                className="form-control"
                type="email"
                id="login_email" // Unique ID for email input
                placeholder="Váš email"
                value={email}
                onChange={(e) => setEmail(e.target.value)} // Update email state on change
                required // Makes the email input required
              />
            </div>
            <div className="mb3">
              <label htmlFor="login_password" className="form-label">
                Zadajte Vaše heslo:
              </label>
              <input
                className="form-control"
                type="password"
                id="login_password" // Unique ID for password input
                placeholder="Vaše heslo"
                value={password}
                onChange={(e) => setPassword(e.target.value)} // Update password state on change
                required // Makes the password input required
              />
            </div>
            <div className="ForgottenPassCon">
              <p className="ForgottenPassText">Zabudnuté heslo ?</p>
              <button
                className="ForgottenPassButton"
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setNotice(null);
                  setResetEmail(email);
                  setShowResetPassword(true);
                }}
              >
                obnoviť heslo
              </button>
            </div>
            <button className="RegButton" type="submit">
              Prihlásiť
            </button>{" "}
          </form>
        </div>
      </div>

    </>
  );
}

export default LoginModal;
