import { test, expect } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  deleteSeason,
  openAccountMenu,
  openAdminSection,
  seasonIds,
} from "./helpers";

/**
 * Which slope shows a calendar, and what a slope without one says.
 *
 * The page used to pick seasons by matching the season's *name* against a
 * string built from today's date. On the seeded production data that means
 * Malá Franková rendered nothing at all — no calendar and no explanation,
 * indistinguishable from a broken page — while Krajňáka worked purely because
 * somebody had typed "2026/2027" into its season name.
 */


/**
 * Picks a slope by part of its name.
 *
 * The slopes are a row of buttons above the calendar. Matching on a fragment
 * keeps the test independent of the long names and of the typo in the data
 * ("Tréningové cetrum").
 */
async function selectSlope(page: any, fragment: string) {
  const button = page
    .getByRole("group", { name: "Zjazdovka" })
    .getByRole("button", { name: new RegExp(fragment) })
    .first();
  await expect(button).toBeVisible({ timeout: 30_000 });
  await button.click();
  return button;
}

test("a slope with a running season shows its calendar", async ({ page }) => {
  await page.goto("/resort/Bachledka");

  // Krajňáka's season covers today by its dates, so it renders.
  await selectSlope(page, "Krajňáka");
  await expect(page.getByTestId("slot-card").first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("no-season")).toHaveCount(0);
});

test("a slope whose seasons have all finished says so", async ({ page }) => {
  await page.goto("/resort/Bachledka");

  // Malá Franková's newest season ended 2026-06-10. The honest answer is that
  // there is no current calendar — not an empty page.
  await selectSlope(page, "Malá Franková");

  const message = page.getByTestId("no-season");
  await expect(message).toBeVisible({ timeout: 30_000 });
  await expect(message).toContainText(/nie je vytvorený/i);
  await expect(page.getByTestId("slot-card")).toHaveCount(0);
});

/**
 * A slope is a "zjazdovka"; the lines on it are "trate".
 *
 * The admin screens called both of them a "trať", which is why a sentence like
 * "Rezervovaná trať X v trati 2" was impossible to read. A half-done rename
 * would be worse than none, so the labels are asserted rather than eyeballed.
 */
test("the admin screens call a slope a zjazdovka", async ({ page }) => {
  page.on("dialog", (d) => d.accept());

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

  await page.goto("/AdminPage");
  await openAdminSection(page, "Zjazdovky");

  await expect(page.getByText("Názov zjazdovky", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Počet tratí", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Pridať zjazdovku" })
  ).toBeVisible();

  // The per-line wording stays: these really are lines on a slope.
  await expect(
    page.getByText("Maximum na jednej trati v jednom bloku")
  ).toHaveCount(1);

  // The seasons are chosen by slope, under that name.
  await openAdminSection(page, "Sezóny");
  await expect(page.getByLabel("Zjazdovka")).toBeVisible({ timeout: 20_000 });
});

/**
 * Adding a season: see what is there, and be refused when it clashes.
 *
 * Overlap is not cosmetic. The page picks what to show by date, so two seasons
 * covering the same day would both render, one under the other.
 */
test("the season form lists what exists and refuses an overlap", async ({
  page,
}) => {
  const KRAJNAKA = "Tr_ningov__centrum_O_a_V_Kraj_aka";
  const created = "e2e_nova_sezona";
  const neighbour = "e2e_sused";
  await deleteSeason("Bachledka", KRAJNAKA, created);
  await deleteSeason("Bachledka", KRAJNAKA, neighbour);

  page.on("dialog", (d) => d.accept());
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

  await page.goto("/AdminPage");
  await openAdminSection(page, "Sezóny");

  // The resort comes from the header picker (Bachledka is the first); the
  // slope from the select in the list's header.
  const form = page.locator(".add-season-form");
  const slope = page.getByLabel("Zjazdovka");
  await expect(slope).toBeVisible({ timeout: 30_000 });
  await slope.selectOption(KRAJNAKA);

  const list = page.getByTestId("existing-seasons");

  // By its label, not its placeholder: the placeholder is the current season
  // worked out from today, so pinning it here would make this spec expire.
  const name = form.getByLabel("Názov sezóny");
  const dates = form.locator('input[type="date"]');
  const save = form.getByRole("button", { name: /Pridať kalendár/ });

  /*
   * The season to clash with is this test's own.
   *
   * It used to be the seeded "dg 2026/2027", by name and by both its dates
   * — and the screens this spec covers are the ones that can rename a
   * calendar and move its dates. The first administrator to use them on
   * that season turned this test red, which says nothing about the app.
   */
  await name.fill("e2e sused");
  await dates.nth(0).fill("2028-01-01");
  await dates.nth(1).fill("2028-03-31");
  await save.click();

  // What is there, with the dates — which is the point: a clash should be
  // apparent before anything is typed.
  await expect(list).toContainText("e2e sused", { timeout: 20_000 });
  await expect(list).toContainText("01.01.2028");
  await expect(list).toContainText("31.03.2028");

  // Overlaps e2e sused, which runs to 2028-03-31.
  await name.fill("e2e nova sezona");
  await dates.nth(0).fill("2028-02-01");
  await dates.nth(1).fill("2028-05-31");
  await save.click();

  const error = page.getByTestId("season-error");
  await expect(error).toBeVisible({ timeout: 20_000 });
  await expect(error).toContainText(/Prekrýva sa/i);
  await expect(error).toContainText("e2e sused");
  expect(await seasonIds("Bachledka", KRAJNAKA)).not.toContain(created);

  // The end before the start is refused on its own terms.
  await dates.nth(0).fill("2027-03-01");
  await dates.nth(1).fill("2027-02-01");
  await save.click();
  await expect(error).toContainText(/pred jej začiatkom/i, { timeout: 20_000 });
  expect(await seasonIds("Bachledka", KRAJNAKA)).not.toContain(created);

  // Clear of every other season, so it saves and shows up in the list.
  await dates.nth(0).fill("2028-06-01");
  await dates.nth(1).fill("2028-08-31");
  await save.click();

  await expect
    .poll(() => seasonIds("Bachledka", KRAJNAKA), { timeout: 20_000 })
    .toContain(created);
  await expect(list).toContainText("e2e nova sezona");

  // And the same name is now refused as well, whatever the dates.
  await name.fill("e2e nova sezona");
  await dates.nth(0).fill("2028-09-01");
  await dates.nth(1).fill("2028-10-01");
  await save.click();
  await expect(error).toContainText(/u\u017e na tejto zjazdovke existuje/i, {
    timeout: 20_000,
  });

  await deleteSeason("Bachledka", KRAJNAKA, created);
  await deleteSeason("Bachledka", KRAJNAKA, neighbour);
});

/**
 * Renaming a calendar.
 *
 * The edit window used to show the name as plain text and say it could not
 * change, on the belief that the calendar "remembers its days by its name".
 * It does not — the days are in `weeks` on the same document and no booking
 * refers to a season at all. The belief cost a real season in production its
 * right name, after an administrator followed the form's hardcoded example.
 */
test("a calendar can be renamed, and not onto another one's name", async ({
  page,
}) => {
  const KRAJNAKA = "Tr_ningov__centrum_O_a_V_Kraj_aka";
  const created = "e2e_premenovanie";
  const neighbour = "e2e_sused";
  await deleteSeason("Bachledka", KRAJNAKA, created);
  await deleteSeason("Bachledka", KRAJNAKA, neighbour);

  page.on("dialog", (d) => d.accept());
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
  await openAdminSection(page, "Sezóny");
  const slope = page.getByLabel("Zjazdovka");
  await expect(slope).toBeVisible({ timeout: 30_000 });
  await slope.selectOption(KRAJNAKA);

  // Two of our own, well clear of the seeded seasons: one to rename, and one
  // whose name it may not be renamed onto. Both are this test's, because the
  // seeded season it used to collide with is exactly the kind of season an
  // administrator can now rename and move — and the first one who did turned
  // this test red.
  const form = page.locator(".add-season-form");
  const addSeason = async (name: string, from: string, to: string) => {
    await form.getByLabel("Názov sezóny").fill(name);
    await form.locator('input[type="date"]').nth(0).fill(from);
    await form.locator('input[type="date"]').nth(1).fill(to);
    await form.getByRole("button", { name: "Pridať kalendár" }).click();
    await expect(page.getByTestId("existing-seasons")).toContainText(name, {
      timeout: 20_000,
    });
  };
  await addSeason("e2e sused", "2028-01-01", "2028-03-31");
  await addSeason("e2e premenovanie", "2027-08-02", "2027-09-30");

  const list = page.getByTestId("existing-seasons");
  await expect(list).toContainText("e2e premenovanie", { timeout: 20_000 });

  const row = list.locator("li", { hasText: "e2e premenovanie" }).first();
  await row.getByRole("button", { name: "Upraviť" }).click();

  const modal = page.getByTestId("season-edit");
  const nameField = modal.getByLabel("Názov");
  const save = modal.getByRole("button", { name: "Uložiť zmeny" });
  const error = page.getByTestId("season-edit-error");

  // Not onto a name another calendar on this slope already carries.
  await nameField.fill("e2e sused");
  await save.click();
  await expect(error).toContainText(/u\u017e na tejto zjazdovke existuje/i, {
    timeout: 20_000,
  });

  // Nor onto nothing at all.
  await nameField.fill("   ");
  await save.click();
  await expect(error).toContainText(/potrebuje n\u00e1zov/i, { timeout: 20_000 });

  await nameField.fill("e2e premenovana sezona");
  await save.click();
  await expect(list).toContainText("e2e premenovana sezona", { timeout: 20_000 });
  await expect(list).not.toContainText("e2e premenovanie");

  // The document kept its id and its days; only the label moved.
  expect(await seasonIds("Bachledka", KRAJNAKA)).toContain(created);

  await deleteSeason("Bachledka", KRAJNAKA, created);
  await deleteSeason("Bachledka", KRAJNAKA, neighbour);
});

/**
 * A season created through the form covers its own dates and nothing else.
 *
 * The calendar renders exactly the days stored on the season document, and
 * the generator used to step back to the Monday on or before the start and
 * list every day from there. A season opening on a Friday therefore carried
 * the Monday to Thursday before it — and those days were bookable. Reported
 * from production on track 7: season from 2027-01-01, bookings from
 * 2026-12-28.
 */
test("a season's days start on its start date, whatever weekday that is", async ({
  page,
}) => {
  const KRAJNAKA = "Tr_ningov__centrum_O_a_V_Kraj_aka";
  const created = "e2e_piatkova_sezona";
  await deleteSeason("Bachledka", KRAJNAKA, created);

  page.on("dialog", (d) => d.accept());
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
  await openAdminSection(page, "Sezóny");
  const slope = page.getByLabel("Zjazdovka");
  await expect(slope).toBeVisible({ timeout: 30_000 });
  await slope.selectOption(KRAJNAKA);

  // 2027-10-01 is a Friday; the Monday of its week is 2027-09-27.
  const form = page.locator(".add-season-form");
  await form.getByLabel("Názov sezóny").fill("e2e piatkova sezona");
  await form.locator('input[type="date"]').nth(0).fill("2027-10-01");
  await form.locator('input[type="date"]').nth(1).fill("2027-10-31");
  await form.getByRole("button", { name: "Pridať kalendár" }).click();

  await expect(page.getByTestId("existing-seasons")).toContainText(
    "e2e piatkova sezona",
    { timeout: 20_000 }
  );

  const doc = await (
    await fetch(
      "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/" +
        `resorts/Bachledka/courses/${KRAJNAKA}/seasons/${created}`,
      { headers: { Authorization: "Bearer owner" } }
    )
  ).json();

  const days: string[] = (doc.fields?.weeks?.arrayValue?.values ?? []).flatMap(
    (w: any) =>
      (w.mapValue.fields.days?.arrayValue?.values ?? []).map(
        (d: any) => d.mapValue.fields.date.stringValue
      )
  );

  expect(days[0]).toBe("2027-10-01");
  expect(days.filter((d) => d < "2027-10-01")).toEqual([]);
  expect(days.filter((d) => d > "2027-10-31")).toEqual([]);
  // The strip still begins on the Monday; the season simply joins it later.
  expect(doc.fields.weeks.arrayValue.values[0].mapValue.fields.startOfWeek.stringValue).toBe(
    "2027-09-27"
  );

  await deleteSeason("Bachledka", KRAJNAKA, created);
});
