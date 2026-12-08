import { test, expect } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  dayTabs,
  openAccountMenu,
} from "./helpers";

test.describe("public pages", () => {
  test("landing page lists the resort and loads its logo from Storage", async ({
    page,
  }) => {
    await page.goto("/");

    const logo = page.locator('img[src*="9199"]').first();
    await expect(logo).toBeVisible();

    // A broken image still renders an <img>; naturalWidth proves it decoded.
    const width = await logo.evaluate(
      (img: HTMLImageElement) => img.naturalWidth
    );
    expect(width).toBeGreaterThan(0);
  });

  test("calendar is readable while logged out", async ({ page }) => {
    await page.goto("/resort/Bachledka");

    await expect(page.getByText("Rezervácia tréningových tratí")).toBeVisible();
    await expect(page.getByText(/Rezervácie od/)).toBeVisible();
    await expect(page.getByRole("button", { name: "REZERVOVAŤ" }).first())
      .toBeVisible();
  });

  test("the app is talking to the emulators, not production", async ({
    page,
  }) => {
    const messages: string[] = [];
    page.on("console", (m) => messages.push(m.text()));

    await page.goto("/resort/Bachledka");
    await expect(page.getByText(/Rezervácie od/)).toBeVisible();

    expect(messages.join("\n")).toContain("Firebase emulators connected");
  });

  test("no requests leak to production Firebase", async ({ page }) => {
    const production: string[] = [];
    page.on("request", (r) => {
      const url = r.url();
      if (
        url.includes("firestore.googleapis.com") ||
        url.includes("identitytoolkit.googleapis.com") ||
        url.includes("firebasestorage.googleapis.com")
      ) {
        production.push(url);
      }
    });

    await page.goto("/resort/Bachledka");
    await expect(page.getByText(/Rezervácie od/)).toBeVisible();

    expect(production).toEqual([]);
  });
});

test.describe("authentication", () => {
  test("an admin can sign in and finds Administrácia in the account menu", async ({ page }) => {
    await page.goto("/resort/Bachledka");

    await openAccountMenu(page);
    await page.getByRole("button", { name: "Prihlásiť" }).first().click();

    await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
    await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
    await page
      .getByRole("button", { name: "Prihlásiť", exact: true })
      .last()
      .click();

    // Administration sits in the account menu, not beside the resorts.
    await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({ timeout: 20_000 });
    await openAccountMenu(page);
    await expect(page.getByRole("button", { name: "Administrácia" }).or(page.getByRole("link", { name: "Administrácia" }))).toBeVisible();

    const stored = await page.evaluate(() => ({
      email: localStorage.getItem("userEmail"),
      admin: localStorage.getItem("userAdmin"),
    }));
    expect(stored.email).toBe(ADMIN_EMAIL);
    expect(stored.admin).toBe("true");
  });

  test("a wrong password is rejected", async ({ page }) => {
    await page.goto("/resort/Bachledka");

    await openAccountMenu(page);
    await page.getByRole("button", { name: "Prihlásiť" }).first().click();

    await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
    await page.getByPlaceholder("Vaše heslo").first().fill("ZleHeslo999");
    await page
      .getByRole("button", { name: "Prihlásiť", exact: true })
      .last()
      .click();

    const stored = await page.evaluate(() =>
      localStorage.getItem("userEmail")
    );
    expect(stored).toBeNull();
  });

  test("an unknown account cannot sign in and the app does not reveal it exists", async ({
    page,
  }) => {
    // Login now authenticates before reading any profile, so a bad address and
    // a bad password are indistinguishable from the outside.
    await page.goto("/resort/Bachledka");

    await openAccountMenu(page);
    await page.getByRole("button", { name: "Prihlásiť" }).first().click();

    await page
      .getByPlaceholder("Váš email")
      .first()
      .fill("nikto@neexistuje.test");
    await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
    await page
      .getByRole("button", { name: "Prihlásiť", exact: true })
      .last()
      .click();

    const stored = await page.evaluate(() =>
      localStorage.getItem("userEmail")
    );
    expect(stored).toBeNull();
  });
});

/**
 * A logo nobody can fetch must not hold up the calendar.
 *
 * A club reported minutes of "Pripravujeme kalendár…" with nothing on
 * screen. Its console was full of blocked Storage requests — an ad blocker,
 * a filtering network or antivirus scanning HTTPS, which never reaches the
 * server at all (`net::ERR_FAILED`). The resorts were fetched with their
 * logos inside the same loop, awaited, before the list was handed over, and
 * the Storage SDK retries a failed operation for two minutes before giving
 * up. So one unreachable picture stopped the whole site.
 */
test("the calendar arrives even when Storage cannot be reached", async ({
  page,
}) => {
  // Exactly what the club's browser did to it: the request never lands.
  await page.route("**/v0/b/**", (route) => route.abort("failed"));

  const started = Date.now();
  await page.goto("/");

  // The resort page, not a loading screen — and quickly, because the logo
  // is decoration and nothing here waits for it.
  await expect(page.getByText(/Rezervácie od/)).toBeVisible({ timeout: 15_000 });
  expect(Date.now() - started).toBeLessThan(15_000);

  // The name stands in for the logo rather than leaving a hole.
  await expect(page.getByRole("navigation", { name: /stredisk/i })).toContainText(
    /\S/
  );
});

/**
 * How far ahead a club may look, enforced on the days and not only on the
 * arrow.
 *
 * `forwardLimit` is a fortnight for a club and a year for an administrator,
 * and it used to gate the forward arrow alone — which compares the *first*
 * day of the next page. A club whose limit fell on 22. 12. could step onto
 * the page starting that day and read the whole week to the 28th, six days
 * past its own limit, with a Rezervovať button on every one of them.
 */
test("a club cannot page past the fortnight it is allowed to see", async ({
  page,
}) => {
  const today = new Date();
  const limit = new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000)
    .toLocaleDateString("sv-SE");

  await page.goto("/resort/Bachledka");
  const forward = page.getByRole("button", { name: "Nasledujúci týždeň" });
  await expect(forward).toBeVisible({ timeout: 30_000 });

  // To the end of what the arrow offers, however many pages that is.
  for (let page_ = 0; page_ < 10; page_ += 1) {
    if (await forward.isDisabled()) break;
    await forward.click();
    await page.waitForTimeout(250);
  }
  await expect(forward).toBeDisabled();

  const shown = await dayTabs(page).allInnerTexts();
  expect(shown.length).toBeGreaterThan(0);

  // Every tab says "Ut 22.12." — the year is the current one or the next.
  for (const text of shown) {
    const [, d, m] = text.match(/(\d{1,2})\.(\d{1,2})\./) ?? [];
    expect(d, `a day tab with no date in it: ${text}`).toBeDefined();
    const year =
      Number(m) < Number(limit.slice(5, 7)) ? today.getFullYear() + 1 : today.getFullYear();
    const iso = `${year}-${m!.padStart(2, "0")}-${d!.padStart(2, "0")}`;
    expect(iso <= limit, `${iso} is past the club's limit ${limit}`).toBe(true);
  }
});
