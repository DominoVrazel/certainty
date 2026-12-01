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

/* ================================================================
 *  Reading codes out of a file
 * ================================================================ */

/**
 * Reading promo codes out of what the ticketing system exports.
 *
 * The export is a sheet of fifteen columns — Skp ID, Promo name, Code,
 * External identifier, Valid from, Valid to, Promo generation group, Promo
 * group, Promo connector, Active, Restrict…, Shop tabs, Product limit, Sold
 * products, Enabled for — and the app needs exactly one of them. A booking
 * takes a code out of the resort's pile and puts it in a mail; the other
 * fourteen columns never leave the file they came in. The resort document
 * is read on every admin screen and on every booking, so carrying a
 * thousand rows of fourteen unused fields in it costs something on every
 * one of those reads for nothing.
 *
 * So: the Code column, and which of the two kinds each code is. Everything
 * else is dropped on the way in.
 *
 * Both shapes this gets fed are handled here, because they differ only in
 * how the rows arrive:
 *
 *   - CSV, which is what the screen took until now. Its header says
 *     `Promo_name`, and that is where the kind comes from.
 *   - XLSX, the export as the ticketing system actually hands it over. Its
 *     header says `Promo name`, and its value is the generation group
 *     (`ZSL_trening_2627`) rather than one of the app's two kinds — so the
 *     kind is read off the code itself.
 */

/** What a row looks like once the header has been matched to its cells. */
export type ImportRow = Record<string, string>;

export interface ImportReport {
  /** Ready to append to the resort's pile. */
  codes: StoredPromoCode[];
  /** Data rows the file held, header excluded. */
  rows: number;
  zsl: number;
  ww: number;
  /** Rows left out, and why. */
  blank: number;
  unknownKind: number;
  duplicate: number;
  known: number;
  /** A reason nothing could be read at all. */
  problem: string | null;
}

/**
 * Headers are matched on letters and digits alone.
 *
 * `Promo_name`, `Promo name` and `promo name` are the same column; the two
 * exports disagree only in the separator, and an administrator opening the
 * file in Excel first should not have to care.
 */
export const headerKey = (header: string) =>
  header.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Which kind a code is.
 *
 * Read off the front of the code — `ZSL_trening_Z82YG6` — rather than by
 * looking for "ZSL" anywhere in it. The tail is six random characters, and
 * across a thousand of them one spelling "ZSL" or "WW" by chance is not a
 * remote possibility but an expected one; matched anywhere, a file of codes
 * for clubs without a ZSL number would have had a few of them handed to
 * clubs with one.
 *
 * `null` means it cannot be told, and a code whose kind cannot be told is
 * not imported: it would sit in the pile and never be given to anybody,
 * while the counts said the resort had codes to spare.
 */
export function codeKind(code: string): string | null {
  const value = code.trim().toUpperCase();
  if (value.startsWith("ZSL")) return PROMO_ZSL;
  if (value.startsWith("WW")) return PROMO_WW;
  return null;
}

/** The kind a row names outright, where it names one. */
function statedKind(row: ImportRow): string | null {
  const stated = (row.promoname ?? "").trim();
  if (stated === PROMO_ZSL || stated === PROMO_WW) return stated;
  return null;
}

/**
 * Turns the rows of a file into codes worth storing.
 *
 * `known` is the codes the resort already has: uploading the same export
 * twice is an ordinary mistake, and the pile is a plain array, so nothing
 * else would stop it. A booking would then hand the same code to two clubs.
 */
export function importCodes(
  rows: ImportRow[],
  known: Iterable<string> = []
): ImportReport {
  const report: ImportReport = {
    codes: [],
    rows: rows.length,
    zsl: 0,
    ww: 0,
    blank: 0,
    unknownKind: 0,
    duplicate: 0,
    known: 0,
    problem: null,
  };

  if (rows.length === 0) {
    report.problem = "Súbor je prázdny.";
    return report;
  }
  if (!rows.some((r) => "code" in r)) {
    report.problem = "V súbore nie je stĺpec Code.";
    return report;
  }

  const seen = new Set(
    [...known].map((c) => String(c).trim().toUpperCase()).filter(Boolean)
  );
  const before = seen.size;

  for (const row of rows) {
    const code = (row.code ?? "").trim();
    if (!code) {
      report.blank += 1;
      continue;
    }
    const kind = statedKind(row) ?? codeKind(code);
    if (!kind) {
      report.unknownKind += 1;
      continue;
    }
    const key = code.toUpperCase();
    if (seen.has(key)) {
      if (seen.size === before) report.known += 1;
      else report.duplicate += 1;
      continue;
    }
    seen.add(key);
    report.codes.push({ Code: code, Promo_name: kind });
    if (kind === PROMO_ZSL) report.zsl += 1;
    else report.ww += 1;
  }

  return report;
}

/* ------------------------------------------------------------------ CSV */

/**
 * The CSV the screen has always taken.
 *
 * Quoted fields are honoured, which the old split-on-comma was not: a
 * single quoted comma anywhere in the file shifted every cell of that row
 * one column to the left, and the Code column then held half of something
 * else.
 */
export function csvRows(text: string): ImportRow[] {
  const lines = splitCsv(text.replace(/^﻿/, "").trim());
  if (lines.length === 0) return [];
  const headers = lines[0].map(headerKey);
  return lines.slice(1).map((cells) => {
    const row: ImportRow = {};
    headers.forEach((header, i) => {
      if (header) row[header] = (cells[i] ?? "").trim();
    });
    return row;
  });
}

function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === "," || ch === ";") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

/* ----------------------------------------------------------------- XLSX */

/**
 * One sheet of a workbook, as rows.
 *
 * A cell either holds its text inline (`<is><t>`) or an index into the
 * workbook's shared strings (`t="s"`), and the same export can use both.
 * Numbers come as `<v>` with no type at all.
 *
 * Columns are read from each cell's own reference (`C2` → column C) rather
 * than counted: a sheet leaves out the cells that are empty, and this
 * export has gaps in most rows — counting would have slid every value after
 * the first gap into the wrong column.
 */
export function sheetRows(sheetXml: string, shared: string[] = []): ImportRow[] {
  const out: ImportRow[] = [];
  let headers: Record<string, string> = {};

  const rows = sheetXml.split(/<row[\s>]/).slice(1);
  for (const row of rows) {
    const cells: Record<string, string> = {};
    for (const cell of row.matchAll(
      /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g
    )) {
      const attrs = cell[1];
      const body = cell[2] ?? "";
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      if (!ref) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? "n";
      let value = "";
      if (type === "inlineStr") {
        value = textOf(body);
      } else if (type === "s") {
        const index = Number(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1]);
        value = Number.isInteger(index) ? shared[index] ?? "" : "";
      } else {
        value = textOf(body);
      }
      cells[ref] = value.trim();
    }
    if (Object.keys(cells).length === 0) continue;

    if (Object.keys(headers).length === 0) {
      for (const [ref, value] of Object.entries(cells)) {
        const key = headerKey(value);
        if (key) headers[ref] = key;
      }
      continue;
    }

    const mapped: ImportRow = {};
    for (const [ref, key] of Object.entries(headers)) {
      mapped[key] = cells[ref] ?? "";
    }
    out.push(mapped);
  }
  return out;
}

/** The shared-string table, in the order the sheets index it by. */
export function sharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) =>
    textOf(m[1])
  );
}

/** Every `<t>` in a fragment, joined — a run of styled text is split across
 *  several of them, and a code could be one of those runs. */
function textOf(fragment: string): string {
  const parts = [...fragment.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(
    (m) => m[1]
  );
  const source = parts.length
    ? parts.join("")
    : /<v>([\s\S]*?)<\/v>/.exec(fragment)?.[1] ?? "";
  return unescapeXml(source);
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}
