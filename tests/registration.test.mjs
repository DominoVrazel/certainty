/**
 * What registration asks of every field. Each case below is one that was
 * clicked through in the real form on 2026-12-17; the "was accepted" ones
 * created an account before this module existed.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  authErrorMessage,
  cleanText,
  normalizeRegistration,
  registrationProblems,
} from "../src/services/registration.ts";

const valid = {
  first_name: "Ľubomír",
  second_name: "Novák-Kováč",
  email: "klub@example.sk",
  password: "Demo1234",
  ConfirmPassword: "Demo1234",
  sport_club: "TZN/Grodecki Ski Team",
  tel_number: "+48501234567",
  ZSL_code: "",
  consent: true,
};
const problems = (over) => registrationProblems({ ...valid, ...over });

describe("a valid form", () => {
  test("has no problems", () => {
    assert.deepEqual(problems({}), {});
  });

  test("names in any alphabet, with hyphens, apostrophes and dots", () => {
    for (const n of ["Łukasz", "Müller", "O'Neill", "Anna Mária", "Jr."])
      assert.equal(problems({ first_name: n }).first_name, undefined, n);
  });

  test("club names as clubs write them", () => {
    for (const c of ["SK UNI KE 2", "LO MŠK Kežmarok", "Ski & Bike (juniori)", "KU AZS PW SNOWBOARD"])
      assert.equal(problems({ sport_club: c }).sport_club, undefined, c);
  });
});

describe("was accepted, is refused now", () => {
  test("a name, surname or club of spaces", () => {
    assert.match(problems({ first_name: "   " }).first_name, /povinné/);
    assert.match(problems({ second_name: "   " }).second_name, /povinné/);
    assert.match(problems({ sport_club: "   " }).sport_club, /povinný/);
  });

  test("markup in a name or a club", () => {
    assert.ok(problems({ first_name: "<b>Hack</b><img src=x>" }).first_name);
    assert.ok(problems({ sport_club: "<script>x</script>" }).sport_club);
  });

  test("digits and symbols for a name", () => {
    assert.ok(problems({ first_name: "12345 !!!" }).first_name);
  });

  test("a 300-letter name and a 500-letter club", () => {
    assert.match(problems({ first_name: "A".repeat(300) }).first_name, /najviac 50/);
    assert.match(problems({ sport_club: "K".repeat(500) }).sport_club, /najviac 80/);
  });

  test("a club of digits only", () => {
    assert.ok(problems({ sport_club: "12345" }).sport_club);
  });
});

describe("e-mail", () => {
  test("missing, incomplete, without @, with a space inside", () => {
    assert.match(problems({ email: "" }).email, /povinný/);
    for (const e of ["abc@", "abc.example.test", "a b@example.sk", "abc@example"])
      assert.match(problems({ email: e }).email, /platná/, e);
  });

  test("spaces around and capitals are forgiven, and stored in lower case", () => {
    const form = { ...valid, email: "  Klub@Example.SK  " };
    assert.equal(registrationProblems(form).email, undefined);
    assert.equal(normalizeRegistration(form).email, "klub@example.sk");
  });
});

describe("password", () => {
  test("weak, missing, too long", () => {
    assert.ok(problems({ password: "abc", ConfirmPassword: "abc" }).password);
    assert.match(problems({ password: "", ConfirmPassword: "" }).password, /povinné/);
    const long = "Aa1" + "x".repeat(200);
    assert.match(problems({ password: long, ConfirmPassword: long }).password, /najviac/);
  });

  test("the repeat is checked on its own field", () => {
    const p = problems({ ConfirmPassword: "Demo12345" });
    assert.equal(p.password, undefined);
    assert.match(p.ConfirmPassword, /nezhodujú/);
  });
});

describe("phone, ZSL and consent", () => {
  test("the phone goes through phone.ts", () => {
    assert.ok(problems({ tel_number: "" }).tel_number);
    assert.ok(problems({ tel_number: "+4850123456" }).tel_number);
  });

  test("ZSL: optional, 3 or 6 digits, spaces forgiven", () => {
    assert.equal(problems({ ZSL_code: "" }).ZSL_code, undefined);
    assert.equal(problems({ ZSL_code: " 123 456 " }).ZSL_code, undefined);
    assert.equal(normalizeRegistration({ ...valid, ZSL_code: " 123 456 " }).ZSL_code, "123456");
    for (const z of ["12", "1234", "12a"])
      assert.match(problems({ ZSL_code: z }).ZSL_code, /3 číslice.*6 číslic/, z);
  });

  test("no consent", () => {
    assert.ok(problems({ consent: false }).consent);
  });
});

describe("an empty form", () => {
  test("names every required field at once, not only the consent", () => {
    const p = registrationProblems({
      first_name: "", second_name: "", email: "", password: "", ConfirmPassword: "",
      sport_club: "", tel_number: "", ZSL_code: "", consent: false,
    });
    assert.deepEqual(Object.keys(p).sort(), [
      "ConfirmPassword", "consent", "email", "first_name", "password",
      "second_name", "sport_club", "tel_number",
    ]);
  });
});

describe("what is stored", () => {
  test("trimmed, inner spaces collapsed", () => {
    const n = normalizeRegistration({ ...valid, first_name: "  Anna   Mária ", sport_club: " SK  Kút " });
    assert.equal(n.first_name, "Anna Mária");
    assert.equal(n.sport_club, "SK Kút");
    assert.equal(cleanText("\t a \n b "), "a b");
  });
});

describe("authErrorMessage", () => {
  test("Slovak for the known codes, never Firebase's own English", () => {
    assert.match(authErrorMessage("auth/email-already-in-use"), /už má účet/);
    assert.match(authErrorMessage("auth/network-request-failed"), /pripojenie/);
    assert.match(authErrorMessage("auth/something-new"), /nepodarila/);
  });
});
