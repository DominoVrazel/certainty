/**
 * Two kinds of administrator, enforced where it counts.
 *
 * Run with:  npm run test:rules
 *
 * The admin screen hides the resorts an administrator does not run, but that
 * is a screen: the web API key ships in the bundle, so anybody who can sign in
 * can send whatever write they like with the SDK. These tests are the half
 * that holds.
 *
 * They mirror `src/services/roles.ts` deliberately — each one has a twin in
 * `tests/roles.test.mjs`. If the two ever disagree, the screen is offering
 * something the database refuses, or hiding something it would allow.
 */
import { test, before, after, beforeEach, describe } from "node:test";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { doc, setDoc, updateDoc, deleteDoc, Timestamp } from "firebase/firestore";

const PROJECT_ID = "certaintyapp-roles-test";

const CLUB = "club-uid";
const BACHLEDKA_ADMIN = "bachledka-admin-uid";
const JASNA_ADMIN = "jasna-admin-uid";
const LEGACY_ADMIN = "legacy-admin-uid";
const SYSADMIN = "sysadmin-uid";

let env, club, bachledka, jasna, legacy, sysadmin;

/** Far enough ahead that no deadline in the ruleset is the reason for a refusal. */
const soon = () => Timestamp.fromDate(new Date(Date.now() + 30 * 86_400_000));

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync("firestore.rules", "utf8"),
      host: "127.0.0.1",
      port: 8080,
    },
  });
  const as = (uid, email) => env.authenticatedContext(uid, { email }).firestore();
  club = as(CLUB, "club@test.sk");
  bachledka = as(BACHLEDKA_ADMIN, "bachledka@test.sk");
  jasna = as(JASNA_ADMIN, "jasna@test.sk");
  legacy = as(LEGACY_ADMIN, "legacy@test.sk");
  sysadmin = as(SYSADMIN, "sysadmin@test.sk");
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users", CLUB), {
      email: "club@test.sk",
      isAdmin: false,
      isVerified: true,
    });
    await setDoc(doc(db, "users", BACHLEDKA_ADMIN), {
      email: "bachledka@test.sk",
      isAdmin: true,
      isVerified: true,
      resortId: "Bachledka",
    });
    await setDoc(doc(db, "users", JASNA_ADMIN), {
      email: "jasna@test.sk",
      isAdmin: true,
      isVerified: true,
      resortId: "Jasna",
    });
    // Written before roles existed: isAdmin and nothing else.
    await setDoc(doc(db, "users", LEGACY_ADMIN), {
      email: "legacy@test.sk",
      isAdmin: true,
      isVerified: true,
    });
    await setDoc(doc(db, "users", SYSADMIN), {
      email: "sysadmin@test.sk",
      isAdmin: true,
      isVerified: true,
      isSuperAdmin: true,
    });

    await setDoc(doc(db, "resorts", "Bachledka"), { name: "Bachledka" });
    await setDoc(doc(db, "resorts", "Jasna"), { name: "Jasna" });
    for (const resort of ["Bachledka", "Jasna"]) {
      await setDoc(doc(db, "resorts", resort, "courses", "zjazdovka"), {
        name: "Zjazdovka",
        capacity: 2,
      });
      await setDoc(
        doc(db, "resorts", resort, "courses", "zjazdovka", "seasons", "s1"),
        {
          season: "2026/2027",
          startDate: "2026-10-01",
          endDate: "2027-04-30",
          weeks: [],
        }
      );
      await setDoc(doc(db, "trainings", `t-${resort}`), {
        resortId: resort,
        courseId: "zjazdovka",
        startAt: soon(),
        status: "pending",
        participantUids: [CLUB],
      });
      await setDoc(doc(db, "closures", `c-${resort}`), {
        resortId: resort,
        courseId: "zjazdovka",
        date: "2026-12-01",
      });
    }
  });
});

const newSeason = {
  season: "2027/2028",
  startDate: "2027-10-01",
  endDate: "2028-04-30",
  weeks: [],
};

const slope = { name: "Nova", capacity: 1 };

describe("bringing a resort into the system", () => {
  test("the superadministrator can", async () => {
    await assertSucceeds(
      setDoc(doc(sysadmin, "resorts", "Donovaly"), { name: "Donovaly" })
    );
  });

  test("a resort administrator cannot, not even one of their own", async () => {
    await assertFails(
      setDoc(doc(bachledka, "resorts", "Donovaly"), { name: "Donovaly" })
    );
  });

  test("and cannot delete a resort either, their own included", async () => {
    // One write would put its slopes, its calendars and every booking on them
    // out of reach.
    await assertFails(deleteDoc(doc(bachledka, "resorts", "Bachledka")));
    await assertSucceeds(deleteDoc(doc(sysadmin, "resorts", "Jasna")));
  });

  test("a resort administrator can still rename their own", async () => {
    await assertSucceeds(
      updateDoc(doc(bachledka, "resorts", "Bachledka"), { name: "Bachledka SKI" })
    );
    await assertFails(
      updateDoc(doc(bachledka, "resorts", "Jasna"), { name: "Nie moje" })
    );
  });
});

describe("slopes and season calendars", () => {
  test("a resort administrator works on their own resort", async () => {
    await assertSucceeds(
      setDoc(doc(bachledka, "resorts", "Bachledka", "courses", "nova"), slope)
    );
    await assertSucceeds(
      setDoc(
        doc(bachledka, "resorts", "Bachledka", "courses", "zjazdovka", "seasons", "s2"),
        newSeason
      )
    );
  });

  test("and cannot touch another resort's", async () => {
    await assertFails(
      setDoc(doc(bachledka, "resorts", "Jasna", "courses", "nova"), slope)
    );
    await assertFails(
      deleteDoc(doc(bachledka, "resorts", "Jasna", "courses", "zjazdovka"))
    );
    await assertFails(
      setDoc(
        doc(bachledka, "resorts", "Jasna", "courses", "zjazdovka", "seasons", "s2"),
        newSeason
      )
    );
    await assertFails(
      deleteDoc(
        doc(bachledka, "resorts", "Jasna", "courses", "zjazdovka", "seasons", "s1")
      )
    );
  });

  test("the superadministrator works on both", async () => {
    await assertSucceeds(
      setDoc(doc(sysadmin, "resorts", "Jasna", "courses", "nova"), slope)
    );
    await assertSucceeds(
      setDoc(
        doc(sysadmin, "resorts", "Bachledka", "courses", "zjazdovka", "seasons", "s2"),
        newSeason
      )
    );
  });

  test("a club still cannot create a slope anywhere", async () => {
    await assertFails(
      setDoc(doc(club, "resorts", "Bachledka", "courses", "nova"), slope)
    );
  });
});

describe("other people's bookings", () => {
  test("a resort administrator cancels on their own resort only", async () => {
    await assertFails(deleteDoc(doc(bachledka, "trainings", "t-Jasna")));
    await assertSucceeds(deleteDoc(doc(bachledka, "trainings", "t-Bachledka")));
  });

  test("and confirms on their own resort only", async () => {
    await assertFails(
      updateDoc(doc(bachledka, "trainings", "t-Jasna"), {
        status: "confirmed",
        confirmedBy: "resort",
      })
    );
    await assertSucceeds(
      updateDoc(doc(bachledka, "trainings", "t-Bachledka"), {
        status: "confirmed",
        confirmedBy: "resort",
      })
    );
  });

  test("booking for a club happens on their own resort only", async () => {
    // An admin books on a club's behalf, so the writer is not among the
    // participants — which is exactly the branch the resort check guards.
    const booking = (resortId) => ({
      resortId,
      courseId: "zjazdovka",
      startAt: soon(),
      status: "pending",
      participantUids: [CLUB],
    });
    await assertFails(
      setDoc(doc(bachledka, "trainings", "new-jasna"), booking("Jasna"))
    );
    await assertSucceeds(
      setDoc(doc(bachledka, "trainings", "new-bachledka"), booking("Bachledka"))
    );
  });

  test("the superadministrator cancels on either", async () => {
    await assertSucceeds(deleteDoc(doc(sysadmin, "trainings", "t-Jasna")));
    await assertSucceeds(deleteDoc(doc(sysadmin, "trainings", "t-Bachledka")));
  });
});

describe("closing a trail", () => {
  test("only on the resort you run", async () => {
    const closure = (resortId) => ({
      resortId,
      courseId: "zjazdovka",
      date: "2026-12-02",
      lineNumber: 1,
    });
    await assertFails(
      setDoc(doc(bachledka, "closures", "new-jasna"), closure("Jasna"))
    );
    await assertSucceeds(
      setDoc(doc(bachledka, "closures", "new-bachledka"), closure("Bachledka"))
    );
    await assertFails(deleteDoc(doc(bachledka, "closures", "c-Jasna")));
    await assertSucceeds(deleteDoc(doc(bachledka, "closures", "c-Bachledka")));
  });
});

describe("handing out roles", () => {
  test("the superadministrator makes somebody a resort administrator", async () => {
    await assertSucceeds(
      updateDoc(doc(sysadmin, "users", CLUB), {
        isAdmin: true,
        isSuperAdmin: false,
        resortId: "Bachledka",
      })
    );
  });

  // The writes the admin screen sends: all three fields, every time.
  const asClub = { isAdmin: false, isSuperAdmin: false, resortId: null };
  const adminOf = (resortId) => ({ isAdmin: true, isSuperAdmin: false, resortId });

  test("an administrator makes a club an administrator of their own resort", async () => {
    await assertSucceeds(
      updateDoc(doc(bachledka, "users", CLUB), adminOf("Bachledka"))
    );
  });

  test("and takes it back", async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      updateDoc(doc(ctx.firestore(), "users", CLUB), adminOf("Bachledka"))
    );
    await assertSucceeds(updateDoc(doc(bachledka, "users", CLUB), asClub));
  });

  test("but grants nothing past an administrator of their own resort", async () => {
    // This is what the old ruleset allowed: any admin could write any user
    // document, which includes handing out the flag they were checked for.
    await assertFails(
      updateDoc(doc(bachledka, "users", CLUB), {
        isAdmin: true,
        isSuperAdmin: true,
        resortId: null,
      })
    );
    await assertFails(updateDoc(doc(bachledka, "users", CLUB), adminOf("Jasna")));
    // No resort named would reach every resort.
    await assertFails(updateDoc(doc(bachledka, "users", CLUB), adminOf(null)));
    await assertFails(updateDoc(doc(bachledka, "users", CLUB), { isAdmin: true }));
  });

  test("and cannot touch another resort's administrator, or the superadministrator", async () => {
    await assertFails(updateDoc(doc(bachledka, "users", JASNA_ADMIN), asClub));
    await assertFails(updateDoc(doc(bachledka, "users", SYSADMIN), asClub));
    await assertFails(
      updateDoc(doc(bachledka, "users", SYSADMIN), adminOf("Bachledka"))
    );
  });

  test("a role change carries nothing else with it", async () => {
    await assertFails(
      updateDoc(doc(bachledka, "users", CLUB), {
        ...adminOf("Bachledka"),
        isVerified: false,
      })
    );
  });

  test("an administrator cannot change their own role", async () => {
    await assertFails(
      updateDoc(doc(bachledka, "users", BACHLEDKA_ADMIN), { isSuperAdmin: true })
    );
    await assertFails(
      updateDoc(doc(bachledka, "users", BACHLEDKA_ADMIN), { resortId: "Jasna" })
    );
    await assertFails(updateDoc(doc(bachledka, "users", BACHLEDKA_ADMIN), asClub));
  });

  test("but can still fix a club's details", async () => {
    await assertSucceeds(
      updateDoc(doc(bachledka, "users", CLUB), { tel_number: "0900123456" })
    );
  });

  test("a club cannot promote itself", async () => {
    await assertFails(updateDoc(doc(club, "users", CLUB), { isAdmin: true }));
    await assertFails(updateDoc(doc(club, "users", CLUB), { isSuperAdmin: true }));
    await assertFails(
      updateDoc(doc(club, "users", CLUB), { resortId: "Bachledka" })
    );
  });

  test("a club can still edit its own profile", async () => {
    await assertSucceeds(
      updateDoc(doc(club, "users", CLUB), { sportClub: "SKI Team" })
    );
  });

  test("registration cannot arrive pre-promoted", async () => {
    const fresh = env
      .authenticatedContext("fresh-uid", { email: "fresh@test.sk" })
      .firestore();
    await assertFails(
      setDoc(doc(fresh, "users", "fresh-uid"), {
        email: "fresh@test.sk",
        isAdmin: false,
        isSuperAdmin: true,
      })
    );
    await assertFails(
      setDoc(doc(fresh, "users", "fresh-uid"), {
        email: "fresh@test.sk",
        isAdmin: false,
        resortId: "Bachledka",
      })
    );
    await assertSucceeds(
      setDoc(doc(fresh, "users", "fresh-uid"), {
        ...profile,
        email: "fresh@test.sk",
        isAdmin: false,
        isVerified: false,
      })
    );
  });
});

/**
 * The profile a registration writes. Mirrors `registrationProblems` in
 * src/services/registration.ts. Every refusal below made an account when it
 * was clicked through the real form on 2026-12-17, or could have by skipping
 * the form.
 */
const profile = {
  firstName: "Ľubomír",
  secondName: "Novák",
  tel_number: "+48501234567",
  sportClub: "TZN/Grodecki Ski Team",
  ZSL_code: "",
};

describe("registration writes a sound profile", () => {
  const ctx = () =>
    env.authenticatedContext("reg-uid", { email: "reg@test.sk" }).firestore();
  const register = (over) =>
    setDoc(doc(ctx(), "users", "reg-uid"), {
      ...profile,
      email: "reg@test.sk",
      isAdmin: false,
      isVerified: false,
      ...over,
    });

  test("a valid one is accepted", async () => {
    await assertSucceeds(register({}));
    await env.clearFirestore();
    await assertSucceeds(register({ ZSL_code: "123456" }));
  });

  test("it cannot arrive verified — that skipped the e-mail entirely", async () => {
    await assertFails(register({ isVerified: true }));
  });

  test("the e-mail is the one Auth has for the account", async () => {
    await assertFails(register({ email: "someone-else@test.sk" }));
  });

  test("in any case — the old bundle stored it as typed", async () => {
    await assertSucceeds(register({ email: "REG@Test.sk" }));
  });

  test("names and club: not blank, not markup, not endless", async () => {
    await assertFails(register({ firstName: "   " }));
    await assertFails(register({ secondName: "" }));
    await assertFails(register({ sportClub: "   " }));
    await assertFails(register({ firstName: "<b>Hack</b>" }));
    await assertFails(register({ firstName: "A".repeat(51) }));
    await assertFails(register({ sportClub: "K".repeat(81) }));
  });

  test("phone and ZSL number keep their shape", async () => {
    await assertFails(register({ tel_number: "0905111222" }));
    await assertFails(register({ tel_number: "+048501234567" }));
    await assertFails(register({ ZSL_code: "12" }));
    await assertFails(register({ ZSL_code: "12a" }));
  });

  test("nothing rides along with it", async () => {
    await assertFails(register({ note: "x" }));
  });
});

describe("a club editing its own profile", () => {
  test("is held to the same rules on what it changes", async () => {
    await assertSucceeds(updateDoc(doc(club, "users", CLUB), { sportClub: "SK Kút" }));
    await assertFails(updateDoc(doc(club, "users", CLUB), { sportClub: "   " }));
    await assertFails(updateDoc(doc(club, "users", CLUB), { tel_number: "123" }));
  });

  test("cannot change the address its account was made for", async () => {
    await assertFails(updateDoc(doc(club, "users", CLUB), { email: "other@test.sk" }));
  });
});

describe("an administrator nobody has assigned a resort to", () => {
  test("keeps the reach every admin had before roles existed", async () => {
    // Deliberate. Every admin account in the database predates this ruleset,
    // and turning them into administrators of nothing on the day it shipped
    // would have locked each resort out of its own calendar.
    await assertSucceeds(
      setDoc(doc(legacy, "resorts", "Jasna", "courses", "nova"), slope)
    );
    await assertSucceeds(deleteDoc(doc(legacy, "trainings", "t-Bachledka")));
  });

  test("but still cannot create a resort, or make an administrator like itself", async () => {
    await assertFails(
      setDoc(doc(legacy, "resorts", "Donovaly"), { name: "Donovaly" })
    );
    await assertFails(updateDoc(doc(legacy, "users", CLUB), { isAdmin: true }));
    await assertFails(
      updateDoc(doc(legacy, "users", CLUB), {
        isAdmin: true,
        isSuperAdmin: false,
        resortId: null,
      })
    );
    // A named resort is within its reach, like everything else is.
    await assertSucceeds(
      updateDoc(doc(legacy, "users", CLUB), {
        isAdmin: true,
        isSuperAdmin: false,
        resortId: "Jasna",
      })
    );
  });
});

describe("resorts whose administrator is somebody else", () => {
  test("the other administrator is refused in both directions", async () => {
    // The same assertions from the other side, so a rule that happens to name
    // one resort somewhere cannot pass by accident.
    await assertSucceeds(
      setDoc(doc(jasna, "resorts", "Jasna", "courses", "nova"), slope)
    );
    await assertFails(
      setDoc(doc(jasna, "resorts", "Bachledka", "courses", "nova"), slope)
    );
  });
});
