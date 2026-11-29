import { test, expect, type Page } from "@playwright/test";
import { ADMIN_EMAIL, DEV_PASSWORD, openAccountMenu, openAdminSection } from "./helpers";

/**
 * The contact on the resort's banner is the resort's to set, in Nastavenia
 * strediska. Before, it was one address hardcoded for Bachledka.
 */

const RESORT = "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";
const HEADERS = { Authorization: "Bearer owner", "Content-Type": "application/json" };
const PHONE = "+421 900 111 222";
/** What the seed gives Bachledka, and where booking mail goes. */
const BOOKING_EMAIL = "skola@bachledka.sk";

// Back to a resort that never set a contact, with its booking address as the
// seed leaves it: the banner then falls back to that address, which is what
// every resort in production starts with. The booking address matters to the
// mail specs too, so it is put back whatever this one did to it.
const forgetContact = async () => {
  await fetch(
    `${RESORT}?updateMask.fieldPaths=contact&updateMask.fieldPaths=email`,
    {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ fields: { email: { stringValue: BOOKING_EMAIL } } }),
    }
  );
};

test.beforeEach(forgetContact);
test.afterEach(forgetContact);

async function signIn(page: Page) {
  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Prihlásiť", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({ timeout: 30_000 });
}

test("the resort sets the contact its banner shows", async ({ page }) => {
  await signIn(page);
  await page.goto("/AdminPage");
  await openAdminSection(page, "Nastavenia strediska");
  await page.locator("#settings-resort").selectOption("Bachledka");

  const panel = page.getByTestId("resort-contact");
  const email = panel.getByLabel("E-mail pre kluby", { exact: true });
  // Never set, so it offers the address booking mail goes to.
  await expect(email).not.toHaveValue("", { timeout: 30_000 });

  // An address that is not one is refused before it is saved.
  await email.fill("nie-je-adresa");
  await expect(panel.getByText("Toto nie je platná e-mailová adresa.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Uložiť kontakt" })).toBeDisabled();

  await email.fill("e2e-kontakt@bachledka.sk");
  await panel.getByLabel("Telefón").fill(PHONE);
  await panel.getByRole("button", { name: "Uložiť kontakt" }).click();
  await expect(panel.getByText("Kontakt je uložený.")).toBeVisible({ timeout: 20_000 });

  await page.goto("/resort/Bachledka");
  const banner = page.locator(".rc-hero-contact");
  await expect(banner).toContainText("e2e-kontakt@bachledka.sk", { timeout: 30_000 });
  await expect(banner).toContainText(PHONE);
});

test("the booking address is its own, and moving it leaves the banner alone", async ({
  page,
}) => {
  // The two are one field as far as anyone can see — the banner falls back to
  // the booking address — so the thing worth proving is that they part
  // company the moment either is set. An administrator who changes the
  // displayed address must not quietly redirect the post, and the other way
  // round.
  await signIn(page);
  await page.goto("/AdminPage");
  await openAdminSection(page, "Nastavenia strediska");
  await page.locator("#settings-resort").selectOption("Bachledka");

  const panel = page.getByTestId("resort-contact");
  const notify = panel.getByLabel("E-mail administrátora", { exact: true });
  await expect(notify).toHaveValue(BOOKING_EMAIL, { timeout: 30_000 });

  // Nobody would be told about a booking, so it cannot be saved empty.
  await notify.fill("");
  await expect(panel.getByText("Bez adresy sa o novej rezervácii nedozviete.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Uložiť kontakt" })).toBeDisabled();

  await notify.fill("e2e-rezervacie@bachledka.sk");
  await panel.getByLabel("E-mail pre kluby", { exact: true }).fill("e2e-kluby@bachledka.sk");
  await panel.getByRole("button", { name: "Uložiť kontakt" }).click();
  await expect(panel.getByText("Kontakt je uložený.")).toBeVisible({ timeout: 20_000 });

  // Both landed, and on different fields.
  const doc = await (await fetch(RESORT)).json();
  expect(doc.fields.email.stringValue).toBe("e2e-rezervacie@bachledka.sk");
  expect(doc.fields.contact.mapValue.fields.email.stringValue).toBe(
    "e2e-kluby@bachledka.sk"
  );

  // The banner shows the one meant for clubs, never the booking address.
  await page.goto("/resort/Bachledka");
  const banner = page.locator(".rc-hero-contact");
  await expect(banner).toContainText("e2e-kluby@bachledka.sk", { timeout: 30_000 });
  await expect(banner).not.toContainText("e2e-rezervacie@bachledka.sk");
});
