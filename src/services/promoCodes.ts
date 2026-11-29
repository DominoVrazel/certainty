/**
 * Whether a resort hands out ticket promo codes, and how many it has left.
 *
 * The codes live in a `promocodes` array on the resort document, each
 * `{ Code, Promo_name }`, in two kinds that are spent independently: a club
 * with a ZSL number gets a `trening_ZSL` code, everyone else a
 * `trening_WW`. So "enough codes" is a question per kind — a full pile of
 * one and none of the other still leaves half the clubs with nothing.
 *
 * Sending is a setting now because not every resort does this. Jasná is not
 * handing out codes to begin with, and before the setting existed the only
 * thing stopping it was its pile being empty — which fails silently, which
 * is the problem.
 */

/** The two kinds, as the CSV names them. */
export const PROMO_ZSL = "trening_ZSL";
export const PROMO_WW = "trening_WW";

/** Below this many of a kind, the admin is told to top up. */
export const LOW_STOCK = 5;

export interface PromoStock {
  zsl: number;
  ww: number;
  total: number;
}

export interface StoredPromoCode {
  Code?: unknown;
  Promo_name?: unknown;
}

/**
 * Whether this resort sends codes at all.
 *
 * A missing field counts as on: every resort predates the setting, and
 * Bachledka has been sending codes all along. Turning it off for everyone
 * the moment the field appeared would have stopped that silently.
 */
export function promoSendingOn(resortData: unknown): boolean {
  const data = (resortData ?? {}) as Record<string, unknown>;
  return data.promoCodesEnabled !== false;
}

/**
 * Where a club goes to spend its codes.
 *
 * It used to be one URL written into both mail templates —
 * `bachledka.skiperformance.com`. With a second resort live, a club booking
 * at Jasná would have been sent to Bachledka's shop. It belongs to the
 * resort, like its contact and its deadlines.
 *
 * Empty means no link in the mail. The codes still go out; there is simply
 * nowhere named to use them, and the admin screen says so rather than
 * letting it pass unnoticed.
 */
export function promoRedeemUrl(resortData: unknown): string {
  const data = (resortData ?? {}) as Record<string, unknown>;
  const url = typeof data.promoRedeemUrl === "string" ? data.promoRedeemUrl.trim() : "";
  return /^https?:\/\/\S+$/i.test(url) ? url : "";
}

/** How many of each kind the resort still holds. */
export function promoStock(resortData: unknown): PromoStock {
  const data = (resortData ?? {}) as Record<string, unknown>;
  const all = Array.isArray(data.promocodes)
    ? (data.promocodes as StoredPromoCode[])
    : [];
  let zsl = 0;
  let ww = 0;
  for (const entry of all) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.Promo_name === PROMO_ZSL) zsl += 1;
    else if (entry.Promo_name === PROMO_WW) ww += 1;
  }
  return { zsl, ww, total: zsl + ww };
}

/**
 * What to tell the administrator about the pile, or `null` when there is
 * nothing to say.
 *
 * Only while sending is on: a resort that does not hand out codes is not
 * short of them.
 */
export function promoStockWarning(
  stock: PromoStock,
  sendingOn: boolean
): string | null {
  if (!sendingOn) return null;

  const empty: string[] = [];
  const low: string[] = [];
  const check = (count: number, label: string) => {
    if (count === 0) empty.push(label);
    else if (count < LOW_STOCK) low.push(label);
  };
  check(stock.zsl, "pre kluby so ZSL číslom");
  check(stock.ww, "pre kluby bez ZSL čísla");

  if (empty.length === 2) {
    return "Žiadne kódy. Kluby, ktoré si objednajú lístky, nedostanú nič.";
  }
  if (empty.length === 1) {
    return `Žiadne kódy ${empty[0]}. Tie kluby nedostanú pri rezervácii nič.`;
  }
  if (low.length) {
    return `Zostáva málo kódov ${low.join(" a ")}. Oplatí sa doplniť.`;
  }
  return null;
}

/**
 * Whether the administrator should be told something about the link, or
 * `null` when there is nothing to say.
 */
export function promoRedeemWarning(
  url: string,
  sendingOn: boolean
): string | null {
  if (!sendingOn) return null;
  if (url === "") {
    return "Bez adresy sa v e-maile neukáže, kde kód uplatniť. Kódy sa pošlú aj tak.";
  }
  return null;
}

/**
 * The resort's redeem address, read at the moment a booking mail goes out.
 *
 * Only called when there are codes to send, so a booking without tickets
 * costs no extra read. Fresh rather than from page load, for the same
 * reason the booking address is: the admin may have just set it.
 */
export async function fetchPromoRedeemUrl(resortId: string): Promise<string> {
  const { doc, getDoc } = await import("firebase/firestore");
  const { db } = await import("./FirebaseService");
  try {
    const snap = await getDoc(doc(db, "resorts", resortId));
    return promoRedeemUrl(snap.exists() ? snap.data() : null);
  } catch (error) {
    console.error("Could not read the resort's promo redeem address:", error);
    return "";
  }
}

/**
 * "1 kód", "3 kódy", "1 303 kódov" — Slovak counts the noun three ways,
 * and a summary line that says "1 kódov" reads like a bug.
 */
export function codesLabel(n: number): string {
  const num = n.toLocaleString("sk-SK");
  if (n === 1) return `${num} kód`;
  if (n >= 2 && n <= 4) return `${num} kódy`;
  return `${num} kódov`;
}
