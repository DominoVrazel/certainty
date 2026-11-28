import { test, expect, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  createVerifiedAccount,
  openAccountMenu,
  uniqueEmail,
} from "./helpers";

/**
 * Two kinds of administrator, seen from the screen.
 *
 * The resort administrator is the case worth testing. Every form on the admin
 * page used to open with "Vyberte si stredisko" — a dropdown listing every
 * resort in the system, asked of somebody who runs exactly one. They had to
 * answer it on each form, could answer it wrong, and the answer reached
 * another resort's slopes, calendars and settings.
 *
 * `tests/rules-roles.test.mjs` is the half that holds: it proves the database
 * refuses those writes. This is the half that makes the screen honest.
 */

/** The resort's own administrator, as the seed sets them up. */
const RESORT_ADMIN = "viliam.juris@bachledka.sk";

async function signIn(page: Page, email: string) {
  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(email);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page
    .getByRole("button", { name: "Prihlásiť", exact: true })
    .last()
    .click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({ timeout: 30_000 });
}

test("a resort administrator is never asked which resort", async ({ page }) => {
  await signIn(page, RESORT_ADMIN);
  await page.goto("/AdminPage");

  // Each of the three places that used to ask says which resort instead.
  for (const id of [
    "course-resort-fixed",
    "season-resort-fixed",
    "settings-resort-fixed",
  ]) {
    await expect(page.getByTestId(id)).toContainText("Bachledka", {
      timeout: 30_000,
    });
  }

  // And the slope list is already loaded, rather than waiting for a choice.
  await expect(page.getByTestId("existing-courses")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("existing-courses").getByText(/Krajňáka/))
    .toBeVisible({ timeout: 30_000 });

  // Creating a resort is not theirs, so neither the form nor the list of
  // resorts to delete one from is there.
  await expect(page.locator(".add-resort-form")).toHaveCount(0);
  await expect(page.getByTestId("existing-resorts")).toHaveCount(0);

  // Nor is handing out roles.
  await page.getByRole("button", { name: /Štatistiky strediska/ }).click();
  await expect(page.getByTestId("users-list")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".user-role-select")).toHaveCount(0);
});

test("the superadministrator keeps the choice, and hands out roles", async ({
  page,
}) => {
  await signIn(page, ADMIN_EMAIL);
  await page.goto("/AdminPage");

  await expect(page.locator(".add-resort-form")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator("#settings-resort")).toBeVisible();
  await expect(page.getByTestId("settings-resort-fixed")).toHaveCount(0);

  await page.getByRole("button", { name: /Štatistiky strediska/ }).click();
  const roles = page.locator(".user-role-select").first();
  await expect(roles).toBeVisible({ timeout: 30_000 });
  // The resort's own administrator shows as exactly that.
  await expect(
    page
      .getByTestId("users-list")
      .locator("li", { hasText: RESORT_ADMIN })
      .locator("select")
  ).toHaveValue("admin:Bachledka");
});

/**
 * The route itself, which had no guard at all.
 *
 * Anybody who typed /AdminPage got the whole screen, signed out. The reads
 * behind it were already refused by the rules, so no data came with it — but
 * every form was there, and with roles it had become the page that creates
 * resorts and hands out administrator rights.
 */
test("a signed-out visitor gets no admin screen", async ({ page }) => {
  await page.goto("/AdminPage");

  await expect(page.getByTestId("admin-denied")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/LEN PRE ADMINISTRÁTOROV/)).toBeVisible();
  for (const form of [".add-resort-form", ".add-course-form", ".add-season-form"]) {
    await expect(page.locator(form)).toHaveCount(0);
  }
  // And it offers the way in rather than just the door.
  await expect(page.locator(".modal-backdrop")).toBeVisible();
});

test("a club gets no admin screen either", async ({ page }) => {
  const email = uniqueEmail("club-admin-route");
  await createVerifiedAccount(email, DEV_PASSWORD);

  await signIn(page, email);
  await page.goto("/AdminPage");

  await expect(page.getByTestId("admin-denied")).toBeVisible({
    timeout: 30_000,
  });
  // Signed in, so the message is about the account, not about signing in.
  await expect(page.getByText(/nespravuje žiadne stredisko/)).toBeVisible();
  await expect(page.locator(".add-course-form")).toHaveCount(0);
});
