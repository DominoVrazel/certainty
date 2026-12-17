/**
 * What registration asks of every field, in one place.
 *
 * Clicked through field by field (2026-12-17), the form checked the password,
 * the phone and the ZSL number and nothing else:
 *
 * - a first name, surname or club of three spaces was a valid account, as
 *   were `<b>Hack</b><img src=x>`, "12345 !!!", 300 letters of name and a
 *   500-character club — all of them stored as typed and shown to the resort;
 * - the e-mail was stored as typed ("Reg-Upper-…@Example.TEST") while Auth
 *   keeps it in lower case, so the profile and the account disagreed;
 * - a ZSL number with a space before it was refused, and the message did not
 *   say what a ZSL number is;
 * - an empty form said only "you must consent", one complaint at a time, and
 *   a malformed e-mail got the browser's own bubble beside a stale message
 *   from the previous attempt.
 *
 * So every field has a rule here, all of them are checked at once, and the
 * form shows each problem under its own field. `firestore.rules` holds the
 * same limits on the profile document (`validProfile`), because a form only
 * stops the people who use it.
 *
 * Pure — no Firebase, no DOM — tested in `tests/registration.test.mjs`.
 */
import { passwordProblem } from "./password";
import { normalizePhone, phoneProblem } from "./phone";

export interface RegistrationForm {
  first_name: string;
  second_name: string;
  email: string;
  password: string;
  ConfirmPassword: string;
  sport_club: string;
  tel_number: string;
  ZSL_code: string;
  consent: boolean;
}

export type RegistrationField = keyof RegistrationForm;
export type RegistrationProblems = Partial<Record<RegistrationField, string>>;

/** The order the form shows its fields in, so the first problem gets focus. */
export const FIELD_ORDER: RegistrationField[] = [
  "first_name",
  "second_name",
  "email",
  "password",
  "ConfirmPassword",
  "sport_club",
  "tel_number",
  "ZSL_code",
  "consent",
];

/** Limits shared with `firestore.rules` (`validProfile`). Keep them equal. */
export const LIMITS = {
  name: 50,
  club: 80,
  email: 254,
  password: 128,
} as const;

/** Trimmed, inner runs of whitespace collapsed to one space. */
export const cleanText = (s: string | null | undefined) =>
  (s ?? "").replace(/\s+/g, " ").trim();

/** Auth keeps addresses in lower case; the profile keeps the same. */
export const normalizeEmail = (s: string | null | undefined) =>
  (s ?? "").trim().toLowerCase();

/** Spaces are how people group digits; the number is digits only. */
export const normalizeZsl = (s: string | null | undefined) =>
  (s ?? "").replace(/\s+/g, "");

/*
 * A name is letters — any alphabet, so Ľubomír, Łukasz and Müller pass — with
 * spaces, hyphens, apostrophes and dots between them ("Anna-Mária",
 * "O'Neill", "Jr."). It starts with a letter.
 */
const NAME = /^\p{L}[\p{L}\p{M} .'’-]*$/u;

/*
 * A club name has more in it: digits ("SK UNI KE 2"), slashes
 * ("TZN/Grodecki Ski Team"), ampersands, brackets, commas, quotes. What it
 * may not have is markup or control characters — it is printed into the
 * resort's screens and every booking mail.
 */
const CLUB_FORBIDDEN = /[<>{}\p{Cc}]/u;
const HAS_LETTER = /\p{L}/u;

/* Deliberately simple: something, an @, a domain with a dot and a TLD. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function nameProblem(raw: string, what: "Meno" | "Priezvisko"): string | null {
  const v = cleanText(raw);
  if (!v) return `${what} je povinné.`;
  if (v.length > LIMITS.name) return `${what} môže mať najviac ${LIMITS.name} znakov.`;
  if (!NAME.test(v))
    return `${what} môže obsahovať len písmená, medzeru, pomlčku, bodku a apostrof.`;
  return null;
}

/** The profile fields a club fills in at registration and edits later. */
export type ProfileForm = Pick<
  RegistrationForm,
  "first_name" | "second_name" | "sport_club" | "tel_number" | "ZSL_code"
>;

/**
 * The part of the rules Nastavenia účtu shares with registration, so a club
 * cannot save there what it could not register with.
 */
export function profileProblems(form: ProfileForm): RegistrationProblems {
  const p: RegistrationProblems = {};

  const first = nameProblem(form.first_name, "Meno");
  if (first) p.first_name = first;
  const second = nameProblem(form.second_name, "Priezvisko");
  if (second) p.second_name = second;

  const club = cleanText(form.sport_club);
  if (!club) p.sport_club = "Športový klub je povinný.";
  else if (club.length < 2) p.sport_club = "Názov klubu je prikrátky.";
  else if (club.length > LIMITS.club)
    p.sport_club = `Názov klubu môže mať najviac ${LIMITS.club} znakov.`;
  else if (CLUB_FORBIDDEN.test(club) || !HAS_LETTER.test(club))
    p.sport_club = "Názov klubu obsahuje nepovolené znaky.";

  const phone = phoneProblem(form.tel_number);
  if (phone) p.tel_number = phone;

  const zsl = normalizeZsl(form.ZSL_code);
  if (zsl && !/^(\d{3}|\d{6})$/.test(zsl))
    p.ZSL_code = "ZSL číslo má 3 číslice (klub) alebo 6 číslic (pretekár).";

  return p;
}

export function registrationProblems(form: RegistrationForm): RegistrationProblems {
  const p: RegistrationProblems = { ...profileProblems(form) };

  const email = normalizeEmail(form.email);
  if (!email) p.email = "E-mail je povinný.";
  else if (email.length > LIMITS.email || !EMAIL.test(email))
    p.email = "Toto nie je platná e-mailová adresa.";

  if (!form.password) p.password = "Heslo je povinné.";
  else if (form.password.length > LIMITS.password)
    p.password = `Heslo môže mať najviac ${LIMITS.password} znakov.`;
  else {
    const weak = passwordProblem(form.password);
    if (weak) p.password = weak;
  }

  if (!form.ConfirmPassword) p.ConfirmPassword = "Zopakujte heslo.";
  else if (form.password && form.ConfirmPassword !== form.password)
    p.ConfirmPassword = "Heslá sa nezhodujú.";

  if (!form.consent) p.consent = "Bez súhlasu so spracovaním údajov sa nedá zaregistrovať.";

  return p;
}

/** The values as they are stored, once `registrationProblems` is empty. */
export function normalizeRegistration(form: RegistrationForm) {
  return {
    first_name: cleanText(form.first_name),
    second_name: cleanText(form.second_name),
    email: normalizeEmail(form.email),
    password: form.password,
    sport_club: cleanText(form.sport_club),
    tel_number: normalizePhone(form.tel_number),
    ZSL_code: normalizeZsl(form.ZSL_code),
  };
}

/**
 * A Firebase Auth refusal, in Slovak. The fallback used to be the error's
 * own `message` — English, with the error code in brackets.
 */
export function authErrorMessage(code: string | undefined): string {
  switch (code) {
    case "auth/email-already-in-use":
      return "Tento e-mail už má účet. Prihláste sa, alebo si obnovte heslo.";
    case "auth/invalid-email":
      return "Toto nie je platná e-mailová adresa.";
    case "auth/weak-password":
      return "Heslo je príliš slabé.";
    case "auth/network-request-failed":
      return "Nepodarilo sa spojiť so serverom. Skontrolujte pripojenie a skúste to znova.";
    case "auth/too-many-requests":
      return "Príliš veľa pokusov. Skúste to o chvíľu znova.";
    default:
      return "Registrácia sa nepodarila. Skúste to znova.";
  }
}
