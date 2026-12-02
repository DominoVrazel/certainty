import { test, expect, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  createVerifiedAccount,
  emptyInbox,
  inboxMessages,
  openAccountMenu,
  selectBookedCard,
  slotDetail,
  uniqueEmail,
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

/** Books the first free block with that many tickets on it. */
async function bookWithTicket(page: Page, tickets = 1) {
  await expect(page.getByText(/Rezervácie od/)).toBeVisible({ timeout: 30_000 });
  const book = page.getByRole("button", { name: "REZERVOVAŤ" }).first();
  await expect(book).toBeVisible({ timeout: 30_000 });
  await book.click();
  await page.locator('input[type="number"]').first().fill("2");
  await page.locator("#tickets").fill(String(tickets));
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

/**
 * A code per ticket, not a code per booking.
 *
 * `fetchPromoCodes` returned `[filteredPromoCodes[0]]` — always exactly one —
 * under a comment claiming the array matched the ticket count. A club
 * ordering three tickets was mailed one code and had to write to the resort
 * for the other two. Reported from production.
 */
test("three tickets bring three codes, not one", async ({ page }) => {
  const codes = ["E2E-ZSL-P1", "E2E-ZSL-P2", "E2E-ZSL-P3", "E2E-ZSL-P4"];
  await writeFields({
    promocodes: {
      arrayValue: {
        values: [
          ...codes.map((c) => codeEntry(c, "trening_ZSL")),
          codeEntry(WW_CODE, "trening_WW"),
        ],
      },
    },
  });

  await signIn(page);
  await bookWithTicket(page, 3);

  await expect
    .poll(bookingMail, { timeout: 30_000, message: "no booking mail arrived" })
    .toContain(codes[0]);

  const mail = await bookingMail();
  // Three of them, and the fourth stays in the pile: the club ordered three.
  expect(mail).toContain(codes[1]);
  expect(mail).toContain(codes[2]);
  expect(mail).not.toContain(codes[3]);
  // Nor the kind this club does not qualify for.
  expect(mail).not.toContain(WW_CODE);

  // And three were spent, leaving the unused ZSL code and the WW one.
  await expect
    .poll(
      async () =>
        ((await readResort()).fields?.promocodes?.arrayValue?.values ?? []).length,
      { timeout: 20_000, message: "the codes were not taken out of the pile" }
    )
    .toBe(2);
});

/**
 * Joining a training earns codes the same way booking one does.
 *
 * The form a club joins through asked for racers and coaches and nothing
 * else, while the page asked for a promo code regardless — so a club that
 * ordered no tickets was mailed one anyway, and a club that needed three had
 * no way to say so. The ticket field is in that form now.
 */
test("a club joining gets a code per ticket it orders", async ({ browser }) => {
  // The joining account is made for this test and has no ZSL number, so the
  // codes it qualifies for are the WW ones.
  const codes = ["E2E-WW-J1", "E2E-WW-J2", "E2E-WW-J3"];
  await writeFields({
    promocodes: {
      arrayValue: { values: codes.map((c) => codeEntry(c, "trening_WW")) },
    },
  });

  const joinerEmail = uniqueEmail("promo-joiner");
  await createVerifiedAccount(joinerEmail, DEV_PASSWORD);

  const ownerCtx = await browser.newContext();
  const joinerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  const joiner = await joinerCtx.newPage();
  // Not the owner: `bookWithTicket` takes its dialog itself, and two
  // handlers on one dialog is an error, not a belt and braces.
  joiner.on("dialog", (d) => d.accept());

  try {
    // The owner books with no tickets, so every code in the mail below is
    // the joiner's.
    await signIn(owner);
    await bookWithTicket(owner, 0);

    await joiner.goto("/resort/Bachledka");
    await openAccountMenu(joiner);
    await joiner.getByRole("button", { name: "Prihlásiť" }).first().click();
    await joiner.getByPlaceholder("Váš email").first().fill(joinerEmail);
    await joiner.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
    await joiner
      .getByRole("button", { name: "Prihlásiť", exact: true })
      .last()
      .click();
    await expect(joiner.getByRole("button", { name: "Môj účet" })).toBeVisible({
      timeout: 30_000,
    });

    await selectBookedCard(joiner);
    await slotDetail(joiner)
      .getByRole("button", { name: /Pridať sa na tréning/i })
      .click();
    await joiner.locator("#racers").fill("2");
    await joiner.locator("#tickets").fill("2");
    await joiner.locator(".RegButton").last().click();
    await expect(joiner.locator(".rc-cell.mine").first()).toBeVisible({
      timeout: 20_000,
    });

    const joinerMail = async () =>
      (await inboxMessages())
        .filter((m) => (m.to ?? []).some((t) => t.address === joinerEmail))
        .map((m) => (m.html ?? m.text ?? "").replace(/<[^>]+>/g, " "))
        .join(" ");

    await expect
      .poll(joinerMail, { timeout: 30_000, message: "no joining mail arrived" })
      .toContain(codes[0]);
    const mail = await joinerMail();
    expect(mail).toContain(codes[1]);
    // Two ordered, two sent — the third stays in the pile.
    expect(mail).not.toContain(codes[2]);

    /*
     * And they really left the pile — which is the half that was broken.
     *
     * The page used to pick the codes and write the remainder back itself,
     * and only the resort's administrator may write that document: a club
     * got PERMISSION_DENIED, the page logged it and carried on, and the
     * same codes went out again to the next club. The other tests here
     * book as an administrator, so none of them could show it. This one
     * joins as an ordinary club, which is why the count below is the point
     * of it.
     */
    await expect
      .poll(
        async () =>
          ((await readResort()).fields?.promocodes?.arrayValue?.values ?? [])
            .length,
        { timeout: 20_000, message: "the codes were not taken out of the pile" }
      )
      .toBe(1);
  } finally {
    await ownerCtx.close();
    await joinerCtx.close();
  }
});

/**
 * The mail leaves before the alert is dismissed.
 *
 * Both sends were fired and forgotten and the "Ďakujeme za rezerváciu" alert
 * went up straight after. `alert()` blocks the page's thread, and the callable
 * has to fetch an auth token before it can send anything — a continuation that
 * cannot run while a modal alert is up. So nothing left until the club clicked
 * OK, and a club that closed the tab on the alert never got its codes.
 * Reported from production.
 *
 * This test leaves the alert standing and waits for the mail with nobody
 * touching OK. Honest about what it proves: it passes with the sends fired
 * and forgotten too, so it does not demonstrate the reported behaviour —
 * headless Chromium lets the request through while a dialog is up, and a
 * real browser may not. What the awaits buy is a request that has finished
 * before the alert appears at all, so there is no window in which closing
 * the tab loses the mail. The test guards that the mail does not start
 * waiting for the click.
 */
test("the booking mail is sent before the club dismisses the alert", async ({
  page,
}) => {
  const code = "E2E-ZSL-ALERT";
  await writeFields({
    promocodes: { arrayValue: { values: [codeEntry(code, "trening_ZSL")] } },
  });

  let standing: import("@playwright/test").Dialog | null = null;
  page.on("dialog", (d) => {
    standing = d;
  });

  await signIn(page);
  await expect(page.getByText(/Rezervácie od/)).toBeVisible({ timeout: 30_000 });
  const book = page.getByRole("button", { name: "REZERVOVAŤ" }).first();
  await expect(book).toBeVisible({ timeout: 30_000 });
  await book.click();
  await page.locator('input[type="number"]').first().fill("2");
  await page.locator("#tickets").fill("1");
  await page
    .getByRole("button", { name: /^(REZERVOVAŤ|Rezervovať|Potvrdiť)$/ })
    .last()
    .click();

  // The alert is up and nobody has touched it.
  await expect.poll(() => standing !== null, { timeout: 30_000 }).toBe(true);

  try {
    await expect
      .poll(bookingMail, {
        timeout: 30_000,
        message: "the mail waited for the alert to be dismissed",
      })
      .toContain(code);
  } finally {
    await standing!.accept();
  }
});

/**
 * The resort's notification switch, from the other end.
 *
 * "Posielať upozornenia na nové rezervácie" is tested where it lives — the
 * switch flips, the resort document says `false`, it survives a reload
 * (18-resort-contact). What nothing checked is the thing it exists for: that
 * the mail then does not go out. Off, `currentBookingEmail` answers with an
 * empty string and the one place that sends this has nobody to write to; a
 * second condition added anywhere upstream would break that silently.
 *
 * Both halves in one test, deliberately. "No mail reached the resort" passes
 * just as well when the resort is never written to at all, so the same
 * booking is made with the switch on first.
 */
test("with notifications off, the resort is not told about a booking", async ({
  page,
}) => {
  const resortAddress =
    (await readResort()).fields?.email?.stringValue ?? "";
  // The seed's address, and not the club's — the club books as ADMIN_EMAIL.
  expect(resortAddress).not.toBe("");
  expect(resortAddress).not.toBe(ADMIN_EMAIL);

  const toResort = async () =>
    (await inboxMessages())
      .filter((m) => (m.to ?? []).some((t) => t.address === resortAddress))
      .map((m) => m.subject ?? "");

  try {
    // On, as every resort has it until someone turns it off.
    await emptyInbox();
    await signIn(page);
    await bookWithTicket(page, 0);
    await expect
      .poll(toResort, {
        timeout: 45_000,
        message: "the resort was not told about a booking at all",
      })
      .toEqual(
        expect.arrayContaining([expect.stringMatching(/Nová rezervácia/i)])
      );

    // Off, and the same booking again.
    await writeFields({ notifyOnBooking: { booleanValue: false } });
    await emptyInbox();
    await page.reload();
    await bookWithTicket(page, 0);

    // The club still gets its own confirmation — the switch is the resort's,
    // not a way to stop every mail.
    await expect
      .poll(bookingMail, {
        timeout: 45_000,
        message: "the club's own confirmation went missing too",
      })
      .toContain("Rezervácia");

    // And nothing at all reached the resort.
    expect(await toResort()).toEqual([]);
  } finally {
    await fetch(`${RESORT}?updateMask.fieldPaths=notifyOnBooking`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ fields: {} }),
    });
  }
});
