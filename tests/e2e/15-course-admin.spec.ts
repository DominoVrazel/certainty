import { test, expect, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  openAccountMenu,
} from "./helpers";

/**
 * Managing the slopes a resort already has.
 *
 * They could only be created. No list, no way to fix a typo in a name, no way
 * to add a time block, and no way to remove one made by mistake — so the
 * dropdown every club picks from carried it for good.
 *
 * The guard is the part worth testing: a slope that has bookings cannot be
 * deleted, and cannot be shrunk below what is booked on it. Nothing in
 * Firestore ties a booking to its slope, so those bookings would survive the
 * deletion — gone from every calendar, still counted by the monthly report.
 */

const TEMP_ID = "e2e_docasna_zjazdovka";
const TEMP_NAME = "E2E dočasná zjazdovka";
const FIRESTORE = "http://127.0.0.1:8080";
const PROJECT = "certaintyapp";
const HEADERS = {
  Authorization: "Bearer owner",
  "Content-Type": "application/json",
};

const coursePath = (id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/resorts/Bachledka/courses/${id}`;

async function putTempCourse() {
  const res = await fetch(coursePath(TEMP_ID), {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({
      fields: {
        name: { stringValue: TEMP_NAME },
        capacity: { integerValue: "2" },
        individualLineCapacity: { integerValue: "20" },
        timeSessions: {
          arrayValue: {
            values: [
              {
                mapValue: {
                  fields: {
                    startTime: { stringValue: "08:00" },
                    endTime: { stringValue: "09:00" },
                  },
                },
              },
            ],
          },
        },
      },
    }),
  });
  if (!res.ok) throw new Error(`could not create the slope: ${res.status}`);
}

async function removeTempCourse() {
  await fetch(coursePath(TEMP_ID), { method: "DELETE", headers: HEADERS });
}

async function tempCourseExists() {
  const res = await fetch(coursePath(TEMP_ID), { headers: HEADERS });
  return res.ok;
}

test.beforeEach(async () => {
  await removeTempCourse();
});

test.afterEach(async () => {
  await removeTempCourse();
});

async function signInAsAdmin(page: Page) {
  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page
    .getByRole("button", { name: "Prihlásiť", exact: true })
    .last()
    .click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({ timeout: 30_000 });
}

/** Opens the admin screen with Bachledka picked in the slope block. */
async function openSlopeBlock(page: Page) {
  await page.goto("/AdminPage");
  const picker = page.locator(".add-course-form select").first();
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await picker.selectOption("Bachledka");
  await expect(page.getByTestId("existing-courses")).toBeVisible({
    timeout: 20_000,
  });
}

test("the slopes a resort has are listed, with what is on them", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await openSlopeBlock(page);

  const list = page.getByTestId("existing-courses");
  await expect(list.getByText(/Krajňáka/)).toBeVisible({ timeout: 20_000 });

  // The detail window says how it is set up, and what depends on it.
  await page
    .getByRole("button", { name: /^Detail .*Krajňáka/ })
    .click();
  const detail = page.getByTestId("course-detail");
  await expect(detail).toBeVisible({ timeout: 20_000 });
  await expect(detail.getByText(/Počet tratí/)).toBeVisible();
  await expect(detail.getByText(/09:00/)).toBeVisible();
  await expect(page.getByTestId("course-usage")).toContainText(/Rezervácií/, {
    timeout: 20_000,
  });
});

test("a slope with bookings cannot be deleted, and says what to do", async ({
  page,
}) => {
  const refusals: string[] = [];
  page.on("dialog", (d) => {
    refusals.push(d.message());
    d.accept();
  });

  await signInAsAdmin(page);
  await openSlopeBlock(page);

  await page.getByRole("button", { name: /^Zmazať .*Krajňáka/ }).click();

  // Two dialogs: the confirmation, then the refusal.
  await expect
    .poll(() => refusals.join(" | "), { timeout: 25_000 })
    .toMatch(/nemožno zmazať/i);
  await expect(refusals.join(" | ")).toMatch(/PRESUNÚŤ/);

  // And it is still there.
  await expect(
    page.getByTestId("existing-courses").getByText(/Krajňáka/)
  ).toBeVisible();
});

test("a slope nobody has booked can be renamed and removed", async ({
  page,
}) => {
  await putTempCourse();
  page.on("dialog", (d) => d.accept());

  await signInAsAdmin(page);
  await openSlopeBlock(page);

  const list = page.getByTestId("existing-courses");
  await expect(list.getByText(TEMP_NAME)).toBeVisible({ timeout: 20_000 });

  // Rename it. The document id must not follow the name: every booking and
  // closure refers to the slope by that id.
  await page.getByRole("button", { name: `Upraviť ${TEMP_NAME}` }).click();
  const edit = page.getByTestId("course-edit");
  await expect(edit).toBeVisible({ timeout: 20_000 });
  await edit.locator('input[type="text"]').fill("E2E premenovaná");
  await edit.getByRole("button", { name: /Uložiť zmeny/ }).click();

  await expect(list.getByText("E2E premenovaná")).toBeVisible({
    timeout: 20_000,
  });
  expect(await tempCourseExists()).toBe(true);

  // Then remove it.
  await page.getByRole("button", { name: /^Zmazať E2E premenovaná/ }).click();
  await expect(list.getByText("E2E premenovaná")).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect.poll(() => tempCourseExists(), { timeout: 20_000 }).toBe(false);
});
