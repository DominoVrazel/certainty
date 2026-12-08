import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, DEV_PASSWORD, openAccountMenu, openAdminSection } from "./helpers";

/** A measuring stick, not an assertion: prints how long screens take to arrive. */
test.setTimeout(240_000);

/*
 * A measuring stick, not a test: it asserts nothing about the app and takes
 * minutes. Run it on purpose:
 *
 *   PERF=1 npx playwright test tests/e2e/zz-perf.spec.ts
 */
test.skip(!process.env.PERF, "merianie — spustite s PERF=1");


const median = (xs: number[]) =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test("merianie: kalendar a administracia", async ({ browser }) => {
  const runs = 3;
  const club: number[] = [];
  const grid: number[] = [];

  for (let i = 0; i < runs; i += 1) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto("/resort/Bachledka");
    await expect(page.getByRole("tablist", { name: "Dni týždňa" })).toBeVisible({
      timeout: 60_000,
    });
    club.push(Date.now() - t0);
    await expect(page.locator(".rc-cell").first()).toBeVisible({ timeout: 60_000 });
    grid.push(Date.now() - t0);
    await ctx.close();
  }

  const adminLoad: number[] = [];
  const overview: number[] = [];
  const users: number[] = [];
  const report: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("dialog", (d) => d.accept());
    await page.goto("/resort/Bachledka");
    await openAccountMenu(page);
    await page.getByRole("button", { name: "Prihlásiť" }).first().click();
    await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
    await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
    await page.getByRole("button", { name: "Prihlásiť", exact: true }).last().click();
    await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({
      timeout: 60_000,
    });

    const t0 = Date.now();
    await page.goto("/AdminPage");
    await expect(page.getByRole("button", { name: "Prehľad" })).toBeVisible({
      timeout: 60_000,
    });
    adminLoad.push(Date.now() - t0);

    // The rows, not the heading: the heading is there before any read.
    const t1 = Date.now();
    await expect(
      page.locator(".sw-label").first()
    ).toBeVisible({ timeout: 60_000 });
    overview.push(Date.now() - t1);

    // And the monthly report's own numbers.
    const t3 = Date.now();
    await expect(
      page.locator("[data-testid='report-summary']").first()
    ).toBeVisible({ timeout: 60_000 });
    report.push(Date.now() - t3);

    const t2 = Date.now();
    await openAdminSection(page, "Používatelia");
    await expect(page.getByPlaceholder(/Hľadať/i)).toBeVisible({ timeout: 60_000 });
    users.push(Date.now() - t2);
    await ctx.close();
  }

  console.log(
    JSON.stringify(
      {
        klub_pas_dni_ms: median(club),
        klub_mriezka_ms: median(grid),
        admin_shell_ms: median(adminLoad),
        admin_sezonny_tyzden_ms: median(overview),
        admin_mesacny_report_ms: median(report),
        admin_pouzivatelia_ms: median(users),
        vsetky: { club, grid, adminLoad, overview, report, users },
      },
      null,
      1
    )
  );
});
