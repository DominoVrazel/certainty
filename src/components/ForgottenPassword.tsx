import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "../ForgottenPass.css";
import { httpsCallable } from "firebase/functions";
import { functions } from "../services/FirebaseService";
import { passwordProblem, PASSWORD_RULE } from "../services/password";
import { notify, notifyError } from "../services/toast";

interface ResetPasswordResponse {
  status: string;
}

interface Resort {
  id: string;
  name: string;
}

interface ForgottenPasswordProps {
  resorts: Resort[];
}

const ForgottenPassword: React.FC<ForgottenPasswordProps> = ({ resorts }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryParams = new URLSearchParams(location.search);
  const uuid = queryParams.get("uuid") as string;

  const [formData, setFormData] = useState({
    password: "",
    ConfirmPassword: "",
  });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (formData.password !== formData.ConfirmPassword) {
      //   setMessage("Heslá sa nezhodujú.");
      notifyError("Heslá sa nezhodujú.");
      return;
    } else if (!isStrongPassword(formData.password)) {
      notifyError(PASSWORD_RULE);
      return false;
    }
    const resetPassword = httpsCallable<{
      uuid: string;
      newPassword: string;
    }>(functions, "resetPassword");

    try {
      const response = await resetPassword({
        uuid: uuid,
        newPassword: formData.password,
      });

      // Check if response.data is defined and has the expected structure
      if (response.data && (response.data as ResetPasswordResponse).status) {
        const responseData = response.data as ResetPasswordResponse;

        if (responseData.status === "Updated") {
          notify("Heslo bolo úspešne aktualizované.");
          navigate(`/resort/${resorts[0].id}`);
        } else {
          notifyError("Pri aktualizácii hesla došlo k chybe.");
        }
      } else {
        notifyError("Pri aktualizácii hesla došlo k chybe.");
      }
    } catch (error) {
      console.error("Error resetting password:", error);
      notifyError("Pri aktualizácii hesla došlo k chybe.");
    }
  };

  const isStrongPassword = (password: string): boolean =>
    passwordProblem(password) === null;

  return (
    <>
      {/* {email && <p>Email: {email}</p>} */}
      <div className="ForgottenPass-body">
        <div className="ForgottenPass-container">
          <h2>Obnova hesla</h2>
          <form onSubmit={handleSubmit}>
            <div className="pass1">
              <label htmlFor="forgottenpassInput" className="form-label">
                Nové heslo:
                <span
                  className="info-icon"
                  data-tooltip={PASSWORD_RULE}
                >
                  <i className="fas fa-info-circle"></i>
                </span>
              </label>
              <input
                className="form-control"
                type="password"
                name="password"
                id="exampleFormControlInput1"
                placeholder="napríklad: Jablko123"
                value={formData.password}
                onChange={handleInputChange}
              />
            </div>
            <div className="pass2">
              <label htmlFor="forgottenpassInput2" className="form-label">
                Potvrdiť heslo:
              </label>
              <input
                className="form-control"
                type="password"
                name="ConfirmPassword"
                id="exampleFormControlInput1"
                placeholder="Potvrďte heslo"
                value={formData.ConfirmPassword}
                onChange={handleInputChange}
              />
            </div>

            <button className="RegButton" type="submit">
              Obnoviť
            </button>
          </form>
        </div>
      </div>
    </>
  );
};

export default ForgottenPassword;
