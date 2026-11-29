/**
 * What the app asks of a password, in one place.
 *
 * It was two copies of
 *
 *   /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[a-zA-Z\d]{6,}$/
 *
 * one in registration and one in the reset form, and the character class at
 * the end quietly forbade every symbol. A password with an `@` in it was
 * refused by a message that lists three requirements, all of which it met —
 * so the app pushed people towards weaker passwords than they had chosen,
 * and told them nothing about why. Found in production by a user resetting
 * their own password.
 *
 * The rule is now what the message says and nothing more: a lower-case
 * letter, an upper-case letter, a digit, and at least six characters.
 * Anything else is allowed, symbols and spaces included.
 */
export const PASSWORD_RULE =
  "Heslo musí obsahovať aspoň jedno veľké písmeno, jedno malé písmeno, " +
  "jedno číslo a musí mať minimálne 6 znakov.";

/*
 * Unicode, not `[a-z]` and `[A-Z]`: this is a Slovak app, and an ASCII
 * check tells somebody whose password starts "Čerešňa" that it has no
 * capital letter. Same fault as the symbols — the rule refusing what the
 * message plainly allows.
 */
const HAS_LOWER = /\p{Ll}/u;
const HAS_UPPER = /\p{Lu}/u;
const HAS_DIGIT = /\d/;
const MIN_LENGTH = 6;

/** The message to show, or `null` when the password is acceptable. */
export function passwordProblem(password: string): string | null {
  const ok =
    password.length >= MIN_LENGTH &&
    HAS_LOWER.test(password) &&
    HAS_UPPER.test(password) &&
    HAS_DIGIT.test(password);
  return ok ? null : PASSWORD_RULE;
}
