/**
 * Who may administer what.
 *
 *   npm run test:unit
 *
 * The pure half of the role model. `firestore.rules` mirrors these same
 * decisions and `tests/rules-roles.test.mjs` proves the mirror holds; this
 * file is what the screens are built on.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  administeredResorts,
  fixedResort,
  identityFrom,
  mayAdminister,
  mayAssignRoles,
  mayChangeRole,
  mayGrant,
  mayCreateResorts,
  needsResortAssignment,
  NOBODY,
} from "../src/services/roles.ts";

const RESORTS = [
  { id: "Bachledka", name: "Bachledka" },
  { id: "Jasna", name: "Jasná" },
];

const club = identityFrom({ isAdmin: false });
const bachledka = identityFrom({ isAdmin: true, resortId: "Bachledka" });
const sysadmin = identityFrom({ isSuperAdmin: true });
const legacy = identityFrom({ isAdmin: true });

describe("reading a role off a user document", () => {
  test("a missing document is nobody", () => {
    assert.deepEqual(identityFrom(null), NOBODY);
    assert.deepEqual(identityFrom(undefined), NOBODY);
  });

  test("a superadministrator is an administrator too", () => {
    // Every isAdmin check in the app has to stay true for them, or the admin
    // screen is not reachable at all.
    assert.equal(sysadmin.isAdmin, true);
  });

  test("a superadministrator is not tied to one resort", () => {
    const both = identityFrom({ isSuperAdmin: true, resortId: "Bachledka" });
    assert.equal(both.resortId, null);
  });

  test("a blank resortId is no resort, not a resort called empty", () => {
    assert.equal(identityFrom({ isAdmin: true, resortId: "   " }).resortId, null);
  });

  test("flags are read strictly, not for truthiness", () => {
    // These arrive from Firestore, where the field could be the string "true"
    // — which must not be enough to administer anything.
    assert.equal(identityFrom({ isAdmin: "true" }).isAdmin, false);
    assert.equal(identityFrom({ isSuperAdmin: 1 }).isSuperAdmin, false);
  });
});

describe("creating resorts and handing them out", () => {
  test("only the superadministrator", () => {
    assert.equal(mayCreateResorts(sysadmin), true);
    assert.equal(mayAssignRoles(sysadmin), true);
    for (const who of [bachledka, legacy, club, NOBODY]) {
      assert.equal(mayCreateResorts(who), false);
      assert.equal(mayAssignRoles(who), false);
    }
  });
});

describe("changing somebody's role", () => {
  const jasna = identityFrom({ isAdmin: true, resortId: "Jasna" });
  const bachledkaAdmin = identityFrom({ isAdmin: true, resortId: "Bachledka" });

  test("a resort administrator reaches clubs and their own resort's administrators", () => {
    assert.equal(mayChangeRole(bachledka, club, false), true);
    assert.equal(mayChangeRole(bachledka, bachledkaAdmin, false), true);
    assert.equal(mayChangeRole(bachledka, jasna, false), false);
    assert.equal(mayChangeRole(bachledka, legacy, false), false);
    assert.equal(mayChangeRole(bachledka, sysadmin, false), false);
  });

  test("but never their own account", () => {
    assert.equal(mayChangeRole(bachledka, bachledka, true), false);
    assert.equal(mayChangeRole(sysadmin, sysadmin, true), true);
  });

  test("and grants at most an administrator of their own resort", () => {
    assert.equal(mayGrant(bachledka, club), true);
    assert.equal(mayGrant(bachledka, bachledkaAdmin), true);
    assert.equal(mayGrant(bachledka, jasna), false);
    assert.equal(mayGrant(bachledka, legacy), false);
    assert.equal(mayGrant(bachledka, sysadmin), false);
  });

  test("the superadministrator grants anything, and a club nothing", () => {
    for (const next of [club, bachledkaAdmin, legacy, sysadmin]) {
      assert.equal(mayGrant(sysadmin, next), true);
      assert.equal(mayGrant(club, next), false);
    }
    assert.equal(mayChangeRole(club, club, false), false);
  });
});

describe("administering one resort", () => {
  test("a resort administrator reaches their own and no other", () => {
    assert.equal(mayAdminister(bachledka, "Bachledka"), true);
    assert.equal(mayAdminister(bachledka, "Jasna"), false);
  });

  test("and nothing at all without a resort named", () => {
    assert.equal(mayAdminister(bachledka, null), false);
    assert.equal(mayAdminister(bachledka, undefined), false);
    assert.equal(mayAdminister(bachledka, ""), false);
  });

  test("a superadministrator reaches every resort", () => {
    assert.equal(mayAdminister(sysadmin, "Bachledka"), true);
    assert.equal(mayAdminister(sysadmin, "Jasna"), true);
  });

  test("a club reaches none", () => {
    assert.equal(mayAdminister(club, "Bachledka"), false);
    assert.equal(mayAdminister(NOBODY, "Bachledka"), false);
  });

  test("an administrator with no resort keeps the old reach, and is flagged", () => {
    // Every admin account predates the role split. Locking them out of the
    // resort they actually run was the worse failure, so they keep it — and
    // the screen says so until a superadministrator assigns one.
    assert.equal(mayAdminister(legacy, "Bachledka"), true);
    assert.equal(mayAdminister(legacy, "Jasna"), true);
    assert.equal(needsResortAssignment(legacy), true);
    assert.equal(needsResortAssignment(bachledka), false);
    assert.equal(needsResortAssignment(sysadmin), false);
    assert.equal(needsResortAssignment(club), false);
  });
});

describe("what the screen shows", () => {
  test("a resort administrator sees only their own resort", () => {
    assert.deepEqual(
      administeredResorts(bachledka, RESORTS).map((r) => r.id),
      ["Bachledka"]
    );
  });

  test("a superadministrator sees all of them", () => {
    assert.equal(administeredResorts(sysadmin, RESORTS).length, 2);
  });

  test("the dropdown disappears only when there is nothing to choose", () => {
    assert.equal(fixedResort(bachledka, RESORTS)?.id, "Bachledka");
    assert.equal(fixedResort(sysadmin, RESORTS), null);
    assert.equal(fixedResort(legacy, RESORTS), null);
    assert.equal(fixedResort(club, RESORTS), null);
  });

  test("a resort that is not loaded yet is not a fixed resort", () => {
    // The role arrives before the resort list on a cold load. Returning a
    // half-built object here would put an empty name on the screen.
    assert.equal(fixedResort(bachledka, []), null);
  });
});
