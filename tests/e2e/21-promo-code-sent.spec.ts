import { test, expect, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  emptyInbox,
  inboxMessages,
  openAccountMenu,
} from "./helpers";

/**
 * A booking with tickets on it really does carry a code.
 *
 * Every other promo test stops at the admin screen — whether the switch is
 * on, what the pile holds. This one goes the whole way: a club books with a
 * ticket, and the code has to leave the resort's pile and arrive in that
 * club's mail, under the resort's own redeem link. The chain is long
 * (`fetchPromoCodes` → `deletePromoCodes` → `sendEmail` → the template's
 * condition), each link was changed today, and none of them complains when
 * it hands on nothing.
 */

const RESORT =
  "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";
const HEADERS = { Authorization: "Bearer owner", "Content-Type": "application/json" };

const REDEEM = "https://e2e-obchod.example.sk/promo";
const ZSL_CODE = "E2E-ZSL-UNIKAT";
const WW_CODE = "E2E-WW-UNIKAT";


const TRAININGS =
  "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/trainings";
const DOC_BASE = "http://127.0.0.1:8080/v1/";

/** Every training from today on, by document name. */
async function futureTrainings(): Promise<string[]> {
  const names: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  let token = "";
  do {
    const url = `${TRAININGS}?pageSize=300${token ? `&pageToken=${token}` : ""}`;
    const page = await (await fetch(url, { headers: HEADERS })).json();
    for (const d of page.documents ?? []) {
      if ((d.fields?.date?.stringValue ?? "") >= today) names.push(d.name);
    }
    token = page.nextPageToken ?? "";
  } while (token);
  return names;
}

/**
 * What was booked before this test started, so afterEach can remove exactly
 * what it added — through the API rather than the calendar, because a test
 * that fails halfway never reaches a tidy-up done by clicking, and the next
 * run then finds no free slot to book. Which is how this spec locked itself
 * out the first time.
 */
let bookedBefore: string[] = [];

/** The pile as the seed left it, put back whatever this spec did to it. */
let originalCodes: unknown[] = [];

const readResort = async () => (await fetch(RESORT)).json();

const writeFields = async (fields: Record<string, unknown>) => {
  const mask = Object.keys(fields)
    .map((k) => `updateMask.fieldPaths=${k}`)
    .join("&");
  const res = await fetch(`${RESORT}?${mask}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`resort write failed: ${res.status}`);
};

const codeEntry = (code: string, kind: string) => ({
  mapValue: {
    fields: { Code: { stringValue: code }, Promo_name: { stringValue: kind } },
  },
});

test.beforeEach(async () => {
  // A clean inbox, so "the booking mail" is unambiguous: the local one
  // keeps everything the suite ever sent to this address, and the order
  // it hands them back is not guaranteed.
  await emptyInbox();
  bookedBefore = await futureTrainings();

  const doc = await readResort();
  originalCodes = doc.fields?.promocodes?.arrayValue?.values ?? [];

  // Two codes, one of each kind, so whichever the club qualifies for is
  // there — and both are unmistakable in a mail.
  await writeFields({
    promoCodesEnabled: { booleanValue: true },
    promoRedeemUrl: { stringValue: REDEEM },
    promocodes: {
      arrayValue: {
        values: [codeEntry(ZSL_CODE, "trening_ZSL"), codeEntry(WW_CODE, "trening_WW")],
      },
    },
  });
});

test.afterEach(async () => {
  const now = await futureTrainings();
  for (const name of now) {
    if (!bookedBefore.includes(name)) {
      await fetch(DOC_BASE + name, { method: "DELETE", headers: HEADERS });
    }
  }

  await writeFields({
    promoCodesEnabled: { booleanValue: true },
    promocodes: { arrayValue: { values: originalCodes } },
  });
  // The redeem address is this spec's invention; no resort had one.
  await fetch(`${RESORT}?updateMask.fieldPaths=promoRedeemUrl`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields: {} }),
  });
});

async function signIn(page: Page) {
  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Prihlásiť", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({
    timeout: 30_000,
  });
}

/** The club's booking mail, tags stripped, or "" until it lands. */
async function bookingMail(): Promise<string> {
  const sent = (await inboxMessages()).filter(
    (m) =>
      /je vytvorená/.test(m.subject ?? "") &&
      (m.to ?? []).some((t) => t.address === ADMIN_EMAIL)
  );
  // Everything matching, joined: the inbox is this test's own, so one
  // mail is expected — and if a second ever arrives, the assertions
  // should see it rather than silently read the wrong one.
  return sent
    .map((m) => (m.html ?? m.text ?? "").replace(/<[^>]+>/g, " "))
    .join(" ");
}

/**
 * The same mail, markup and all.
 *
 * The redeem address lives in an `href`, so stripping tags takes it with
 * them — which is how this spec first claimed the link was missing when it
 * was there.
 */
async function bookingMailHtml(): Promise<string> {
  return (await inboxMessages())
    .filter(
      (m) =>
        /je vytvorená/.test(m.subject ?? "") &&
        (m.to ?? []).some((t) => t.address === ADMIN_EMAIL)
    )
    .map((m) => m.html ?? "")
    .join(" ");
}

test("a booking with a ticket carries a code, and spends it", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText(/Rezervácie od/)).toBeVisible({ timeout: 30_000 });

  const book = page.getByRole("button", { name: "REZERVOVAŤ" }).first();
  await expect(book).toBeVisible({ timeout: 30_000 });
  await book.click();

  await page.locator('input[type="number"]').first().fill("2");
  // The one field that decides whether a code goes out at all.
  await page.locator("#tickets").fill("1");

  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: /^(REZERVOVAŤ|Rezervovať|Potvrdiť)$/ })
    .last()
    .click();

  await expect(page.getByText(/VOĽNÝCH:/).first()).toBeVisible({ timeout: 20_000 });

  // The mail carries one of the two codes, and the resort's own link.
  await expect
    .poll(bookingMail, { timeout: 30_000, message: "no booking mail arrived" })
    .toMatch(new RegExp(`${ZSL_CODE}|${WW_CODE}`));

  const html = await bookingMailHtml();
  expect(html).toContain(REDEEM);
  // The address the templates used to carry hardcoded.
  expect(html).not.toContain("bachledka.skiperformance.com");

  // And it is spent: one code left in the pile, not two.
  await expect
    .poll(
      async () =>
        ((await readResort()).fields?.promocodes?.arrayValue?.values ?? []).length,
      { timeout: 20_000, message: "the code was not taken out of the pile" }
    )
    .toBe(1);

});

test("with sending off, the same booking carries no code and no link", async ({
  page,
}) => {
  await writeFields({ promoCodesEnabled: { booleanValue: false } });

  await signIn(page);
  await expect(page.getByText(/Rezervácie od/)).toBeVisible({ timeout: 30_000 });

  const book = page.getByRole("button", { name: "REZERVOVAŤ" }).first();
  await expect(book).toBeVisible({ timeout: 30_000 });
  await book.click();
  await page.locator('input[type="number"]').first().fill("2");
  await page.locator("#tickets").fill("1");

  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: /^(REZERVOVAŤ|Rezervovať|Potvrdiť)$/ })
    .last()
    .click();

  await expect(page.getByText(/VOĽNÝCH:/).first()).toBeVisible({ timeout: 20_000 });

  await expect
    .poll(bookingMail, { timeout: 30_000, message: "no booking mail arrived" })
    .toMatch(/Vaša rezervácia/);

  const html = await bookingMailHtml();
  expect(html).not.toContain(ZSL_CODE);
  expect(html).not.toContain(WW_CODE);
  // No code means nowhere to spend one: the link goes too.
  expect(html).not.toContain(REDEEM);

  // Nothing was taken out of the pile either.
  const left =
    ((await readResort()).fields?.promocodes?.arrayValue?.values ?? []).length;
  expect(left).toBe(2);

});

/**
 * The code has to match the club.
 *
 * There are two kinds in the pile and the club gets the one its account
 * calls for: `trening_ZSL` for a club with a ZSL number, `trening_WW` for
 * one without. Nothing downstream notices a mismatch — the mail goes out
 * looking right either way, and the club finds out at the shop counter.
 *
 * Which kind is chosen comes off `userZSL_code` in localStorage, written at
 * sign-in, so each case signs in again rather than only changing the
 * document.
 */
const USERS =
  "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/users";

/** The account's document name, found by its address rather than pinned. */
async function adminUserDoc(): Promise<string> {
  const res = await fetch(
    "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents:runQuery",
    {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "users" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "email" },
              op: "EQUAL",
              value: { stringValue: ADMIN_EMAIL },
            },
          },
          limit: 1,
        },
      }),
    }
  );
  const rows = await res.json();
  const name = rows.find((r: { document?: { name?: string } }) => r.document)?.document?.name;
  if (!name) throw new Error("the admin account was not found");
  return name;
}

async function setZsl(docName: string, value: string) {
  await fetch(`${DOC_BASE}${docName}?updateMask.fieldPaths=ZSL_code`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields: { ZSL_code: { stringValue: value } } }),
  });
}

/** Books the first free block with one ticket on it. */
async function bookWithTicket(page: Page) {
  await expect(page.getByText(/Rezervácie od/)).toBeVisible({ timeout: 30_000 });
  const book = page.getByRole("button", { name: "REZERVOVAŤ" }).first();
  await expect(book).toBeVisible({ timeout: 30_000 });
  await book.click();
  await page.locator('input[type="number"]').first().fill("2");
  await page.locator("#tickets").fill("1");
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: /^(REZERVOVAŤ|Rezervovať|Potvrdiť)$/ })
    .last()
    .click();
  await expect(page.getByText(/VOĽNÝCH:/).first()).toBeVisible({ timeout: 20_000 });
}

test("a club with a ZSL number gets the ZSL code, not the other one", async ({
  page,
}) => {
  const doc = await adminUserDoc();
  await setZsl(doc, "600000");
  await emptyInbox();

  await signIn(page);
  await bookWithTicket(page);

  await expect
    .poll(bookingMail, { timeout: 30_000, message: "no booking mail arrived" })
    .toContain(ZSL_CODE);
  expect(await bookingMail()).not.toContain(WW_CODE);
});

test("a club without one gets the WW code, not the ZSL code", async ({ page }) => {
  const doc = await adminUserDoc();
  try {
    await setZsl(doc, "");
    await emptyInbox();

    await signIn(page);
    await bookWithTicket(page);

    await expect
      .poll(bookingMail, { timeout: 30_000, message: "no booking mail arrived" })
      .toContain(WW_CODE);
    expect(await bookingMail()).not.toContain(ZSL_CODE);
  } finally {
    await setZsl(doc, "600000");
  }
});
