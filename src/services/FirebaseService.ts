import { initializeApp, getApps, FirebaseApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  Auth,
  signOut,
} from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  connectFirestoreEmulator,
  Firestore,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import {
  getFunctions,
  connectFunctionsEmulator,
  Functions,
} from "firebase/functions";

import { getStorage, connectStorageEmulator } from "firebase/storage";
import { notify, notifyError } from "./toast";

const firebaseConfig = {
  apiKey: "AIzaSyDuV2weROSjrpxjtDvGI0o1vkVAWjeMKas",
  authDomain: "certaintyapp.firebaseapp.com",
  projectId: "certaintyapp",
  storageBucket: "certaintyapp.firebasestorage.app",
  messagingSenderId: "221725605974",
  appId: "1:221725605974:web:27bd45736e68497eaa3bf7",
  measurementId: "G-K5NVX8S4WV",
};

/**
 * Read before `db` is built, because the transport has to be chosen at that
 * moment — `USING_EMULATORS` below is the same value, exported for callers.
 */
const USING_EMULATORS_EARLY =
  import.meta.env.VITE_USE_EMULATORS === "true";

let app: FirebaseApp;
if (!getApps().length) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApps()[0]; // Use the existing initialized app
}

const auth: Auth = getAuth(app);
/**
 * Firestore, forced onto long polling when we are talking to the emulator.
 *
 * The client normally sniffs whether the network will carry its streaming
 * transport. That detection is unreliable in headless Chromium against the
 * emulator: when it gets the answer wrong the stream opens and then simply
 * never delivers, with no error and no deadline — reads hang for ever rather
 * than failing. It is why the admin screen's dropdowns kept coming back empty
 * on and off for a week while the same page was fine in a real browser and
 * the emulator answered a Node client in milliseconds.
 *
 * Only under the emulator. Production keeps the default, where the detection
 * works and streaming is the faster transport.
 */
const db: Firestore = USING_EMULATORS_EARLY
  ? initializeFirestore(app, { experimentalForceLongPolling: true })
  : getFirestore(app);
const storage = getStorage(app);

/**
 * Give up on an unreachable Storage call in ten seconds, not two minutes.
 *
 * The default retry window is 120 s per operation. Everything this app
 * fetches from Storage is a logo — decoration — and when the endpoint is
 * blocked (an ad blocker, a filtering network, antivirus scanning HTTPS)
 * that default turns a missing picture into minutes of silent waiting.
 * Ten seconds is long enough to ride out a flaky connection and short
 * enough that nobody notices the difference.
 */
storage.maxOperationRetryTime = 10_000;
const functions: Functions = getFunctions(app);

// Local development runs against the Firebase emulator suite (`npm run dev`).
// Every emulator is wired up here and nowhere else, so the whole app agrees on
// which backend it is talking to. Guarded against Vite HMR re-executing this
// module, because the connect* helpers throw once a service has been used.
export const USING_EMULATORS = import.meta.env.VITE_USE_EMULATORS === "true";

const EMULATOR_HOST = "127.0.0.1";
const emulatorState = globalThis as typeof globalThis & {
  __certaintyEmulatorsConnected?: boolean;
};

if (USING_EMULATORS && !emulatorState.__certaintyEmulatorsConnected) {
  emulatorState.__certaintyEmulatorsConnected = true;

  connectAuthEmulator(auth, `http://${EMULATOR_HOST}:9099`, {
    disableWarnings: true,
  });
  connectFirestoreEmulator(db, EMULATOR_HOST, 8080);
  connectStorageEmulator(storage, EMULATOR_HOST, 9199);
  connectFunctionsEmulator(functions, EMULATOR_HOST, 5001);

  console.info(
    "%c[certainty] Firebase emulators connected — no production data is being touched.",
    "color:#0a0;font-weight:bold"
  );
}

/**
 * Resolves once Firebase Auth has restored (or ruled out) a session.
 *
 * Auth rehydrates from IndexedDB asynchronously, so a read fired straight from
 * a component's mount effect can go out before the token is attached. With the
 * old open rules that went unnoticed; now such a read is simply denied, and the
 * screen renders empty. Await this before any read that requires a signed-in
 * user.
 */
export const authReady: Promise<void> = new Promise((resolve) => {
  const unsubscribe = onAuthStateChanged(auth, () => {
    unsubscribe();
    resolve();
  });
});

export {
  app,
  db,
  auth,
  storage,
  functions,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  setDoc,
  getDocs,
  collection,
  doc,
  query,
  where,
};

export const registerUser = async (
  first_name: string,
  second_name: string,
  email: string,
  password: string,
  ConfirmPassword: string,
  sport_club: string,
  tel_number: string,
  ZSL_code: string
): Promise<{ success: boolean; message: string }> => {
  try {
    //creating a new user with the email and password
    const userCredential = await createUserWithEmailAndPassword(
      auth,
      email,
      password
    );
    const user = userCredential.user;

    // Add user data to Firestore
    const userDocRef = doc(collection(db, "users"), user.uid);
    await setDoc(userDocRef, {
      firstName: first_name,
      secondName: second_name,
      email: email,
      tel_number: tel_number,
      sportClub: sport_club,
      ZSL_code: ZSL_code,
      isAdmin: false,
      isVerified: false,
      createdAt: new Date(),
    });

    console.log("Používateľ pridaný do databázy!");
    notify(
      "Registrácia prebehla úspešne. Na váš email sme odoslali potvrdenie registrácie."
    );
    return {
      success: true,
      message:
        "Registrácia prebehla úspešne. Na váš email sme odoslali potvrdenie.",
    };
  } catch (error: any) {
    let errorMessage = "Registrácia používateľa zlyhala.";
    if (error.code === "auth/email-already-in-use") {
      errorMessage = "Zadaný email sa už používa. Zadajte iný email.";
    } else if (error.code === "auth/invalid-email") {
      errorMessage = "Neplatný email";
    } else if (error.code === "auth/weak-password") {
      errorMessage = "Slabé heslo";
    } else {
      console.error("Registrácia používateľa zlyhala: ", error);
      errorMessage = error.message;
    }
    return { success: false, message: errorMessage };
  }
};

export const loginUser = async (
  email: string,
  password: string
): Promise<{ success: boolean; message: string; userData?: any }> => {
  const auth = getAuth();
  try {
    // Validate email and password input
    if (!email || !password) {
      return { success: false, message: "Vyplňte správne všetky polia." };
    }
    if (validate_email(email) === false) {
      return { success: false, message: "Neplatný email." };
    }

    // Authenticate FIRST, then read the profile by uid.
    //
    // This used to query `users` by e-mail before signing in, which forced the
    // collection to be world-readable and let anyone check whether an address
    // was registered. Signing in first means the only profile a caller can
    // read is their own.
    const userCredential = await signInWithEmailAndPassword(
      auth,
      email,
      password
    );
    const user = userCredential.user;

    const userDoc = await getDoc(doc(db, "users", user.uid));
    if (!userDoc.exists()) {
      await signOut(auth);
      return {
        success: false,
        message: "Používateľ neexistuje. Skontrolujte správnosť svojho emailu.",
      };
    }

    const userData = userDoc.data();

    // Check if the user is verified
    if (!userData.isVerified) {
      await signOut(auth);
      return {
        success: false,
        message:
          "Váš účet nie je overený. Skontrolujte svoj email a overte svoj účet.",
      };
    }

    localStorage.setItem("userId", userDoc.id);
    localStorage.setItem("userEmail", email);
    localStorage.setItem("userFirstName", userData.firstName);
    localStorage.setItem("userSecondName", userData.secondName);
    localStorage.setItem("userSportClub", userData.sportClub);
    localStorage.setItem("userAdmin", userData.isAdmin);
    // Which kind of administrator, and of what. Only a hint for the first
    // paint — `useAdminIdentity` re-reads the document and the rules decide
    // every write regardless. See src/services/roles.ts.
    localStorage.setItem("userSuperAdmin", String(userData.isSuperAdmin === true));
    if (typeof userData.resortId === "string" && userData.resortId) {
      localStorage.setItem("userResortId", userData.resortId);
    } else {
      localStorage.removeItem("userResortId");
    }
    localStorage.setItem("userVerified", userData.isVerified);
    // `?? ""`, because an account without the field at all would otherwise
    // store the string "undefined" — which is truthy, and that string is
    // what decides which of the two promo codes a club is sent. A club with
    // no ZSL number would have been given a ZSL code.
    localStorage.setItem("userZSL_code", userData.ZSL_code ?? "");
    localStorage.setItem("userTel_number", userData.tel_number);

    return {
      success: true,
      message: userData.isAdmin
        ? "Vitaj admin"
        : `Dobrý deň ${userData.firstName} prihlásenie prebehlo úspešne`,
      userData: {
        email: user.email,
        firstName: userData.firstName,
        secondName: userData.secondName,
        sportClub: userData.sportClub,
        isAdmin: userData.isAdmin,
        isVerified: userData.isVerified,
        ZSL_code: userData.ZSL_code,
        // tel_number: userData.tel_number,
      },
    };
  } catch (error: any) {
    let errorMessage = "Chyba pri prihlasovaní.";
    if (error.code === "auth/invalid-credential") {
      errorMessage = "Nesprávne heslo.";
    } else {
      console.error("Chyba pri prihlasovaní: ", error); // "Error during login: "
      errorMessage = `Chyba pri prihlasovaní: ${error.message}`;
    }
    return { success: false, message: errorMessage };
  }
};

function validate_email(email: any) {
  const expression = /^[^@]+@\w+(\.\w+)+\w$/;
  if (expression.test(email) == true) {
    return true;
  } else {
    return false;
  }
}

export const checkIfEmailExists = async (email: string): Promise<boolean> => {
  const userQuery = query(collection(db, "users"), where("email", "==", email));
  const querySnapshot = await getDocs(userQuery);
  return !querySnapshot.empty;
};

export const logoutUser = async (): Promise<void> => {
  const auth = getAuth();
  try {
    await signOut(auth);
    // Clear user data from session storage
    localStorage.removeItem("userEmail");
    localStorage.removeItem("userFirstName");
    localStorage.removeItem("userSecondName");
    localStorage.removeItem("userSportClub");
    localStorage.removeItem("userAdmin");
    localStorage.removeItem("userSuperAdmin");
    localStorage.removeItem("userResortId");
    localStorage.removeItem("userVerified");
    localStorage.removeItem("userZSL_code");
    localStorage.removeItem("userTel_number");
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error("Chyba pri odhlasovaní: ", error.message); // Access message safely
      notifyError(`Chyba pri odhlasovaní: ${error.message}`); // "Error during logout: [error message]"
    } else {
      console.error("Chyba pri odhlasovaní: ", error); // Fallback for non-Error types
      notifyError("Chyba pri odhlasovaní."); // Generic error message
    }
  }
};
