import { test, expect, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  SUPERADMIN_EMAIL,
  createVerifiedAccount,
  openAccountMenu,
  uniqueEmail,
  openAdminSection,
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
const RESORT_ADMIN = ADMIN_EMAIL;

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

  // The header says which resort instead of offering a picker — and that one
  // place is what every section works on.
  await expect(page.getByTestId("settings-resort-fixed")).toContainText("Bachledka", {
    timeout: 30_000,
  });
  await expect(page.locator("#settings-resort")).toHaveCount(0);
  await expect(page.locator(".ad-side-foot")).toContainText("administrátor — Bachledka");

  // And the slope list is already loaded, rather than waiting for a choice.
  await openAdminSection(page, "Zjazdovky");
  await expect(page.getByTestId("existing-courses").getByText(/Krajňáka/))
    .toBeVisible({ timeout: 30_000 });

  // Creating or deleting a resort is not theirs: the section is not offered.
  await expect(page.locator(".ad-nav-item", { hasText: "Strediská" })).toHaveCount(0);
  await expect(page.locator(".add-resort-form")).toHaveCount(0);
  await expect(page.getByTestId("existing-resorts")).toHaveCount(0);

  // Roles, up to an administrator of their own resort — and not on their own
  // account, nor on the superadministrator's.
  await openAdminSection(page, "Používatelia");
  const users = page.getByTestId("users-list");
  await expect(users).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".user-role-select").first()).toBeVisible();
  await expect(page.locator(".user-role-select").first().locator("option")).toHaveText([
    "klub",
    "administrátor — Bachledka",
  ]);
  // The list is a page at a time, so find each account first.
  const search = page.getByLabel("Hľadať používateľa");
  for (const account of [RESORT_ADMIN, SUPERADMIN_EMAIL]) {
    await search.fill(account);
    const row = users.locator("tr", { hasText: account });
    await expect(row).toHaveCount(1);
    await expect(row.locator("select")).toHaveCount(0);
  }
});

test("the superadministrator keeps the choice, and hands out roles", async ({
  page,
}) => {
  await signIn(page, SUPERADMIN_EMAIL);
  await page.goto("/AdminPage");

  await expect(page.locator("#settings-resort")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("settings-resort-fixed")).toHaveCount(0);

  await openAdminSection(page, "Strediská");
  await expect(page.locator(".add-resort-form")).toBeVisible({
    timeout: 30_000,
  });

  await openAdminSection(page, "Používatelia");
  const roles = page.locator(".user-role-select").first();
  await expect(roles).toBeVisible({ timeout: 30_000 });
  // The resort's own administrator shows as exactly that — found by search,
  // since the list is a page at a time.
  await page.getByLabel("Hľadať používateľa").fill(RESORT_ADMIN);
  await expect(
    page
      .getByTestId("users-list")
      .locator("tr", { hasText: RESORT_ADMIN })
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
