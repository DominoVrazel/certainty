import { test, expect, type Page } from "@playwright/test";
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
  await expect(panel.getByRole("button", { name: "Pridať z CSV" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Zmazať všetky" })).toBeVisible();

  // Turned off, there is nothing to count, nothing to show and nothing to add.
  await toggle.uncheck();
  await expect(panel.getByText("Kódy sa neposielajú", { exact: false })).toBeVisible({
    timeout: 20_000,
  });
  await expect(panel.getByTestId("promo-counts")).toHaveCount(0);
  await expect(panel.getByTestId("promo-list")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Pridať z CSV" })).toHaveCount(0);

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
});
