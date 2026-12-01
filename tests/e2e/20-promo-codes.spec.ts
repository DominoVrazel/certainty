import { test, expect, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { ADMIN_EMAIL, DEV_PASSWORD, openAccountMenu, openAdminSection } from "./helpers";

/**
 * Whether a resort hands out promo codes.
 *
 * Not every resort does — Jasná is not giving them out to begin with — and
 * before this switch the only thing stopping a resort was its pile being
 * empty, which nobody was told about: a club ordered tickets, got a mail
 * with no code in it, and waited for one. The switch says it plainly, and
 * while it is on the administrator can see what is left of each kind.
 */

const RESORT =
  "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";
const HEADERS = { Authorization: "Bearer owner", "Content-Type": "application/json" };

/** Sending on, as every resort has it until someone turns it off. */
const restore = () =>
  fetch(`${RESORT}?updateMask.fieldPaths=promoCodesEnabled`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields: { promoCodesEnabled: { booleanValue: true } } }),
  });

const code = (value: string, kind: string) => ({
  mapValue: {
    fields: { Code: { stringValue: value }, Promo_name: { stringValue: kind } },
  },
});

/** Writes the pile this spec expects, whatever the database was left with. */
const writeCodes = (value: unknown) =>
  fetch(`${RESORT}?updateMask.fieldPaths=promocodes`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields: value ? { promocodes: value } : {} }),
  });

/**
 * An .xlsx the way the ticketing system writes one: inline strings, the
 * Code column third, and columns beside it that the app does not read.
 */
function workbook(rows: Array<[string, string]>): Buffer {
  const cell = (ref: string, value: string) =>
    `<c t="inlineStr" r="${ref}"><is><t>${value}</t></is></c>`;
  const head =
    `<row r="1">${cell("A1", "Skp ID")}${cell("B1", "Promo name")}` +
    `${cell("C1", "Code")}${cell("J1", "Active")}</row>`;
  const body = rows
    .map(([code, group], i) => {
      const r = i + 2;
      return (
        `<row r="${r}">${cell(`A${r}`, String(5244228 + i))}` +
        `${cell(`B${r}`, group)}${cell(`C${r}`, code)}` +
        `${cell(`J${r}`, "Yes")}</row>`
      );
    })
    .join("");
  const sheet =
    `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>` +
    `${head}${body}</sheetData></worksheet>`;
  return Buffer.from(zipSync({ "xl/worksheets/sheet1.xml": strToU8(sheet) }));
}

test.beforeEach(restore);
test.afterEach(restore);

async function openSettings(page: Page) {
  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Prihlásiť", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({
    timeout: 30_000,
  });

  await page.goto("/AdminPage");
  await openAdminSection(page, "Nastavenia strediska");
  await page.locator("#settings-resort").selectOption("Bachledka");
}

test("the resort says whether it hands out codes, and sees what is left", async ({
  page,
}) => {
  const had = (await (await fetch(RESORT)).json()).fields?.promocodes ?? null;
  await writeCodes({
    arrayValue: { values: [code("E2E-A", "trening_ZSL"), code("E2E-B", "trening_WW")] },
  });
  await openSettings(page);

  const panel = page.getByTestId("promo-stock");
  const toggle = panel.getByLabel("Posielať klubom promokódy");
  await expect(toggle).toBeChecked({ timeout: 30_000 });

  // One line answers "do I have enough?", with the two kinds apart: they
  // are spent independently, so one pile running dry still leaves half the
  // clubs with nothing.
  const counts = panel.getByTestId("promo-counts");
  await expect(counts).toContainText("so ZSL číslom");
  await expect(counts).toContainText("bez");

  // The codes themselves wait behind that line.
  await expect(panel.getByTestId("promo-list")).toHaveCount(0);
  await panel.getByRole("button", { name: /kódov|kódy|kód/ }).first().click();
  await expect(panel.getByTestId("promo-list")).toBeVisible();

  // Adding and removing live in the list's toolbar: a resort that hands
  // out no codes has no reason to be offered either.
  await expect(panel.getByRole("button", { name: "Pridať zo súboru" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Zmazať všetky" })).toBeVisible();

  // Turned off, there is nothing to count, nothing to show and nothing to add.
  await toggle.uncheck();
  await expect(panel.getByText("Kódy sa neposielajú", { exact: false })).toBeVisible({
    timeout: 20_000,
  });
  await expect(panel.getByTestId("promo-counts")).toHaveCount(0);
  await expect(panel.getByTestId("promo-list")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Pridať zo súboru" })).toHaveCount(0);

  // It is the resort's document that changed, which is what the booking
  // flow reads when it decides whether to pull a code. Polled, because the
  // switch moves under the finger and the write lands a moment later.
  await expect
    .poll(
      async () => {
        const doc = await (await fetch(RESORT)).json();
        return doc.fields?.promoCodesEnabled?.booleanValue;
      },
      { timeout: 20_000, message: "the switch did not reach the database" }
    )
    .toBe(false);

  await writeCodes(had);
});

/**
 * Uploading a logo records where it ended up.
 *
 * The site used to find the logo by asking Storage twice on every page load
 * — `listAll`, then `getDownloadURL` — and those are exactly the calls a
 * blocker or a filtering network stops. The address belongs on the resort
 * document, so the browser can fetch the picture as an ordinary <img>.
 */
test("uploading a logo puts its address on the resort", async ({ page }) => {
  const before = await (await fetch(RESORT)).json();
  const hadUrl = before.fields?.logoUrl?.stringValue ?? null;

  await openSettings(page);

  // The app's own logo will do: a real PNG, and small.
  await page
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles("src/assets/images/ZSL-logo.png");
  await page.getByRole("button", { name: "Nahrať logo" }).click();
  await expect(page.getByText("Logo je nahraté.")).toBeVisible({ timeout: 30_000 });

  await expect
    .poll(
      async () => (await (await fetch(RESORT)).json()).fields?.logoUrl?.stringValue,
      { timeout: 20_000, message: "the logo's address never reached the resort" }
    )
    // http here, https in production: the emulator serves Storage itself.
    .toMatch(/^https?:\/\/.+ZSL-logo\.png/);

  // Put the resort back as it was.
  if (hadUrl === null) {
    await fetch(`${RESORT}?updateMask.fieldPaths=logoUrl`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ fields: {} }),
    });
  }
});

/**
 * An emptied pile can be refilled.
 *
 * The uploader sits in the list's toolbar, and the row above only opened
 * while there was a list to open — so "Zmazať všetky" took the one control
 * that could put codes back off the screen with it. The resort was left with
 * no codes, no way to add any, and a red warning telling it that clubs were
 * getting nothing.
 */
test("with the pile emptied, codes can still be uploaded", async ({ page }) => {
  const before = await (await fetch(RESORT)).json();
  const saved = before.fields?.promocodes ?? null;

  // Emptied the way "Zmazať všetky" empties it.
  await writeCodes({ arrayValue: { values: [] } });

  try {
    await openSettings(page);
    const panel = page.getByTestId("promo-stock");
    await expect(panel.getByTestId("promo-counts")).toBeVisible({
      timeout: 30_000,
    });
    await expect(panel.getByTestId("promo-warning")).toContainText("Žiadne kódy");

    // The regression: with nothing left, this was gone.
    const upload = panel.getByRole("button", { name: "Pridať zo súboru" });
    await expect(upload).toBeVisible();
    // Nothing to remove, and no list to show.
    await expect(panel.getByRole("button", { name: "Zmazať všetky" })).toHaveCount(0);
    await expect(panel.getByTestId("promo-list")).toHaveCount(0);

    // The admin is told what the file has to carry before choosing one.
    await expect(panel.getByText("Musí mať stĺpec")).toBeVisible();

    // And it really takes a file — the export as the ticketing system hands
    // it over, which is an .xlsx of fifteen columns.
    await panel.locator('input[type="file"][accept=".xlsx,.csv"]').setInputFiles({
      name: "ZSL_trening_2627.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: workbook([
        ["ZSL_trening_E2EAA1", "ZSL_trening_2627"],
        ["WW_trening_E2EBB2", "WW_trening_2627"],
      ]),
    });
    // Only the Code column is kept, and the kind comes off the code itself.
    await expect(panel.getByTestId("promo-file-summary")).toContainText(
      "1 so ZSL číslom"
    );
    await panel.getByRole("button", { name: "Pridať 2" }).click();

    // The pile is back, the list with it, and the panel stayed open on it.
    //
    // Not the uploader's own "Pridané promokódy: 2." — `AdminPage` remounts
    // this whole block when the write lands, so that message is gone before
    // it can be read. Worth fixing, but it is the screen's doing, and the
    // codes arriving is what this test is about.
    await expect(panel.getByTestId("promo-list")).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByTestId("promo-counts")).toContainText("1 so ZSL číslom");
    await expect(panel.getByRole("button", { name: /2 kódy/ })).toBeVisible();
  } finally {
    await writeCodes(saved);
  }
});
