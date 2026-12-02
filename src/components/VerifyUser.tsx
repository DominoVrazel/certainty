import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import { functions } from "../services/FirebaseService";
import LoadingAnimation, { LoaderState } from "./LoadingAnimation";

enum VerifyUserStatus {
  EmailNotFound,
  AlreadyVerified,
  Success,
  Fail,
  None,
}

const VerifyUserMessage: React.FC<{ userStatus: VerifyUserStatus }> = (
  props
) => {
  const userStatus = props.userStatus;

  switch (userStatus) {
    case VerifyUserStatus.AlreadyVerified:
      return <p>Vas email je uz overeny</p>;
    case VerifyUserStatus.Success:
      return <p>Vas email bol uspesne overeny</p>;
    case VerifyUserStatus.Fail:
      return <p>Vas email sa nepodarilo overit</p>;
    case VerifyUserStatus.EmailNotFound:
      return <p>Pouzivatel nebol najdeny</p>;
    default:
      return null;
  }
};

/** How long the confirmation stays up before the sign-in window opens. */
const REDIRECT_AFTER_MS = 2500;

const VerifyUser: React.FC<{ setShowLoginModal?: (show: boolean) => void }> = ({
  setShowLoginModal,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  /**
   * The token this page has already spent.
   *
   * Verification is not repeatable: the server flips `isVerified` and
   * deletes the session, so a second call for the same token finds nothing
   * and answers NOT_FOUND. This effect ran twice — React's StrictMode does
   * that in development, and any re-render would do it in production — so
   * the second answer overwrote the first and the screen said "Pouzivatel
   * nebol najdeny" about an account it had just verified. Which is exactly
   * what was reported from production.
   */
  const spent = useRef<string | null>(null);
  const [status, setStatus] = useState(VerifyUserStatus.None);
  const [verifyLoadingState, setVerifyLoadingState] = useState(
    LoaderState.Loading
  );

  const queryParams = new URLSearchParams(location.search);
  const uuid = queryParams.get("uuid") as string;

  useEffect(() => {
    /**
     * Verification runs server-side now.
     *
     * It used to read `verify_user_sessions`, look the account up by e-mail and
     * flip `isVerified` straight from the browser. That forced both collections
     * to be world-readable and writable — and anyone who could read a
     * verification token could verify, or hijack, somebody else's account.
     */
    if (!uuid || spent.current === uuid) return;
    spent.current = uuid;

    const verifyUserLogic = async () => {
      const verifyUserAccount = httpsCallable<
        { uuid: string },
        { status: string }
      >(functions, "verifyUserAccount");

      try {
        const response = await verifyUserAccount({ uuid });

        switch (response.data?.status) {
          case "VERIFIED":
            setStatus(VerifyUserStatus.Success);
            break;
          case "ALREADY_VERIFIED":
            setStatus(VerifyUserStatus.AlreadyVerified);
            break;
          default:
            setStatus(VerifyUserStatus.EmailNotFound);
        }
      } catch (error) {
        console.error("Verification failed:", error);
        setStatus(VerifyUserStatus.Fail);
      }

      setVerifyLoadingState(LoaderState.Finished);
    };

    verifyUserLogic();
  }, [location]);

  /**
   * Verified, and then straight to signing in.
   *
   * The mail's link used to end here, on a line of text with nowhere to go:
   * the club had to find its way back to a resort and open the account menu
   * to use the account it had just confirmed. The sign-in window lives in
   * the app shell, so this goes to the calendar and opens it there.
   *
   * Not at once — the confirmation is worth reading, and a screen that
   * flashes past says nothing. The button below skips the wait.
   */
  const verified =
    status === VerifyUserStatus.Success ||
    status === VerifyUserStatus.AlreadyVerified;

  const goToLogin = React.useCallback(() => {
    navigate("/");
    setShowLoginModal?.(true);
  }, [navigate, setShowLoginModal]);

  useEffect(() => {
    if (!verified) return;
    const timer = window.setTimeout(goToLogin, REDIRECT_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [verified, goToLogin]);

  return (
    <>
      <div className="ForgottenPass-body">
        <LoadingAnimation state={verifyLoadingState}></LoadingAnimation>
        <VerifyUserMessage userStatus={status}></VerifyUserMessage>
        {verified && (
          <button type="button" className="rc-btn primary" onClick={goToLogin}>
            Prihlásiť sa
          </button>
        )}
      </div>
    </>
  );
};

export default VerifyUser;
