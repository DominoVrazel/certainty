/**
 * What it costs to delete a resort.
 *
 *   npm run test:unit
 *
 * The widest delete in the app. Nothing in Firestore ties a booking to its
 * resort beyond a string, and a subcollection outlives the document above it,
 * so the guard and the cascade are the only things between "remove the resort
 * I typed wrong" and a database full of records nothing can reach.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  contactFrom,
  notifyOnBooking,
  whyResortNotDeletable,
} from "../src/services/policy.ts";

describe("deleting a resort", () => {
  test("an empty one goes", () => {
    assert.equal(whyResortNotDeletable({ trainings: 0, closures: 0 }), null);
  });

  test("its own slopes and calendars do not stop it", () => {
    // They are the resort's and go with it. A resort created by mistake
    // usually has one of each, and refusing over those would leave no way to
    // undo the typo.
    assert.equal(
      whyResortNotDeletable({ trainings: 0, closures: 0, courses: 3 }),
      null
    );
  });

  test("a booking does, and the message says the number", () => {
    const why = whyResortNotDeletable({ trainings: 1410, closures: 0 });
    assert.match(why ?? "", /1410/);
    assert.match(why ?? "", /nemožno zmazať/);
  });

  test("closures alone are enough", () => {
    assert.match(
      whyResortNotDeletable({ trainings: 0, closures: 2 }) ?? "",
      /uzávierok/
    );
  });

  test("and the way out is named rather than implied", () => {
    // "You cannot" without "here is what you can do instead" is the version
    // of this message that generates a phone call.
    assert.match(
      whyResortNotDeletable({ trainings: 5, closures: 0 }) ?? "",
      /sezónne kalendáre/
    );
  });
});

describe("the contact a resort's banner shows", () => {
  test("is what the resort set", () => {
    assert.deepEqual(
      contactFrom({ email: "mail@x.sk", contact: { email: " a@b.sk ", phone: "0900 1" } }),
      { email: "a@b.sk", phone: "0900 1" }
    );
  });

  test("falls back to the booking address when never set", () => {
    assert.deepEqual(contactFrom({ email: "skola@x.sk" }), {
      email: "skola@x.sk",
      phone: "",
    });
    assert.deepEqual(contactFrom(null), { email: "", phone: "" });
  });

  test("once set, an empty address stays empty", () => {
    assert.deepEqual(contactFrom({ email: "skola@x.sk", contact: { email: "" } }), {
      email: "",
      phone: "",
    });
  });
});

describe("telling the resort about a new booking", () => {
  test("a resort that never said otherwise is told", () => {
    // Every resort predates the switch, and silence is not something to
    // inherit by accident.
    assert.equal(notifyOnBooking({}), true);
    assert.equal(notifyOnBooking(null), true);
    assert.equal(notifyOnBooking({ notifyOnBooking: true }), true);
  });

  test("only an explicit no turns it off", () => {
    assert.equal(notifyOnBooking({ notifyOnBooking: false }), false);
    // Not a string, not a zero: the switch writes a boolean, and anything
    // else is a document somebody else wrote.
    assert.equal(notifyOnBooking({ notifyOnBooking: "nie" }), true);
  });
});
