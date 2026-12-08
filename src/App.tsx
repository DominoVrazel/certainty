import { lazy, Suspense, useState, useEffect, type ReactNode } from "react";
import {
  BrowserRouter as Router,
  Route,
  Routes,
  Link,
  NavLink,
  Navigate,
  useLocation,
} from "react-router-dom";
import RegisterModal from "./components/RegisterModal";
import LoginModal from "./components/LoginModal";
import ResortPage from "./components/ResortPage";
import Modal from "./components/Modal";

import MaintenanceBanner from "./components/MaintenanceBanner";
import ToastHost from "./components/Toast";
import {
  auth,
  authReady,
  db,
  logoutUser,
  storage,
} from "./services/FirebaseService";
import { readWithRetry } from "./services/resilience";
import { ref, getDownloadURL, listAll } from "firebase/storage";

import Dropdown from "react-bootstrap/Dropdown";
import "bootstrap/dist/css/bootstrap.min.css";

import ZSLLogo from "./assets/images/Logo-ZSL.png";

import "./App.css";
import "./Modal.css";
import { collection, getDocs } from "firebase/firestore";

/**
 * Split out of the main bundle.
 *
 * Every one of these used to be downloaded by everybody on first load — a
 * club browsing the calendar was fetching the whole admin screen with it.
 * ResortPage is deliberately not here: it is the landing page, so deferring
 * it would add a round trip to the one screen everyone does see.
 */
const AdminPage = lazy(() => import("./components/AdminPage"));
const EmptyResortsPage = lazy(() => import("./components/EmptyResortsPage"));
const GDPRPage = lazy(() => import("./components/GDPRPage"));
const ReservationDetail = lazy(() => import("./components/ReservationDetail"));
const ForgottenPassword = lazy(() => import("./components/ForgottenPassword"));
const VerifyUser = lazy(() => import("./components/VerifyUser"));
const AccountSettings = lazy(() => import("./components/AccountSettings"));

export interface User {
  firstName: string;
  secondName: string;
  tel_number: string;
  sportClub: string;
  ZSL_code: string;
  isAdmin: boolean;
}

export interface Resort {
  id: string;
  name: string;
  image: string; // URL of the image
}

function App() {
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false); // State to track if user is logged in
  const [user, setUser] = useState<User | null>(null);
  const [resorts, setResorts] = useState<Resort[]>([]);
  /**
   * Why this exists: the landing route was `resorts.length > 0 ? redirect :
   * <EmptyResortsPage />`, and the list starts empty — so the "no resorts"
   * screen was also the loading screen, and the screen a failed read left
   * behind. One screen apologising for three different situations is why it
   * had to say "if nothing loads, the database is empty".
   */
  const [resortsState, setResortsState] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [retryCount, setRetryCount] = useState(0);


  useEffect(() => {
    /**
     * The session shown in the UI lives in localStorage, but every Firestore
     * read is authorised by the Firebase Auth token. Those two can drift apart
     * — an expired or cleared Auth session leaves localStorage claiming the
     * user is signed in. Under the old open rules nothing broke; now the
     * screens that need a token (the admin club list, for one) would silently
     * render empty. Reconcile them at start-up so a lost token surfaces as
     * "logged out" rather than as missing data.
     *
     * And the other way round, which is the stranger of the two: the Auth
     * session lives in IndexedDB, so clearing site storage, or anything that
     * empties localStorage without signing out, leaves a valid token behind a
     * header that says "Prihlásiť". Every rule still sees that token, so the
     * admin screen worked for somebody the app showed as logged out. Signing
     * out is the honest reading of it — the session the person can see is the
     * one that counts.
     */
    authReady.then(async () => {
      if (!auth.currentUser && localStorage.getItem("userEmail")) {
        localStorage.clear();
        setUser(null);
        setIsLoggedIn(false);
        return;
      }
      if (auth.currentUser && !localStorage.getItem("userEmail")) {
        await logoutUser();
        setUser(null);
        setIsLoggedIn(false);
      }
    });
  }, []);

  useEffect(() => {
    const storedFirstName = localStorage.getItem("userFirstName");
    const storedSecondName = localStorage.getItem("userSecondName");
    const storedIsAdmin = localStorage.getItem("userAdmin");

    if (storedFirstName && storedSecondName) {
      setUser({
        firstName: storedFirstName,
        secondName: storedSecondName,
        tel_number: localStorage.getItem("userTelNumber") || "",
        sportClub: localStorage.getItem("userSportClub") || "",
        ZSL_code: localStorage.getItem("userZSL_code") || "",
        isAdmin: storedIsAdmin === "true",
      });
      setIsLoggedIn(true); // Is logged in
    } else {
      setIsLoggedIn(false);
    }
  }, []);

  useEffect(() => {
    const fetchResorts = async () => {
      setResortsState("loading");
      try {
        // With a deadline: the whole navigation is built from this list, and
        // a stalled read used to leave the site looking like it had no resorts.
        const querySnapshot = await readWithRetry(() =>
          getDocs(collection(db, "resorts"))
        );
        // The logo's address travels with the resort document, so the
        // common case needs no Storage API call at all — the browser just
        // loads an <img>, which a blocker stops far less often than it
        // stops an SDK request.
        const resortsData: Resort[] = querySnapshot.docs.map((d) => ({
          id: d.id,
          name: d.data().name,
          image: typeof d.data().logoUrl === "string" ? d.data().logoUrl : "",
        }));

        // The calendar first, the logos after.
        //
        // The logo used to be fetched inside this loop and awaited before
        // the list was handed over, so a resort's decoration gated the whole
        // site. When Storage cannot be reached — an ad blocker, a filtering
        // network, an antivirus scanning HTTPS — the SDK does not fail fast:
        // it retries for up to two minutes per operation. A club on such a
        // network sat on "Pripravujeme kalendár…" for minutes, with nothing
        // wrong but a picture it did not need.
        setResorts(resortsData);
        setResortsState("ready");

        // Only for a resort whose logo predates `logoUrl` on the document:
        // it is looked up the old way, in the background, and the header
        // shows the name until it arrives. One upload from the admin screen
        // retires this path for that resort.
        for (const resort of resortsData.filter((r) => !r.image)) {
          void (async () => {
            try {
              const folderRef = ref(storage, `resorts/${resort.id}/logo/`);
              const files = await listAll(folderRef);
              if (!files.items.length) return;
              const imageURL = await getDownloadURL(files.items[0]);
              setResorts((prev) =>
                prev.map((r) => (r.id === resort.id ? { ...r, image: imageURL } : r))
              );
            } catch (error) {
              console.error(`Error fetching image for resort ${resort.id}:`, error);
            }
          })();
        }
      } catch (error) {
        console.error("Error fetching resorts:", error);
        setResortsState("error");
      }
    };

    fetchResorts();
  }, [db, storage, retryCount]);

  const handleLogout = async () => {
    await logoutUser();
    localStorage.clear();
    setIsLoggedIn(false);
    window.location.reload();
  };

  return (
    <Router>
      <MaintenanceBanner />
      {/*
        Outside every screen on purpose: a notice about a booking has to
        outlive the form that made it and the loader that replaces the
        calendar while it is written.
      */}
      <ToastHost />

      {/* Navigation Menu */}

      {/*
        Header as designed ("ZSL Stredisko nahlad"): the logo, the resorts as
        tabs, and the account. Administration lives in the account menu now
        rather than as a tab beside the resorts.
      */}
      <AdminAwareHeader isAdmin={!!user?.isAdmin}>
      <header className="app-topbar">
        <div className="app-topbar-in">
        <a
          href="https://www.zvazslovenskeholyzovania.sk/"
          target="_blank"
          rel="noopener noreferrer"
          className="app-topbar-logo"
        >
          <img className="ZSL-logo" src={ZSLLogo} alt="Ski Team Slovakia" />
        </a>
        {/* The label only makes sense once there is a list under it. While
            the read is in flight it stood over nothing, which reads as a
            header that failed to render rather than one still working. */}
        <div className="app-resorts-wrap" hidden={resorts.length === 0}>
          <span className="app-resorts-lbl" id="app-resorts-lbl">
            Naše partnerské strediská
          </span>
          <nav className="app-resorts" aria-labelledby="app-resorts-lbl">
            {resorts.map((resort) => (
              <NavLink
                key={resort.id}
                to={`/resort/${resort.id}`}
                className={({ isActive }) => "app-resort" + (isActive ? " on" : "")}
              >
                {/* The logo alone when the resort has uploaded one; its name
                    stays as the image's alt text. */}
                {resort.image ? (
                  <img src={resort.image} alt={resort.name} className="app-resort-logo" />
                ) : (
                  resort.name
                )}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="app-account">
          {isLoggedIn && user?.firstName && (
            <div className="app-who">
              {user.firstName} {user.secondName}
              {user.sportClub && <span>{user.sportClub}</span>}
            </div>
          )}
          <Dropdown align="end">
            <Dropdown.Toggle id="dropdown-basic" variant="account" className="app-account-btn">
              {isLoggedIn && user?.firstName && user?.secondName
                ? "Môj účet"
                : "Prihlásenie"}
            </Dropdown.Toggle>

            <Dropdown.Menu>
              {isLoggedIn ? (
                <>
                  <Dropdown.Item as={Link} to="/account-settings">
                    Nastavenia
                  </Dropdown.Item>
                  {user?.isAdmin && (
                    <Dropdown.Item as={Link} to="/AdminPage">
                      Administrácia
                    </Dropdown.Item>
                  )}
                  <Dropdown.Divider />
                  <Dropdown.Item onClick={handleLogout}>Odhlásiť</Dropdown.Item>
                </>
              ) : (
                <>
                  <Dropdown.Item onClick={() => setShowRegisterModal(true)}>
                    Registrovať
                  </Dropdown.Item>
                  <Dropdown.Item onClick={() => setShowLoginModal(true)}>
                    Prihlásiť
                  </Dropdown.Item>
                </>
              )}
            </Dropdown.Menu>
          </Dropdown>
        </div>
        </div>
      </header>
      </AdminAwareHeader>

      {/* Register modal closing functionality */}
      <Modal
        show={showRegisterModal}
        onClose={() => setShowRegisterModal(false)}
      >
        <RegisterModal
          setShowRegisterModal={setShowRegisterModal}
          setShowLoginModal={setShowLoginModal}
        />
      </Modal>

      {/* Login modal closing functionality*/}
      <Modal show={showLoginModal} onClose={() => setShowLoginModal(false)}>
        <LoginModal />
      </Modal>

      {/* Routing functionality */}
      {/* One boundary around the lot: the screens above arrive as separate
          files now, and React needs somewhere to wait while one downloads. */}
      <Suspense fallback={<div className="route-loading">Načítavam…</div>}>
      <Routes>
        <Route
          path="/"
          element={
            resorts.length > 0 ? (
              <Navigate to={`/resort/${resorts[0].id}`} />
            ) : (
              <EmptyResortsPage
                state={resortsState === "ready" ? "empty" : resortsState}
                onRetry={() => setRetryCount((n) => n + 1)}
              />
            )
          }
        />
        <Route path="/AdminPage" element={<AdminPage />} />
        {/* Dynamic resort routes */}
        {resorts.map((resort) => (
          <Route
            key={resort.id}
            path={`/resort/${resort.id}`}
            element={
              <ResortPage resortId={resort.id} isLoggedIn={isLoggedIn} />
            }
          />
        ))}
        {/* Register and Login routes */}
        <Route
          path="/RegisterModal"
          element={
            <RegisterModal
              setShowRegisterModal={setShowRegisterModal}
              setShowLoginModal={setShowLoginModal} //because the login is displayed immediately after registration.
            />
          }
        />
        <Route path="/LoginModal" element={<LoginModal />} />

        <Route
          path="/reservations/:reservationId"
          element={
            <ReservationDetail
              isAdminLoggedIn={!!(isLoggedIn && user?.isAdmin)}
            />
          }
        />

        <Route
          path="/reset-password"
          element={<ForgottenPassword resorts={resorts} />}
        />
        <Route
          path="/verify-user"
          element={<VerifyUser setShowLoginModal={setShowLoginModal} />}
        />
        <Route
          path="/account-settings"
          element={<AccountSettings user={user} setUser={setUser} />}
        />
        <Route path="/GDPRPage" element={<GDPRPage />} />
        {/*
         * Anything that matched nothing — which, until the resorts arrive,
         * includes every `/resort/:id`, because those routes are built from
         * the list. A club opening its bookmarked calendar got a blank page
         * for the whole of the read, with only the header on it.
         *
         * Once the list is in, an address that still matches nothing goes to
         * `/`, which either redirects to a resort or explains why it cannot.
         */}
        <Route
          path="*"
          element={
            resortsState === "loading" ? (
              <EmptyResortsPage
                state="loading"
                onRetry={() => setRetryCount((n) => n + 1)}
              />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
      </Routes>
      </Suspense>
    </Router>
  );
}

/**
 * The admin screen brings its own sidebar with the logo and the account, as
 * the design has it, so the app header steps aside there — but only for an
 * administrator. Anybody else on /AdminPage gets the refusal, and still needs
 * the header to get back out.
 */
function AdminAwareHeader({
  isAdmin,
  children,
}: {
  isAdmin: boolean;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  if (isAdmin && pathname.toLowerCase().startsWith("/adminpage")) return null;
  return <>{children}</>;
}

export default App;
