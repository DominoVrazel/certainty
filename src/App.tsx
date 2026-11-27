import { lazy, Suspense, useState, useEffect } from "react";
import {
  BrowserRouter as Router,
  Route,
  Routes,
  Link,
  Navigate,
} from "react-router-dom";
import RegisterModal from "./components/RegisterModal";
import LoginModal from "./components/LoginModal";
import ResortPage from "./components/ResortPage";
import Modal from "./components/Modal";

import MaintenanceBanner from "./components/MaintenanceBanner";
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
import { collection, getDocs, doc } from "firebase/firestore";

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
      try {
        // With a deadline: the whole navigation is built from this list, and
        // a stalled read used to leave the site looking like it had no resorts.
        const querySnapshot = await readWithRetry(() =>
          getDocs(collection(db, "resorts"))
        );
        const resortsData: Resort[] = [];

        for (const docSnapshot of querySnapshot.docs) {
          const data = docSnapshot.data();
          const resortId = docSnapshot.id;

          let imageURL = "";

          try {
            // Firebase Storage folder path
            const folderPath = `resorts/${resortId}/logo/`;
            const folderRef = ref(storage, folderPath);

            // List all files in the folder
            const files = await listAll(folderRef);
            if (files.items.length > 0) {
              // Fetch the URL of the first file in the folder
              imageURL = await getDownloadURL(files.items[0]);
            }
          } catch (error) {
            console.error(
              `Error fetching image for resort ${resortId}:`,
              error
            );
          }

          resortsData.push({
            id: resortId,
            name: data.name,
            image: imageURL,
          });
        }

        setResorts(resortsData);
      } catch (error) {
        console.error("Error fetching resorts:", error);
      }
    };

    fetchResorts();
  }, [db, storage]);

  const handleLogout = async () => {
    await logoutUser();
    localStorage.clear();
    setIsLoggedIn(false);
    window.location.reload();
  };

  return (
    <Router>
      <MaintenanceBanner />

      {/* Navigation Menu */}

      <div className="card-header">
        <div className="navleft">
          <a
            href="https://www.zvazslovenskeholyzovania.sk/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <img className="ZSL-logo" src={ZSLLogo} alt="logo" />
          </a>
          <p className="navleft-p">NAŠE PARTNERSKÉ STREDISKÁ</p>
          <ul>
            {user?.isAdmin && (
              <li className="nav-item">
                <Link to="/AdminPage" className="nav-admin" aria-current="true">
                  Admin
                </Link>
              </li>
            )}
            {resorts.map((resort) => (
              <li key={resort.id} className="nav-item">
                <Link to={`/resort/${resort.id}`} className="nav-resort">
                  {resort.image ? (
                    <img
                      src={resort.image}
                      alt={`${resort.name} logo`}
                      className="resort-logo"
                    />
                  ) : (
                    resort.name
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="navright">
          <div className="user-greeting">
            {isLoggedIn ? `Ahoj ${user?.firstName}.` : ""}
          </div>
          <div>
            <Dropdown>
              <Dropdown.Toggle
                variant="success"
                id="dropdown-basic"
                className="dropdown"
              >
                <i className="fa fa-user-circle user-icon"></i>
                <span className="account-text">
                  {isLoggedIn && user?.firstName && user?.secondName
                    ? "Môj účet"
                    : "Prihlásenie"}
                </span>
              </Dropdown.Toggle>

              <Dropdown.Menu>
                {isLoggedIn ? (
                  <>
                    <Dropdown.Item as={Link} to="/account-settings">
                      Nastavenia
                    </Dropdown.Item>
                    <Dropdown.Item onClick={handleLogout}>
                      Odhlásiť
                    </Dropdown.Item>
                  </>
                ) : (
                  // Is logged out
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
      </div>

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
              <EmptyResortsPage />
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
        <Route path="/verify-user" element={<VerifyUser />} />
        <Route
          path="/account-settings"
          element={<AccountSettings user={user} setUser={setUser} />}
        />
        <Route path="/GDPRPage" element={<GDPRPage />} />
      </Routes>
      </Suspense>
    </Router>
  );
}

export default App;
