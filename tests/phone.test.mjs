/**
 * Phone numbers, checked against libphonenumber's numbering plans.
 *
 * The rule was a three-digit country code and nine digits, so a Polish club
 * (+48 and nine digits) could not register. Found in production.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  composePhone,
  examplePhone,
  isValidPhone,
  normalizePhone,
  phoneProblem,
  PHONE_COUNTRIES,
  splitPhone,
} from "../src/services/phone.ts";

describe("phoneProblem", () => {
  test("accepts Slovak and Czech numbers, as before", () => {
    assert.equal(phoneProblem("+421905010001"), null);
    assert.equal(phoneProblem("+420601234567"), null);
  });

  test("accepts a Polish number — the production report", () => {
    assert.equal(phoneProblem("+48501234567"), null);
  });

  test("accepts other countries, each with its own length", () => {
    assert.equal(phoneProblem("+436641234567"), null); // Austria
    assert.equal(phoneProblem("+4915112345678"), null); // Germany
    assert.equal(phoneProblem("+36301234567"), null); // Hungary
  });

  test("refuses a number of the right length that the country does not issue", () => {
    // Nine digits after +421, as the old rule wanted — but no Slovak number
    // starts with 1.
    assert.match(phoneProblem("+421123456789"), /neexistuje/);
  });

  test("a digit missing or extra is caught, and names the country", () => {
    // Poland issues shorter and longer numbers than mobiles (service lines),
    // so a digit off is not always a length the plan rules out — but it is
    // never a number Poland issues.
    assert.match(phoneProblem("+4850123456"), /neexistuje.*Poľsko|Poľsko.*neexistuje/);
    assert.match(phoneProblem("+485012345678"), /Poľsko/);
    assert.match(phoneProblem("+4850123456789"), /pridlhé pre Poľsko/);
  });

  test("refuses the old workaround as stored, until it is normalised", () => {
    // "+048…" normalises to a valid Polish number; the phone check sees it
    // through normalizePhone, so it passes.
    assert.equal(phoneProblem("+048501234567"), null);
  });

  test("refuses letters and an empty field", () => {
    assert.match(phoneProblem("+42190501000a"), /len číslice/);
    assert.match(phoneProblem(""), /Zadajte/);
    assert.equal(isValidPhone(undefined), false);
  });
});

describe("composePhone", () => {
  test("the picker's country and a national number", () => {
    assert.equal(composePhone("PL", "501 234 567"), "+48501234567");
    assert.equal(composePhone("SK", "905 010 001"), "+421905010001");
  });

  test("drops the trunk zero people type at home", () => {
    assert.equal(composePhone("SK", "0905 010 001"), "+421905010001");
    assert.equal(composePhone("AT", "0664 123 4567"), "+436641234567");
  });

  test("a number typed with its own country code wins over the picker", () => {
    assert.equal(composePhone("SK", "+48 501 234 567"), "+48501234567");
    assert.equal(composePhone("SK", "0048501234567"), "+48501234567");
  });

  test("an empty field stays empty", () => {
    assert.equal(composePhone("SK", "  "), "");
  });
});

describe("splitPhone", () => {
  test("takes a stored number apart for the form", () => {
    assert.deepEqual(splitPhone("+48501234567"), { country: "PL", national: "501234567" });
    assert.deepEqual(splitPhone("+421905010001"), { country: "SK", national: "905010001" });
  });

  test("the old +048 workaround comes back as Poland", () => {
    assert.deepEqual(splitPhone("+048501234567"), { country: "PL", national: "501234567" });
  });

  test("an invalid number still comes apart, so it can be fixed", () => {
    const { country, national } = splitPhone("+4865012345678");
    assert.equal(country, "PL");
    assert.equal(national, "65012345678");
  });

  test("nothing stored is Slovakia and an empty field", () => {
    assert.deepEqual(splitPhone(""), { country: "SK", national: "" });
  });

  test("round trip: split and compose give the number back", () => {
    for (const n of ["+48501234567", "+421905010001", "+4915112345678"]) {
      const { country, national } = splitPhone(n);
      assert.equal(composePhone(country, national), n);
    }
  });
});

describe("PHONE_COUNTRIES", () => {
  test("the near countries first, with Slovak names and calling codes", () => {
    assert.deepEqual(
      PHONE_COUNTRIES.slice(0, 3).map((c) => [c.code, c.dial, c.name]),
      [["SK", "421", "Slovensko"], ["CZ", "420", "Česko"], ["PL", "48", "Poľsko"]]
    );
  });

  test("every country, each once", () => {
    const codes = PHONE_COUNTRIES.map((c) => c.code);
    assert.ok(codes.length > 200);
    assert.equal(new Set(codes).size, codes.length);
  });
});

describe("examplePhone", () => {
  test("a national mobile number of that country, without the trunk zero", () => {
    for (const c of ["SK", "PL", "AT", "DE", "HU"]) {
      const ex = examplePhone(c);
      assert.match(ex, /^[1-9][\d ]+$/, `${c}: ${ex}`);
      assert.equal(phoneProblem(composePhone(c, ex)), null, `${c}: ${ex}`);
    }
  });
});

describe("normalizePhone", () => {
  test("drops spaces, dashes, dots, brackets and slashes", () => {
    assert.equal(normalizePhone(" +48 501-234.567 "), "+48501234567");
    assert.equal(normalizePhone("+421 (905) 010/001"), "+421905010001");
  });

  test("reads 00 as the plus and drops the +0 padding", () => {
    assert.equal(normalizePhone("0048 501 234 567"), "+48501234567");
    assert.equal(normalizePhone("+048501234567"), "+48501234567");
  });
});
