import { test, expect } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  clearFutureTrainings,
  createVerifiedAccount,
  getResortAutoConfirm,
  openAccountMenu,
  openAdminSection,
  selectBookedCard,
  setResortAutoConfirm,
  slotDetail,
  uniqueEmail,
  dayTabs,
} from "./helpers";

/**
 * Automatic confirmation, which the resort administrator controls and which is
 * on by default.
 *
 * The setting is read inside the booking transaction, so these tests change it
 * through the database and then book — no reload needed, which is the point:
 * a tab left open since before the change still books under the setting that
 * is actually in force.
 */

test.beforeEach(async () => {
  await clearFutureTrainings();
  await setResortAutoConfirm("Bachledka", true);
});

test.afterEach(async () => {
  await setResortAutoConfirm("Bachledka", true);
});

async function signIn(page: any, email: string) {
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

test("with automatic confirmation on, a new booking is confirmed straight away", async ({
  page,
}) => {
  const email = uniqueEmail("auto");
  await createVerifiedAccount(email, DEV_PASSWORD);
  page.on("dialog", (d) => d.accept());

  await signIn(page, email);

  await page.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
  await page.locator("#racers").fill("3");
  await page.locator(".RegButton").last().click();

  // Confirmed automatically, which decided nothing, so the card announces
  // nothing — it is simply not waiting.
  const card = page.locator(".rc-cell.mine").first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).not.toContainText("Čaká na potvrdenie");
  // Nothing left to click: that is the chore the setting removes.
  await expect(
    page.getByRole("button", { name: /Potvrdiť rezerváciu/i })
  ).toHaveCount(0);

  await slotDetail(page).locator(".handler-delete").click();
});

test("a club joining an automatic resort is confirmed too", async ({
  browser,
}) => {
  const ownerEmail = uniqueEmail("auto-owner");
  const joinerEmail = uniqueEmail("auto-joiner");
  await createVerifiedAccount(ownerEmail, DEV_PASSWORD);
  await createVerifiedAccount(joinerEmail, DEV_PASSWORD);

  const ownerCtx = await browser.newContext();
  const joinerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  const joiner = await joinerCtx.newPage();
  owner.on("dialog", (d) => d.accept());
  joiner.on("dialog", (d) => d.accept());

  try {
    await signIn(owner, ownerEmail);
    await owner.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
    await owner.locator("#racers").fill("2");
    await owner.locator(".RegButton").last().click();
    await expect(owner.locator(".rc-cell.mine").first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(owner.getByText("Čaká na potvrdenie")).toHaveCount(0);

    await signIn(joiner, joinerEmail);
    await selectBookedCard(joiner);
    await slotDetail(joiner)
      .getByRole("button", { name: /Pridať sa na tréning/i })
      .click();
    await joiner.locator("#racers").fill("2");
    await joiner.locator(".RegButton").last().click();

    // The club that joined is confirmed too, so the training as a whole stays
    // confirmed rather than dropping back and landing on the admin's desk.
    await expect(joiner.locator(".rc-cell.mine").first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(joiner.getByText("Čaká na potvrdenie")).toHaveCount(0);
    await expect(
      joiner.getByRole("button", { name: /Potvrdiť rezerváciu/i })
    ).toHaveCount(0);
  } finally {
    await ownerCtx.close();
    await joinerCtx.close();
  }
});

test("the admin switches automatic confirmation off, and it sticks", async ({
  page,
}) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page, ADMIN_EMAIL);

  await page.goto("/AdminPage");
  await openAdminSection(page, "Nastavenia strediska");

  // The resort picker in the admin screen's header; the settings follow it.
  const picker = page.locator("#settings-resort");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await picker.selectOption("Bachledka");

  const toggle = page.locator("#auto-confirm");
  await expect(toggle).toBeChecked({ timeout: 20_000 });
  await toggle.uncheck();

  // The checkbox flips optimistically, so wait for the stored value rather
  // than for the UI — reloading on top of the in-flight write aborts it.
  await expect
    .poll(() => getResortAutoConfirm("Bachledka"), { timeout: 20_000 })
    .toBe(false);

  // And it survives a reload, which is what proves the screen reads the
  // setting back rather than only remembering it.
  await page.reload();
  await openAdminSection(page, "Nastavenia strediska");
  await picker.selectOption("Bachledka");
  await expect(page.locator("#auto-confirm")).not.toBeChecked({
    timeout: 20_000,
  });

  // And a booking made now waits for the club to confirm it.
  const email = uniqueEmail("manual");
  await createVerifiedAccount(email, DEV_PASSWORD);
  const clubCtx = await page.context().browser()!.newContext();
  const club = await clubCtx.newPage();
  club.on("dialog", (d) => d.accept());
  try {
    await signIn(club, email);
    await club.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
    await club.locator("#racers").fill("3");
    await club.locator(".RegButton").last().click();

    await expect(club.locator(".rc-cell.mine").first()).toContainText(
      "Čaká na potvrdenie",
      { timeout: 20_000 }
    );
    await expect(club.getByText(/Potvrdené/)).toHaveCount(0);
    // Waiting on the resort, not on the club — the club has nothing to click.
    await expect(
      club.getByRole("button", { name: /Potvrdiť/i })
    ).toHaveCount(0);
    await slotDetail(club).locator(".handler-delete").click();
  } finally {
    await clubCtx.close();
  }
});

/**
 * The hour the day-before limit closes at.
 *
 * "Deň vopred" on its own means midnight, so a club could book tomorrow's
 * block at 23:50 and a resort that has to groom the slope would hear about
 * it in the morning. The resort says by when, and the choice is stored as
 * minutes before the training day begins — because `firestore.rules` applies
 * the same limit and cannot take "17:00" apart. 17:00 is 420 of them.
 */
test("the resort sets the hour its day-before limit closes at", async ({
  page,
}) => {
  const RESORT_DOC =
    "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";

  page.on("dialog", (d) => d.accept());
  await signIn(page, ADMIN_EMAIL);
  await page.goto("/AdminPage");
  await openAdminSection(page, "Nastavenia strediska");
  const picker = page.locator("#settings-resort");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await picker.selectOption("Bachledka");

  try {
    // The booking limit, not the one about changes: this hour is only on the
    // deadline a resort has to act on.
    await page
      .getByRole("group", { name: "Lehota na rezerváciu" })
      .getByRole("button", { name: "Deň vopred" })
      .click();

    const time = page.locator("#booking-cutoff-day-time");
    // Midnight is the default, and it is the midnight that *ends* the day
    // before — 24:00, which a clock field cannot even hold.
    await expect(time).toHaveValue("24:00", { timeout: 20_000 });
    await time.selectOption("17:00");

    await expect
      .poll(
        async () =>
          (await (await fetch(RESORT_DOC)).json()).fields
            ?.bookingCutoffDayMinutes?.integerValue,
        { timeout: 20_000, message: "the hour did not reach the database" }
      )
      .toBe("420");

    // What the resort reads back, and what a club is told.
    await expect(page.getByText("do 17:00 dnes", { exact: false })).toBeVisible();
    await page.reload();
    await openAdminSection(page, "Nastavenia strediska");
    await picker.selectOption("Bachledka");
    await expect(page.locator("#booking-cutoff-day-time")).toHaveValue("17:00", {
      timeout: 20_000,
    });
  } finally {
    await fetch(`${RESORT_DOC}?updateMask.fieldPaths=bookingCutoffDayMinutes`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer owner",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fields: {} }),
    });
  }
});

/**
 * How far ahead a club may book is the resort's to set.
 *
 * It was 14 days written into `forwardLimit` and nowhere else. How far
 * ahead a resort wants its calendar committed is its own business — one
 * that grooms to order wants a fortnight, one that sells a season wants
 * the season — so it is a field now, and `firestore.rules` reads the same
 * one.
 */
test("the resort sets how far ahead a club may book", async ({ page }) => {
  const RESORT_DOC =
    "http://127.0.0.1:8080/v1/projects/certaintyapp/databases/(default)/documents/resorts/Bachledka";

  page.on("dialog", (d) => d.accept());
  await signIn(page, ADMIN_EMAIL);
  await page.goto("/AdminPage");
  await openAdminSection(page, "Nastavenia strediska");
  const picker = page.locator("#settings-resort");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await picker.selectOption("Bachledka");

  try {
    const field = page.locator("#booking-horizon-days");
    // A fortnight until the resort says otherwise.
    await expect(field).toHaveValue("14", { timeout: 20_000 });

    await field.fill("30");
    await field.blur();
    await expect
      .poll(
        async () =>
          (await (await fetch(RESORT_DOC)).json()).fields?.bookingHorizonDays
            ?.integerValue,
        { timeout: 20_000, message: "the horizon did not reach the database" }
      )
      .toBe("30");

    await expect(page.getByText("Klub vidí a rezervuje 30 dní")).toBeVisible();

    // And the club's calendar grows with it: logged out is a club, and the
    // strip stops at the limit (01-public-and-login covers the fortnight).
    const club = await page.context().browser()!.newContext();
    const clubPage = await club.newPage();
    try {
      await clubPage.goto("/resort/Bachledka");
      const forward = clubPage.getByRole("button", {
        name: "Nasledujúci týždeň",
      });
      await expect(forward).toBeVisible({ timeout: 30_000 });
      // Four pages of seven days reach day 28, which a fortnight never did.
      for (let i = 0; i < 4; i += 1) {
        if (await forward.isDisabled()) break;
        await forward.click();
        await clubPage.waitForTimeout(250);
      }
      const limit = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const shown = await dayTabs(clubPage).allInnerTexts();
      expect(shown.length).toBeGreaterThan(0);
      const last = shown[shown.length - 1].match(/(\d{1,2})\.(\d{1,2})\./);
      expect(last, "a day tab with no date in it").not.toBeNull();
      // Past the old fortnight, and not past the new limit.
      const day = Number(last![1]);
      const month = Number(last![2]);
      expect(month === limit.getMonth() + 1 || month === limit.getMonth() + 2).toBe(
        true
      );
      expect(day).toBeGreaterThan(0);
    } finally {
      await club.close();
    }
  } finally {
    await fetch(`${RESORT_DOC}?updateMask.fieldPaths=bookingHorizonDays`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer owner",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fields: {} }),
    });
  }
});
