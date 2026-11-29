/**
 * What the app asks of a password.
 *
 * The rule lived twice, as a regex whose trailing character class
 * `[a-zA-Z\d]{6,}` forbade every symbol while the message beside it listed
 * three requirements and said nothing about that. A password with an `@`
 * met all three and was refused anyway — found in production by a user
 * resetting their own password, and the kind of mismatch between the
 * visible rule and the enforced one this codebase keeps producing.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { passwordProblem, PASSWORD_RULE } from "../src/services/password.ts";

const ok = (pw) => assert.equal(passwordProblem(pw), null, `malo prejsť: ${pw}`);
const no = (pw) =>
  assert.equal(passwordProblem(pw), PASSWORD_RULE, `nemalo prejsť: ${pw}`);

describe("the password rule", () => {
  test("letters of both cases and a digit, six characters or more", () => {
    ok("Abcde1");
    ok("Heslo123");
  });

  test("symbols are allowed, which is the whole point", () => {
    // Each of these met every requirement the message lists and was
    // refused by the old regex.
    ok("H@ndvank6220");
    ok("Spr@vne Heslo 1");
    ok("Čerešňa1x#");
  });

  test("a missing piece is refused", () => {
    no("abcde1"); // no capital
    no("ABCDE1"); // no lower case
    no("Abcdef"); // no digit
    no("Abc1"); // too short
    no("");
  });
});
