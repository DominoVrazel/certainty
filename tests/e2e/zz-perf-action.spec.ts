import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, DEV_PASSWORD, openAccountMenu } from "./helpers";

test.setTimeout(180_000);

/*
 * A measuring stick, not a test: it asserts nothing about the app and takes
 * minutes. Run it on purpose:
 *
 *   PERF=1 npx playwright test tests/e2e/zz-perf.spec.ts
 */
test.skip(!process.env.PERF, "merianie — spustite s PERF=1");


/** What happens between the last click and the alert. */
test("merianie: rezervacia -> alert", async ({ page }) => {
  const calls: { url: string; ms: number; at: number }[] = [];
  const started = new Map<string, number>();
  page.on("request", (r) => started.set(r.url() + r.method() + Math.random(), Date.now()));
  page.on("requestfinished", async (r) => {
    const t = r.timing();
    const url = r.url();
    if (/functions|firestore|googleapis|127\.0\.0\.1:5001|:5001|:8080/.test(url)) {
      calls.push({
        url: url.replace(/^https?:\/\/[^/]+/, "").slice(0, 80),
        ms: Math.round(t.responseEnd - t.requestStart),
        at: Date.now(),
      });
    }
  });

  await page.goto("/resort/Bachledka");
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();
  await page.getByPlaceholder("Váš email").first().fill(ADMIN_EMAIL);
  await page.getByPlaceholder("Vaše heslo").first().fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Prihlásiť", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Môj účet" })).toBeVisible({
    timeout: 60_000,
  });

  const book = page.getByRole("button", { name: "REZERVOVAŤ" }).first();
  await expect(book).toBeVisible({ timeout: 60_000 });
  await book.click();
  await page.locator("#racers").fill("2");
  await page.locator("#tickets").fill("1");

  let clicked = 0;
  let alerted = 0;
  page.once("dialog", async (d) => {
    alerted = Date.now();
    await d.accept();
  });

  calls.length = 0;
  clicked = Date.now();
  await page
    .getByRole("button", { name: /^(REZERVOVAŤ|Rezervovať|Potvrdiť)$/ })
    .last()
    .click();
  await expect.poll(() => alerted, { timeout: 60_000 }).toBeGreaterThan(0);

  const during = calls.filter((c) => c.at >= clicked && c.at <= alerted + 50);
  console.log(
    JSON.stringify(
      {
        klik_po_alert_ms: alerted - clicked,
        poziadaviek_medzitym: during.length,
        poziadavky: during.map((c) => `${c.ms} ms  ${c.url}`),
        po_alerte: calls
          .filter((c) => c.at > alerted + 50)
          .map((c) => `${c.ms} ms  ${c.url}`),
      },
      null,
      1
    )
  );
});
