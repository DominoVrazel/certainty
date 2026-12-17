import { test, expect, type Page } from "@playwright/test";
import { DEV_PASSWORD, SUPERADMIN_EMAIL, openAccountMenu, openAdminSection } from "./helpers";

/**
 * Removing a resort.
 *
 * It could only be created, and the one delete that existed wrote the resort
 * document away and nothing else: the slopes and season calendars underneath
 * survived as orphans, and every booking kept pointing at a resort that was no
 * longer there. It also asked nothing first.
 *
 * So: a resort nobody has booked on is a typo to undo, and goes with its
 * slopes and calendars; a resort with bookings does not go at all.
 */

const TEMP_ID = "e2e_docasne_stredisko";
const TEMP_NAME = "E2E dočasné stredisko";
const FIRESTORE = "http://127.0.0.1:8080";
const PROJECT = "certaintyapp";
const HEADERS = {
  Authorization: "Bearer owner",
  "Content-Type": "application/json",
};

const docPath = (path: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`;

const put = async (path: string, fields: Record<string, unknown>) => {
  const res = await fetch(docPath(path), {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`could not write ${path}: ${res.status}`);
};

const exists = async (path: string) =>
  (await fetch(docPath(path), { headers: HEADERS })).ok;

const drop = async (path: string) => {
  await fetch(docPath(path), { method: "DELETE", headers: HEADERS });
};

const COURSE = `resorts/${TEMP_ID}/courses/zjazdovka`;
const SEASON = `${COURSE}/seasons/sezona`;

/** A resort with a slope and a calendar on it, and nothing booked. */
async function createTempResort() {
  await put(`resorts/${TEMP_ID}`, {
    name: { stringValue: TEMP_NAME },
    autoConfirmReservations: { booleanValue: true },
  });
  await put(COURSE, {
    name: { stringValue: "E2E zjazdovka" },
    capacity: { integerValue: "1" },
    individualLineCapacity: { integerValue: "10" },
  });
  await put(SEASON, {
    season: { stringValue: "E2E 2026/2027" },
    startDate: { stringValue: "2026-12-01" },
    endDate: { stringValue: "2027-01-31" },
    weeks: { arrayValue: { values: [] } },
  });
}

async function removeTempResort() {
  await drop(SEASON);
  await drop(COURSE);
  await drop(`resorts/${TEMP_ID}`);
}

test.beforeEach(removeTempResort);
test.afterEach(removeTempResort);

async function signInAsSuperadmin(page: Page) {
  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(SUPERADMIN_EMAIL);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page
    .getByRole("button", { name: "Prihlásiť", exact: true })
    .last()
    .click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({ timeout: 30_000 });
  await page.goto("/AdminPage");
  await openAdminSection(page, "Strediská");
  await expect(page.getByTestId("existing-resorts")).toBeVisible({
    timeout: 30_000,
  });
}

test("a resort with bookings cannot be removed", async ({ page }) => {
  // The refusal is said on the row, never in a browser dialog.
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    d.dismiss();
  });

  await signInAsSuperadmin(page);

  const bin = page.getByRole("button", { name: /^Zmazať Bachledka$/ });
  await expect(bin).toBeVisible({ timeout: 20_000 });
  await expect(bin).toHaveClass(/locked/, { timeout: 20_000 });
  await expect(bin).toHaveAttribute("title", /Nedá sa zmazať — \d+ rezervácií/);

  await bin.click();
  const list = page.getByTestId("existing-resorts");
  const refusal = list.locator(".ad-confirm[role=alert]");
  await expect(refusal).toContainText(/nemožno zmazať/i, { timeout: 20_000 });
  // A refusal, not a question: there is nothing to confirm.
  await expect(list.locator(".ad-confirm[role=alertdialog]")).toHaveCount(0);
  await refusal.getByRole("button", { name: "Rozumiem" }).click();
  await expect(refusal).toHaveCount(0);
  expect(dialogs).toHaveLength(0);

  await expect(list.getByText("Bachledka", { exact: true })).toBeVisible();
  expect(await exists("resorts/Bachledka")).toBe(true);
});

test("an empty resort goes, and takes its slopes and calendars with it", async ({
  page,
}) => {
  await createTempResort();
  await signInAsSuperadmin(page);

  const list = page.getByTestId("existing-resorts");
  await expect(list.getByText(TEMP_NAME)).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: `Zmazať ${TEMP_NAME}` }).click();
  await list
    .locator(".ad-confirm[role=alertdialog]")
    .getByRole("button", { name: "Zmazať", exact: true })
    .click();

  await expect(list.getByText(TEMP_NAME)).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => exists(`resorts/${TEMP_ID}`), { timeout: 20_000 }).toBe(
    false
  );
  // The subcollections too: Firestore keeps them alive under a deleted parent,
  // where no screen can reach them and no query will list them.
  expect(await exists(COURSE)).toBe(false);
  expect(await exists(SEASON)).toBe(false);
});
