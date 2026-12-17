/**
 * Phone numbers: which countries the picker offers, and whether a number is
 * one that can really be dialled.
 *
 * It was two copies of
 *
 *   /^\+\d{3}\d{9}$/
 *
 * in registration and in Nastavenia účtu: a plus, a three-digit country code
 * and exactly nine digits. That is Slovakia (+421) and Czechia (+420) and
 * almost nobody else — a Polish number, +48 and nine digits, is refused.
 * Reported from production by a Polish club.
 *
 * It never worked; it was worked around. The rule is unchanged since
 * 2024-12-11, and the three Polish accounts in production got in by bending
 * their number to fit it — two as "+048…", one with a digit too many — so
 * the stored numbers are not ones a resort could dial.
 *
 * The forms now ask for the country from a picker and the number beside it,
 * and the number is checked against libphonenumber's metadata (Google's
 * numbering plans, the `max` set): length *and* the digit patterns each
 * country actually issues, mobile and fixed line. A length check alone would
 * accept +421 123 456 789, which no Slovak operator hands out.
 *
 * Stored as before: E.164, "+" and digits, so nothing that reads
 * `tel_number` (the resort's mails, the admin's lists, `tel:` links) changes.
 *
 * Pure — no Firebase, no DOM — so `tests/phone.test.mjs` runs it in Node.
 */
import examples from "libphonenumber-js/mobile/examples";
import {
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  parsePhoneNumberFromString,
  validatePhoneNumberLength,
  type CountryCode,
} from "libphonenumber-js/max";

export type { CountryCode };

export interface PhoneCountry {
  code: CountryCode;
  /** Calling code without the plus: "421". */
  dial: string;
  /** In Slovak: "Poľsko". */
  name: string;
}

export const DEFAULT_COUNTRY: CountryCode = "SK";

/**
 * Listed first, in this order: where the clubs on the calendar come from.
 * Everything else follows alphabetically.
 */
const NEAR: CountryCode[] = ["SK", "CZ", "PL", "AT", "HU", "DE", "SI", "IT", "CH", "UA"];

const regionName = (() => {
  try {
    const names = new Intl.DisplayNames(["sk"], { type: "region" });
    return (code: string) => names.of(code) ?? code;
  } catch {
    return (code: string) => code;
  }
})();

/** Every country libphonenumber knows, the near ones first. */
export const PHONE_COUNTRIES: PhoneCountry[] = (() => {
  const all = getCountries().map((code) => ({
    code,
    dial: getCountryCallingCode(code),
    name: regionName(code),
  }));
  const near = NEAR.map((c) => all.find((x) => x.code === c)!).filter(Boolean);
  const rest = all
    .filter((x) => !NEAR.includes(x.code))
    .sort((a, b) => a.name.localeCompare(b.name, "sk"));
  return [...near, ...rest];
})();

export const countryName = (code: CountryCode) => regionName(code);

/**
 * A mobile number of that country, written the way people there write it
 * without the calling code — "905 123 456" for Slovakia, "512 345 678" for
 * Poland. The field's placeholder, so the length to aim for is visible.
 */
export function examplePhone(country: CountryCode): string {
  // Off the international form, not the national one: trunk prefixes are
  // not always a single 0 (Hungary's is 06), so stripping one is a guess.
  return getExampleNumber(country, examples)?.formatInternational().replace(/^\+\d+\s*/, "") ?? "";
}

/**
 * What people type, cleaned: spaces, dashes, dots, brackets and slashes go,
 * a leading "00" is the plus written another way, and "+0…" loses its
 * zeros — no calling code starts with one, and "+048…" is exactly what the
 * old rule made Polish clubs write.
 */
export function normalizePhone(raw: string | null | undefined): string {
  const compact = (raw ?? "").replace(/[\s\-.()/]/g, "");
  if (compact.startsWith("00")) return `+${compact.slice(2)}`;
  return compact.replace(/^\+0+/, "+");
}

/** The country whose calling code a stored number starts with. */
function countryOfDial(dial: string | undefined): CountryCode | undefined {
  if (!dial) return undefined;
  if (dial === getCountryCallingCode(DEFAULT_COUNTRY)) return DEFAULT_COUNTRY;
  return PHONE_COUNTRIES.find((c) => c.dial === dial)?.code;
}

/**
 * A stored number taken apart for the form: the picker's country and the
 * digits after the calling code. A number that is not valid still comes
 * apart as well as it can, so a club sees what it once typed and can fix it.
 */
export function splitPhone(stored: string | null | undefined): {
  country: CountryCode;
  national: string;
} {
  const clean = normalizePhone(stored);
  if (!clean) return { country: DEFAULT_COUNTRY, national: "" };

  const parsed = parsePhoneNumberFromString(clean);
  if (parsed) {
    const country = parsed.country ?? countryOfDial(parsed.countryCallingCode);
    if (country) return { country, national: parsed.nationalNumber };
  }
  // Calling codes are one to three digits; take the longest that matches.
  if (clean.startsWith("+")) {
    for (const len of [3, 2, 1]) {
      const country = countryOfDial(clean.slice(1, 1 + len));
      if (country) return { country, national: clean.slice(1 + len) };
    }
  }
  return { country: DEFAULT_COUNTRY, national: clean.replace(/^\+/, "") };
}

/**
 * The picker's country and the typed number, as one stored string.
 *
 * The number may be typed nationally, with the trunk zero ("0905 010 001")
 * or without it; libphonenumber knows which countries have one. Typed with
 * its own "+…" or "00…" it wins over the picker — that is what the person
 * meant.
 */
export function composePhone(country: CountryCode, typed: string): string {
  const clean = normalizePhone(typed);
  if (!/\d/.test(clean)) return "";
  if (clean.startsWith("+")) return clean;
  const parsed = parsePhoneNumberFromString(clean, country);
  return parsed ? parsed.number : `+${getCountryCallingCode(country)}${clean.replace(/\D/g, "")}`;
}

/**
 * What is wrong with a stored number, in words a club can act on, or null
 * when it is one that country really issues.
 */
export function phoneProblem(stored: string | null | undefined): string | null {
  const clean = normalizePhone(stored);
  if (!clean) return "Zadajte telefónne číslo.";
  if (!/^\+\d+$/.test(clean)) return "Telefónne číslo môže obsahovať len číslice.";

  const parsed = parsePhoneNumberFromString(clean);
  if (parsed?.isValid()) return null;

  const country = parsed?.country ?? countryOfDial(parsed?.countryCallingCode);
  const where = country ? ` pre ${countryName(country)}` : "";
  switch (validatePhoneNumberLength(clean)) {
    case "TOO_SHORT":
      return `Číslo je prikrátke${where}. Skontrolujte, či v ňom nechýba číslica.`;
    case "TOO_LONG":
      return `Číslo je pridlhé${where}. Skontrolujte, či v ňom nie je číslica navyše.`;
    case "INVALID_COUNTRY":
      return "Predvoľba krajiny neexistuje. Vyberte krajinu zo zoznamu.";
    default:
      return `Toto číslo${where} neexistuje. Skontrolujte predvoľbu krajiny a počet číslic.`;
  }
}

export const isValidPhone = (stored: string | null | undefined) => phoneProblem(stored) === null;
