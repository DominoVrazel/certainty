import { test, expect } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  clearFutureTrainings,
  createVerifiedAccount,
  openAccountMenu,
  selectBookedCard,
  setResortAutoConfirm,
  slotDetail,
  uniqueEmail,
} from "./helpers";

test.beforeEach(async () => {
  await clearFutureTrainings();
});

// Self-confirmation is what a resort gets when it turns automatic confirmation
// off, and the default is on. Restored even when a test fails, because the
// whole suite shares one emulator and the setting would otherwise leak into
// another file.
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

test("the resort confirms a booking, and the club is only told", async ({
  browser,
}) => {
  // Confirming is the resort's decision again. A club restating that it will
  // turn up adds nothing to having booked the slot, and it left the party that
  // plans trails and lifts around these bookings with no say at all.
  const email = uniqueEmail("confirm");
  await createVerifiedAccount(email, DEV_PASSWORD);
  await setResortAutoConfirm("Bachledka", false);

  const clubCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  const club = await clubCtx.newPage();
  const admin = await adminCtx.newPage();
  club.on("dialog", (d) => d.accept());
  admin.on("dialog", (d) => d.accept());

  try {
    await signIn(club, email);
    await club.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
    await club.locator("#racers").fill("3");
    await club.locator(".RegButton").last().click();

    // The booking is there and is not confirmed. "Not confirmed" is the
    // absence of the word, not a count of clubs: the cell says POTVRDENÉ once
    // the whole booking is confirmed and nothing before that.
    await expect(club.locator(".rc-cell.mine").first()).toContainText(
      "Čaká na potvrdenie",
      { timeout: 20_000 }
    );
    await expect(club.getByText(/Potvrdené/)).toHaveCount(0);
    // Nothing for the club to click: it has already said it is coming.
    await expect(
      club.getByRole("button", { name: /Potvrdiť/i })
    ).toHaveCount(0);

    await signIn(admin, ADMIN_EMAIL);
    // The confirm button is in the booked block's detail panel.
    await selectBookedCard(admin);
    await slotDetail(admin)
      .getByRole("button", { name: /Potvrdiť rezerváciu/i })
      .click();

    await expect(admin.getByText(/Potvrdené/).first()).toBeVisible({
      timeout: 20_000,
    });
    // Confirmed once, and there is nothing left to confirm.
    await expect(
      admin.getByRole("button", { name: /Potvrdiť rezerváciu/i })
    ).toHaveCount(0);

    await club.reload();
    await expect(club.locator(".rc-cell.mine").first()).toContainText("Potvrdené", {
      timeout: 20_000,
    });

    await slotDetail(admin).locator(".handler-delete").click();
  } finally {
    await clubCtx.close();
    await adminCtx.close();
  }
});

test("an admin can close a single time block instead of the whole track", async ({
  page,
}) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page, ADMIN_EMAIL);

  // Counted on the cards only: the detail panel repeats the button for the
  // selected block, and closing that very block would move the count twice.
  const bookable = page.getByTestId("slot-card").getByRole("button", { name: "Rezervovať" });
  await expect(bookable.first()).toBeVisible({ timeout: 30_000 });
  const blocksBefore = await bookable.count();
  expect(blocksBefore).toBeGreaterThan(2);

  // The calendar opens on a day that can be booked, so closing one of its
  // blocks takes exactly one button away.
  await page.locator("button.track-toggle-button").first().click();

  // Pick one block rather than the whole day.
  const scope = page.locator("#scope");
  await expect(scope).toBeVisible({ timeout: 10_000 });
  const firstBlock = await scope.locator("option").nth(1).getAttribute("value");
  await scope.selectOption(firstBlock!);
  await page.locator("textarea").first().fill("Blok je uzavretý na úpravu");
  await page.getByRole("button", { name: "Potvrdiť" }).click();

  await expect(
    page.getByText(/Blok je uzavretý na úpravu/).first()
  ).toBeVisible({ timeout: 20_000 });

  // The rest of the track stays bookable — the old model could only close
  // the whole day.
  await expect(bookable).toHaveCount(blocksBefore - 1);

  // Reopen through the block's own control in the detail panel: the track
  // header's lock only knows about whole-day closures.
  await page.locator(".rc-cell.closed").first().click();
  await slotDetail(page).getByRole("button", { name: /Otvoriť tento blok/ }).click();
  await expect(page.getByText(/Blok je uzavretý na úpravu/)).toHaveCount(0, {
    timeout: 20_000,
  });
});
