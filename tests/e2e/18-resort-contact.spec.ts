import { test, expect, type Page } from "@playwright/test";
import { ADMIN_EMAIL, DEV_PASSWORD, openAccountMenu, openAdminSection } from "./helpers";

/**
 * The contact on the resort's banner is the resort's to set, in Nastavenia
 * strediska. Before, it was one address hardcoded for Bachledka.
 */

const RESORT = "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";
const HEADERS = { Authorization: "Bearer owner", "Content-Type": "application/json" };
const PHONE = "+421 900 111 222";

// Back to a resort that never set a contact: the banner falls back to the
// booking address, which is what every resort in production starts with.
const forgetContact = async () => {
  await fetch(`${RESORT}?updateMask.fieldPaths=contact`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields: {} }),
  });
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
  const email = panel.getByLabel("E-mail");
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
