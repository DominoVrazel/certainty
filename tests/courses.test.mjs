/**
 * What a change to a slope would cost.
 *
 * Nothing in Firestore ties a booking to the slope it is on: the link is a
 * string, and deleting or shrinking the slope leaves the bookings behind,
 * still counted by the monthly report and no longer visible on any calendar.
 * These two functions are the only thing standing in the way, so they are
 * worth reading and testing on their own.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  wouldHideBookings,
  whyNotDeletable,
} from "../src/services/policy.ts";

const sessions = (...starts) =>
  starts.map((startTime) => ({ startTime, endTime: "99:99" }));

describe("shrinking a slope", () => {
  const booked = {
    highestLineBooked: 2,
    bookedStartTimes: ["09:00", "13:30"],
  };

  test("keeping everything is fine", () => {
    assert.equal(
      wouldHideBookings(booked, {
        capacity: 2,
        timeSessions: sessions("09:00", "11:15", "13:30"),
      }),
      null
    );
  });

  test("growing is fine", () => {
    assert.equal(
      wouldHideBookings(booked, {
        capacity: 5,
        timeSessions: sessions("09:00", "11:15", "13:30", "16:00"),
      }),
      null
    );
  });

  test("dropping a line that has bookings is refused", () => {
    const why = wouldHideBookings(booked, {
      capacity: 1,
      timeSessions: sessions("09:00", "13:30"),
    });
    assert.match(why ?? "", /trati 2/);
  });

  test("dropping a line nobody booked is allowed", () => {
    // Three lines down to two, with nothing booked above line two.
    assert.equal(
      wouldHideBookings(booked, {
        capacity: 2,
        timeSessions: sessions("09:00", "13:30"),
      }),
      null
    );
  });

  test("removing a block that has bookings is refused, and named", () => {
    const why = wouldHideBookings(booked, {
      capacity: 2,
      timeSessions: sessions("13:30"),
    });
    assert.match(why ?? "", /09:00/);
  });

  test("removing an empty block is allowed", () => {
    assert.equal(
      wouldHideBookings(booked, {
        capacity: 2,
        timeSessions: sessions("09:00", "13:30"),
      }),
      null
    );
  });

  test("a slope nobody has booked can be changed freely", () => {
    const empty = { highestLineBooked: 0, bookedStartTimes: [] };
    assert.equal(
      wouldHideBookings(empty, { capacity: 1, timeSessions: [] }),
      null
    );
  });
});

describe("deleting a slope", () => {
  test("an unused one goes", () => {
    assert.equal(whyNotDeletable({ trainings: 0, closures: 0 }), null);
  });

  test("one with bookings does not, and the message says what to do", () => {
    const why = whyNotDeletable({ trainings: 873, closures: 184 });
    assert.match(why ?? "", /873/);
    assert.match(why ?? "", /PRESUNÚŤ/);
  });

  test("closures alone are enough to stop it", () => {
    // A closure is a statement about a slope on a day. Deleting the slope
    // would leave it pointing at nothing, same as a booking.
    assert.match(whyNotDeletable({ trainings: 0, closures: 3 }) ?? "", /uzávierok/);
  });
});
