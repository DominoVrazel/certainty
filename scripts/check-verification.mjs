/**
 * Why a verification link says "Pouzivatel nebol najdeny".
 *
 *   node scripts/check-verification.mjs --email=niekto@example.sk --target=prod
 *   node scripts/check-verification.mjs --uuid=<z odkazu> --target=prod
 *
 * `verifyUserAccount` answers NOT_FOUND in two different situations and the
 * page shows one message for both: no verification session for that uuid, or
 * no account in `users` with the session's e-mail. This says which.
 *
 * Read-only. Against production it uses Application Default Credentials, the
 * same as pull-prod-data.mjs:  gcloud auth application-default login
 *
 * It prints what it checked, never the contents of an account.
 */
import admin from "firebase-admin";

const PROJECT_ID = "certaintyapp";
const DEFAULT_EMULATOR = "127.0.0.1:8080";

const argv = process.argv.slice(2);
const value = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const email = value("email");
const uuid = value("uuid");
const target = value("target") ?? "emulator";

if (!email && !uuid) {
  console.error("✖ Zadajte --email=<adresa> alebo --uuid=<z odkazu v maile>.");
  process.exit(1);
}
if (!["emulator", "prod"].includes(target)) {
  console.error('✖ --target must be "emulator" or "prod".');
  process.exit(1);
}

if (target === "emulator") {
  process.env.FIRESTORE_EMULATOR_HOST ??= DEFAULT_EMULATOR;
  console.log(`▸ target: emulator (${process.env.FIRESTORE_EMULATOR_HOST})`);
} else {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    console.error("✖ FIRESTORE_EMULATOR_HOST is set but --target=prod was asked for.");
    process.exit(1);
  }
  console.log("▸ target: PRODUCTION (read-only)");
}

admin.initializeApp({
  projectId: PROJECT_ID,
  ...(target === "prod"
    ? { credential: admin.credential.applicationDefault() }
    : {}),
});
const db = admin.firestore();

/** The address is the user's own data: shown back only as a fingerprint. */
const show = (addr) =>
  typeof addr === "string"
    ? `${addr.slice(0, 2)}…@…${addr.slice(addr.lastIndexOf(".")) || ""} (${addr.length} znakov)`
    : "(žiadna)";

let sessionEmail = email;

if (uuid) {
  const byUuid = await db
    .collection("verify_user_sessions")
    .where("uuid", "==", uuid)
    .limit(2)
    .get();
  console.log(`\n▸ verify_user_sessions s týmto uuid: ${byUuid.size}`);
  if (byUuid.empty) {
    console.log("  ✖ Relácia neexistuje — odkaz už bol použitý, alebo sa nikdy nevytvoril.");
    console.log("    (Overenie reláciu po úspechu maže, takže druhé kliknutie vyzerá takto.)");
  } else {
    sessionEmail = byUuid.docs[0].data().email;
    console.log(`  ✔ Relácia existuje, e-mail v nej: ${show(sessionEmail)}`);
  }
}

if (sessionEmail) {
  const exact = await db
    .collection("users")
    .where("email", "==", sessionEmail)
    .limit(2)
    .get();
  console.log(`\n▸ users s presne tou adresou: ${exact.size}`);
  if (exact.empty) {
    console.log("  ✖ Toto je ten NOT_FOUND. Účet s takou adresou v users nie je.");

    // The two ways the address can be "there but not equal".
    const all = await db.collection("users").get();
    const wanted = sessionEmail.trim().toLowerCase();
    const near = all.docs.filter(
      (d) => String(d.data().email ?? "").trim().toLowerCase() === wanted
    );
    if (near.length) {
      console.log(
        `  ⚠ ale ${near.length} účet(ov) sa zhoduje po orezaní medzier a zjednotení veľkosti písmen —`
      );
      console.log("    čiže adresa v users a v relácii sa líšia len tým.");
      for (const d of near) {
        console.log(`      users/${d.id}: ${show(d.data().email)} isVerified=${d.data().isVerified === true}`);
      }
    } else {
      console.log("  → Dokument používateľa sa pri registrácii nevytvoril vôbec.");
    }
  } else {
    const d = exact.docs[0];
    console.log(`  ✔ users/${d.id}, isVerified=${d.data().isVerified === true}`);
    if (d.data().isVerified === true) {
      console.log("    Účet je overený — stránka by mala písať „Vas email je uz overeny“.");
    }
  }

  const sessions = await db
    .collection("verify_user_sessions")
    .where("email", "==", sessionEmail)
    .get();
  console.log(`\n▸ čakajúce overovacie relácie pre tú adresu: ${sessions.size}`);
  for (const s of sessions.docs) {
    console.log(`    ${s.id}: uuid=${s.data().uuid ? "je" : "CHÝBA"}`);
  }
}

console.log("");
process.exit(0);
