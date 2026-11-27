/**
 * Makes one account the superadministrator.
 *
 *   node scripts/set-superadmin.mjs --email=someone@example.com --target=prod --confirm
 *   node scripts/set-superadmin.mjs --email=someone@example.com            (emulator)
 *
 * Why this exists: roles are two fields on the user document, and
 * `firestore.rules` lets only a superadministrator write them. Production has
 * none — the snapshot predates roles — so there is no client that can create
 * the first one. This writes it with the Admin SDK, which bypasses rules, the
 * same way the Firebase console would.
 *
 * Against production it uses Application Default Credentials, like
 * pull-prod-data.mjs:  gcloud auth application-default login
 *
 * It only ever sets `isSuperAdmin: true` and clears `resortId` on the one
 * account named, and prints what the account looked like before.
 */
import admin from "firebase-admin";

const PROJECT_ID = "certaintyapp";

const argv = process.argv.slice(2);
const flag = (name) => argv.some((a) => a === `--${name}`);
const value = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

const email = value("email");
const target = value("target") ?? "emulator";
const confirmed = flag("confirm");

if (!email) {
  console.error("✖ --email=<address> is required.");
  process.exit(1);
}
if (!["emulator", "prod"].includes(target)) {
  console.error('✖ --target must be "emulator" or "prod".');
  process.exit(1);
}

// The same guards as the other scripts: an emulator run must not reach
// production, and a production run must not be silently redirected at the
// emulator.
if (target === "prod") {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    console.error(
      "✖ FIRESTORE_EMULATOR_HOST is set but --target=prod was requested.\n" +
        "  Unset it, so there is no doubt which database you are writing to."
    );
    process.exit(1);
  }
  if (!confirmed) {
    console.error("✖ --target=prod needs --confirm.");
    process.exit(1);
  }
} else {
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
}

admin.initializeApp({
  projectId: PROJECT_ID,
  ...(target === "prod"
    ? { credential: admin.credential.applicationDefault() }
    : {}),
});

const db = admin.firestore();

const found = await db
  .collection("users")
  .where("email", "==", email)
  .limit(2)
  .get();

if (found.empty) {
  console.error(`✖ No user document with email ${email}.`);
  process.exit(1);
}
if (found.size > 1) {
  console.error(`✖ ${found.size} accounts share ${email}. Refusing to guess.`);
  process.exit(1);
}

const doc = found.docs[0];
const before = doc.data();
console.log(`▸ target : ${target}`);
console.log(`▸ account: ${email} (${doc.id})`);
console.log(
  `  before : isAdmin=${before.isAdmin === true}, ` +
    `isSuperAdmin=${before.isSuperAdmin === true}, ` +
    `resortId=${before.resortId ?? "—"}`
);

await doc.ref.update({
  isAdmin: true,
  isSuperAdmin: true,
  resortId: admin.firestore.FieldValue.delete(),
});

const after = (await doc.ref.get()).data();
console.log(
  `  after  : isAdmin=${after.isAdmin === true}, ` +
    `isSuperAdmin=${after.isSuperAdmin === true}, ` +
    `resortId=${after.resortId ?? "—"}`
);
console.log("\n✔ Superadministrator set.");
process.exit(0);
