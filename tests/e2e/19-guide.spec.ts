import { test, expect } from "@playwright/test";

/**
 * "Návod ako postupovať" — the three tabs, and the deadlines in them.
 *
 * The guide used to be screenshots; it is now prose, and prose can quietly
 * contradict the calendar. The deadlines it quotes come from the resort's own
 * settings through `describeCutoff`, the same call the calendar makes, so this
 * changes the setting and expects the guide to follow. A hardcoded sentence
 * would pass every other test in the suite.
 */

const RESORT =
  "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";
const HEADERS = { Authorization: "Bearer owner", "Content-Type": "application/json" };

const setChangeCutoff = async (mode: string, minutes: number) => {
  await fetch(
    `${RESORT}?updateMask.fieldPaths=changeCutoffMode&updateMask.fieldPaths=changeCutoffMinutes`,
    {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({
        fields: {
          changeCutoffMode: { stringValue: mode },
          changeCutoffMinutes: { integerValue: String(minutes) },
        },
      }),
    }
  );
};

// The seeded default, so the rest of the suite finds what it expects.
const restore = () => setChangeCutoff("minutes", 120);

test.afterEach(restore);

test("the guide explains the resort's own deadlines", async ({ page }) => {
  await setChangeCutoff("minutes", 45);

  await page.goto("/resort/Bachledka");
  await page.getByRole("button", { name: "Návod" }).click();

  const guide = page.getByRole("dialog");
  await expect(guide.getByRole("heading", { name: "Návod ako postupovať" })).toBeVisible();

  // Opens on the first tab.
  await expect(guide.getByText("Vyberte zjazdovku a deň.")).toBeVisible();
  await expect(guide.getByText(/Rezervovať sa dá najneskôr/)).toBeVisible();

  await guide.getByRole("tab", { name: "Úprava a zrušenie" }).click();
  await expect(
    guide.getByText("Meniť a rušiť sa dá najneskôr 45 minút pred začiatkom.", { exact: false })
  ).toBeVisible();

  await guide.getByRole("tab", { name: "Kontakt" }).click();
  await expect(guide.getByRole("link", { name: /@/ })).toBeVisible();
  await expect(guide.getByAltText(/WhatsApp/)).toBeVisible();

  // And the deadline follows the setting rather than sitting in the markup.
  await guide.getByRole("tab", { name: "Úprava a zrušenie" }).click();
  await expect(guide.getByText(/45 minút pred začiatkom/)).toBeVisible();

  await restore();
  await page.reload();
  await page.getByRole("button", { name: "Návod" }).click();
  await page.getByRole("dialog").getByRole("tab", { name: "Úprava a zrušenie" }).click();
  await expect(
    page.getByRole("dialog").getByText(/2 hodiny pred začiatkom/)
  ).toBeVisible();
});
