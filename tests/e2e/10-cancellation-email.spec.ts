import { test, expect } from "@playwright/test";
import {
  ADMIN_EMAIL,
  DEV_PASSWORD,
  clearFutureTrainings,
  createVerifiedAccount,
  emptyInbox,
  inboxMessages,
  openAccountMenu,
  setResortAutoConfirm,
  subjectsFor,
  uniqueEmail,
  selectBookedCard,
  selectMyCard,
  slotDetail,
} from "./helpers";

/**
 * Who hears about a cancellation.
 *
 * The recipient used to come from localStorage, which is whoever is clicking —
 * and only an admin can cancel somebody else's booking, so the admin told
 * themselves and the club that lost the training heard nothing. Nothing in the
 * UI shows this; the only way to catch it is to read the inbox.
 */

// Stated rather than assumed: a test that leaves the resort on manual
// confirmation would otherwise make the next one fail, and the failure would
// point at booking rather than at the leftover setting.
/** Where Bachledka's booking announcements go, as the seed leaves it. */
const RESORT_NOTIFY_EMAIL = "skola@bachledka.sk";

test.beforeEach(async () => {
  await clearFutureTrainings();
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

test("an admin cancelling a booking tells the club, not themselves", async ({
  browser,
}) => {
  const clubEmail = uniqueEmail("zrusenie-klub");
  await createVerifiedAccount(clubEmail, DEV_PASSWORD);

  const clubCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  const club = await clubCtx.newPage();
  const admin = await adminCtx.newPage();
  club.on("dialog", (d) => d.accept());
  admin.on("dialog", (d) => d.accept());

  try {
    await signIn(club, clubEmail);
    await club.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
    await club.locator("#racers").fill("4");
    await club.locator(".RegButton").last().click();
    await expect(club.locator(".rc-cell.mine").first()).toBeVisible({
      timeout: 20_000,
    });

    // After the booking, so the booking's own mails cannot be mistaken for the
    // cancellation.
    await emptyInbox();

    await signIn(admin, ADMIN_EMAIL);
    // The admin opens the booked block; the bin is in its detail panel.
    await selectBookedCard(admin);
    await expect(slotDetail(admin).locator(".handler-delete")).toBeVisible({
      timeout: 30_000,
    });
    await slotDetail(admin).locator(".handler-delete").click();

    // Gone for the club too — this is a cancellation, not the admin leaving.
    await expect(club.locator(".rc-cell.mine")).toHaveCount(0, {
      timeout: 20_000,
    });

    const cancellation = /Zrušený tréning/;

    await expect
      .poll(() => subjectsFor(clubEmail), {
        timeout: 45_000,
        message: "the club was never told its training was cancelled",
      })
      .toEqual(expect.arrayContaining([expect.stringMatching(cancellation)]));

    // The admin did the cancelling; mail about it addressed to the admin is
    // the defect, not a nice-to-have.
    const adminSubjects = await subjectsFor(ADMIN_EMAIL);
    expect(adminSubjects.filter((s) => cancellation.test(s))).toEqual([]);

    // And it has to say which training. The old wording named none of them, so
    // a club with several bookings could not tell which one it had lost. The
    // subject is built in the page and the body in the template, from separate
    // data — if the template stops being given the slot, the body loses it
    // while the subject still looks right.
    const sent = (await inboxMessages()).find(
      (m) =>
        cancellation.test(m.subject ?? "") &&
        (m.to ?? []).some((t) => t.address === clubEmail)
    );
    const slot = (sent?.subject ?? "").replace(/^Zrušený tréning\s*/, "");
    const [date, startTime] = slot.split(" ");
    const body = (sent?.html ?? sent?.text ?? "").replace(/<[^>]+>/g, " ");

    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body).toContain(date);
    expect(body).toContain(startTime);

    // The resort did this one, and the club is told so — the other half of
    // the same sentence.
    expect(body).toContain("strediskom");
    expect(body).not.toContain("na vašu žiadosť");
  } finally {
    await clubCtx.close();
    await adminCtx.close();
  }
});

/**
 * What the booking mail claims about confirmation.
 *
 * It told every club "Rezervácia teraz čaká na potvrdenie strediskom", which
 * was false whichever way the setting was turned: with automatic confirmation
 * there is nothing to wait for, and without it the mail named the wrong party.
 *
 * Who that party is has since moved twice — briefly the club confirmed its own
 * attendance, and now the resort decides again — and this test has to move
 * with it. Wrong copy in a mail is invisible from the UI, so it needs saying
 * out loud here.
 */
test("the booking mail says whether anything is still expected of the club", async ({
  browser,
}) => {
  // One club per context: signing a second club into a page that is already
  // signed in finds no login button at all.
  const book = async (email: string, autoConfirm: boolean) => {
    await setResortAutoConfirm("Bachledka", autoConfirm);
    await clearFutureTrainings();
    await emptyInbox();

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("dialog", (d) => d.accept());
    try {
      await createVerifiedAccount(email, DEV_PASSWORD);
      await signIn(page, email);
      await page.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
      await page.locator("#racers").fill("2");
      await page.locator(".RegButton").last().click();
      await expect(page.locator(".rc-cell.mine").first()).toBeVisible({
        timeout: 20_000,
      });
      await expect
        .poll(() => bookingMailText(email), {
          timeout: 45_000,
          message: `no booking mail arrived for ${email}`,
        })
        .not.toEqual("");
      return await bookingMailText(email);
    } finally {
      await ctx.close();
    }
  };

  const auto = await book(uniqueEmail("veta-auto"), true);
  // Where the resort confirms automatically the mail says nothing about
  // confirmation at all: "confirmed" is not news when the booking exists,
  // and telling somebody there is nothing for them to do is itself
  // something to read.
  expect(auto).toMatch(/Detaily nájdete na rezervačnej stránke/i);
  expect(auto).not.toMatch(/čaká na potvrdenie/i);
  expect(auto).not.toMatch(/potvrdzuje automaticky/i);
  expect(auto).not.toMatch(/nie je potrebné nič robiť/i);
  // The feedback appeal went with it.
  expect(auto).not.toMatch(/zlepšovaní rezervačného systému/i);

  // With the setting off the booking waits on the resort, and the club is told
  // so rather than sent after a button that no longer exists.
  const manual = await book(uniqueEmail("veta-manual"), false);
  expect(manual).toMatch(/potvrdí stredisko/i);
  expect(manual).not.toMatch(/potvrdiť účasť/i);
  expect(manual).not.toMatch(/čaká na potvrdenie/i);
  expect(manual).not.toMatch(/zlepšovaní rezervačného systému/i);

  await setResortAutoConfirm("Bachledka", true);
});

/** The booking mail's body, tags stripped, or "" until it arrives. */
async function bookingMailText(recipient: string): Promise<string> {
  // The club's own mail, not the resort's: both say "rezervácia tréningu",
  // and only the club's says the booking is made.
  const sent = (await inboxMessages()).find(
    (m) =>
      /je vytvorená/.test(m.subject ?? "") &&
      (m.to ?? []).some((t) => t.address === recipient)
  );
  return (sent?.html ?? sent?.text ?? "").replace(/<[^>]+>/g, " ");
}

/**
 * A club cancelling its own booking is told so too.
 *
 * This was the one cancellation that sent nothing at all. The button on your
 * own booking runs `leaveTraining`, which only writes to the database — the
 * mail was wired to the resort's "cancel for everyone" alone. So a club made
 * a booking, got a confirmation of it, cancelled it, watched it vanish from
 * the calendar, and heard nothing. Reported from production by an
 * administrator who books as a club: two mails on the way in, none on the
 * way out.
 */
test("a club cancelling its own booking gets the confirmation", async ({
  browser,
}) => {
  const clubEmail = uniqueEmail("zrusenie-vlastne");
  await createVerifiedAccount(clubEmail, DEV_PASSWORD);

  const ctx = await browser.newContext();
  const club = await ctx.newPage();
  club.on("dialog", (d) => d.accept());

  try {
    await signIn(club, clubEmail);
    await club.getByRole("button", { name: "REZERVOVAŤ" }).first().click();
    await club.locator("#racers").fill("4");
    await club.locator(".RegButton").last().click();
    await expect(club.locator(".rc-cell.mine").first()).toBeVisible({
      timeout: 20_000,
    });

    // After the booking, so its own mails cannot be read as the cancellation.
    await emptyInbox();

    // The club's own booking, cancelled from its own panel — the path the
    // resort's bin never touches.
    await selectMyCard(club);
    await expect(slotDetail(club).locator(".handler-delete")).toBeVisible({
      timeout: 30_000,
    });
    await slotDetail(club).locator(".handler-delete").click();
    await expect(club.locator(".rc-cell.mine")).toHaveCount(0, {
      timeout: 20_000,
    });

    // Nobody else was on it, so the training is gone, not carried on.
    await expect
      .poll(() => subjectsFor(clubEmail), {
        timeout: 45_000,
        message: "the club was never told its own cancellation went through",
      })
      .toEqual(
        expect.arrayContaining([expect.stringMatching(/^Zrušený tréning/)])
      );

    // And it says which training, the same as the resort's cancellation does.
    const sent = (await inboxMessages()).find(
      (m) =>
        /^Zrušený tréning/.test(m.subject ?? "") &&
        (m.to ?? []).some((t) => t.address === clubEmail)
    );
    const slot = (sent?.subject ?? "").replace(/^Zrušený tréning\s*/, "");
    const [date, startTime] = slot.split(" ");
    const body = (sent?.html ?? sent?.text ?? "").replace(/<[^>]+>/g, " ");
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body).toContain(date);
    expect(body).toContain(startTime);

    // And it says who cancelled. The template was written for the resort
    // calling a training off and said "ZRUŠENÁ strediskom" whoever had done
    // it, so the first club to cancel its own booking was told the resort
    // had taken its training away — and sent to ask the resort why.
    expect(body).toContain("na vašu žiadosť");
    expect(body).not.toContain("strediskom");

    /*
     * And the resort is told as well.
     *
     * It hears about every new booking and heard nothing about a
     * cancellation — it found out by looking at the calendar. The address
     * is the one bookings are announced to (`skola@bachledka.sk` in the
     * seed), so the resort's own notifications switch governs both.
     */
    await expect
      .poll(() => subjectsFor(RESORT_NOTIFY_EMAIL), {
        timeout: 45_000,
        message: "the resort was never told the club had cancelled",
      })
      .toEqual(
        expect.arrayContaining([expect.stringMatching(/^Zrušená rezervácia/)])
      );

    const toResort = (await inboxMessages()).find(
      (m) =>
        /^Zrušená rezervácia/.test(m.subject ?? "") &&
        (m.to ?? []).some((t) => t.address === RESORT_NOTIFY_EMAIL)
    );
    const resortBody = (toResort?.html ?? toResort?.text ?? "").replace(
      /<[^>]+>/g,
      " "
    );
    // Who, when, and that the slot is free again — the club was the only one
    // on it.
    expect(resortBody).toContain("ZRUŠENÁ REZERVÁCIA");
    expect(resortBody).toContain("Termín je opäť voľný");
    expect(resortBody).toContain(date);
    // The slope by its name, not its document id: this template prints the
    // `course` slot, where the club's mail prints `courseName`.
    expect(resortBody).toContain("Krajňáka");
    expect(resortBody).not.toContain("Tr_ningov__centrum");
  } finally {
    await ctx.close();
  }
});
