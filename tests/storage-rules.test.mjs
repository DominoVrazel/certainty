/**
 * Who may upload a resort's logo.
 *
 * Run with:  npm run test:storage     (the dev stack has to be up)
 *
 * Not written with `@firebase/rules-unit-testing` like the Firestore rules
 * tests, and that is the point. Storage rules decide this by reading the
 * user's document through `firestore.get`, and under the emulator that
 * cross-service read does not see a test project's Firestore — every case
 * comes back denied, which reads as a row of passing "deny" tests and proves
 * nothing.
 *
 * So this signs in to the Auth emulator as the accounts `npm run db:seed`
 * creates and uploads through the same SDK call the admin screen uses,
 * against whatever ruleset the emulator has loaded from `storage.rules`.
 *
 * Two traps this file exists to avoid, both of which produced a confident
 * wrong answer first:
 *
 *   - a `storage.rules` with a syntax error leaves the *previous* ruleset in
 *     force, so a rule that was never loaded looks exactly like one that
 *     passes;
 *   - uploading with a plain `fetch` to `?uploadType=media` stores the object
 *     as `application/octet-stream` whatever the Content-Type header says, so
 *     the image check refuses an image and the test blames the rule.
 */
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  getStorage,
  connectStorageEmulator,
  ref,
  uploadBytes,
  getBytes,
  deleteObject,
} from "firebase/storage";

const SUPERADMIN = "dominikvrazel.sk@gmail.com";
const RESORT_ADMIN = "viliam.juris@bachledka.sk";
const PASSWORD = process.env.DEV_PASSWORD || "Heslo123";

/** On every object this file writes, so cleanup cannot touch a real logo. */
const MARK = `rules-test-${Date.now()}`;

let app, auth, storage, image;
/** Everything that got written, so `after` can take it back out. */
const written = [];

const logo = (resortId, ext = "png") =>
  `resorts/${resortId}/logo/${MARK}.${ext}`;

async function signIn(email) {
  try {
    await signInWithEmailAndPassword(auth, email, PASSWORD);
  } catch (err) {
    throw new Error(
      `${email} cannot sign in (${err.code}). Is the stack up and seeded? ` +
        "npm run dev, and npm run db:seed if the accounts are missing."
    );
  }
}

/**
 * Uploads the way the admin screen does and says whether the rules allowed
 * it. A refusal is `storage/unauthorized`; anything else is the emulator
 * having a bad day and must not read as a pass.
 */
async function allowed(path, contentType = "image/png", bytes = image) {
  try {
    await uploadBytes(ref(storage, path), bytes, { contentType });
    written.push(path);
    return true;
  } catch (err) {
    assert.equal(
      err.code,
      "storage/unauthorized",
      `unexpected error for ${path}: ${err.code} ${err.message}`
    );
    return false;
  }
}

before(async () => {
  image = await readFile("src/assets/images/ZSL-logo.png");
  app = initializeApp({
    apiKey: "fake-key",
    projectId: "certaintyapp",
    storageBucket: "certaintyapp.firebasestorage.app",
  });
  auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  storage = getStorage(app);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
});

after(async () => {
  if (written.length) {
    await signIn(SUPERADMIN);
    for (const path of written) {
      await deleteObject(ref(storage, path)).catch(() => {});
    }
  }
  await deleteApp(app);
});

describe("resort logos", () => {
  test("a resort administrator uploads their own resort's", async () => {
    await signIn(RESORT_ADMIN);
    assert.equal(await allowed(logo("Bachledka")), true);
  });

  test("and not another resort's", async () => {
    // The admin screen pins the upload to their own resort, so this never
    // happens by accident — but the bucket is reachable with the SDK by
    // anybody who can sign in, and the logo is the first thing a visitor sees
    // of a resort.
    await signIn(RESORT_ADMIN);
    assert.equal(await allowed(logo("Jasna")), false);
  });

  test("and nothing that is not an image, even on their own", async () => {
    await signIn(RESORT_ADMIN);
    assert.equal(
      await allowed(logo("Bachledka", "html"), "text/html", Buffer.from("<h1>x</h1>")),
      false
    );
  });

  test("and nothing outside the logo path at all", async () => {
    await signIn(RESORT_ADMIN);
    assert.equal(await allowed(`${MARK}/anywhere.png`), false);
  });

  test("the superadministrator uploads for any resort", async () => {
    await signIn(SUPERADMIN);
    assert.equal(await allowed(logo("Bachledka")), true);
    assert.equal(await allowed(logo("Jasna")), true);
  });

  test("a signed-out visitor uploads nothing", async () => {
    await signOut(auth);
    assert.equal(await allowed(logo("Bachledka")), false);
  });

  test("but anyone can read a logo — the landing page shows them", async () => {
    await signOut(auth);
    const bytes = await getBytes(
      ref(storage, "resorts/Bachledka/logo/BachledkaLogo.png")
    );
    assert.ok(bytes.byteLength > 0);
  });
});
