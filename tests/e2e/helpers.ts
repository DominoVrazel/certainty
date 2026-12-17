import { expect, type Page } from "@playwright/test";

export const MAILDEV_URL = "http://localhost:1080";
export const AUTH_EMULATOR = "http://127.0.0.1:9099";
export const FIRESTORE_EMULATOR = "http://127.0.0.1:8080";
export const PROJECT_ID = "certaintyapp";

/** Password every seeded account gets locally — see scripts/seed-emulator.mjs. */
export const DEV_PASSWORD = "Heslo123";

/**
 * The administrator the suite acts as: Bachledka's own, the account a resort
 * really has. The suite ran as the superadministrator for a while, which has a
 * resort picker and reach over everything, so it could not notice a screen
 * that only worked for somebody with a choice to make.
 */
export const ADMIN_EMAIL = "viliam.juris@bachledka.sk";

/** For what only the superadministrator may do: resorts, and every role. */
export const SUPERADMIN_EMAIL = "dominikvrazel.sk@gmail.com";

/** A fresh address per run, so repeated runs never collide on an account. */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}@e2e.test`;
}

/** Opens the header account menu and signs in. */
export async function login(page: Page, email: string, password: string) {
  await page.goto("/");
  await page
    .getByRole("link", { name: /Bachledka/i })
    .first()
    .click()
    .catch(() => {});

  await openAccountMenu(page);
  await page.getByRole("button", { name: "Prihlásiť" }).first().click();

  await page.getByPlaceholder("Váš email").first().fill(email);
  await page.getByPlaceholder("Vaše heslo").first().fill(password);
  await page
    .getByRole("button", { name: "Prihlásiť", exact: true })
    .last()
    .click();
}

/**
 * The account control is a Bootstrap dropdown toggle rendering only an icon,
 * so it has no accessible name to target — its id is the stable handle.
 */
export async function openAccountMenu(page: Page) {
  await page.locator("#dropdown-basic").click();
}

export async function logout(page: Page) {
  await page.evaluate(() => {
    localStorage.clear();
  });
  await page.reload();
}

/** True once the app has stored a session for this address. */
export async function isLoggedIn(page: Page, email: string) {
  return page.evaluate((e) => localStorage.getItem("userEmail") === e, email);
}

/**
 * Reads the newest message whose subject matches, straight out of the MailDev
 * web UI. MailDev 3 has no documented JSON API, and the UI is a page Playwright
 * can drive like any other — which also proves the inbox a developer actually
 * looks at really received the mail.
 */
export async function latestEmailLink(
  page: Page,
  subject: RegExp,
  linkPattern: RegExp,
  recipient: string,
  /**
   * How long to keep waiting for the message. The default suits a stack that
   * has already sent one mail; the first send after the Functions emulator
   * boots is far slower, so a spec that triggers it needs longer.
   */
  timeoutMs = 45_000,
): Promise<string> {
  await page.goto(MAILDEV_URL);

  // Sending happens in a Cloud Function after the UI has already moved on, so
  // the message lands some time after the action that triggered it. MailDev's
  // list does not live-update reliably, so the wait has to keep reloading —
  // a plain locator timeout would sit on a stale page and never see the mail.
  const rows = page.locator("button", { hasText: subject });
  await expect
    .poll(
      async () => {
        const n = await rows.count();
        if (n === 0) await page.reload();
        return n;
      },
      {
        timeout: timeoutMs,
        message: `no message matching ${subject} arrived in the local inbox`,
      },
    )
    .toBeGreaterThan(0);

  // Match on the recipient, never on list position. Picking "the first row"
  // once verified somebody else's account: MailDev's ordering is not a promise,
  // and a stale message from an earlier run looks identical in the list.
  const count = await rows.count();
  for (let i = 0; i < count; i += 1) {
    await rows.nth(i).click();

    // The detail pane renders "Loading email…" first; reading it too early
    // would look like a message addressed to somebody else.
    await expect(page.locator("iframe").first()).toBeAttached({
      timeout: 15_000,
    });

    let to = "";
    for (let wait = 0; wait < 15; wait += 1) {
      to = await page
        .locator("main")
        .first()
        .innerText()
        .catch(() => "");
      if (to && !/Loading email/i.test(to)) break;
      await page.waitForTimeout(300);
    }
    if (!to.includes(recipient)) continue;

    /*
     * Polled, because the iframe is attached before its document is in it.
     * Read once, an e-mail whose body had not arrived yet looked like an
     * e-mail with no link in it — and this threw instead of waiting, which
     * is what made the verification spec fail about one run in three.
     */
    let href: string | null = null;
    for (let wait = 0; wait < 20 && !href; wait += 1) {
      href = await page
        .locator("iframe")
        .first()
        .evaluate((iframe: HTMLIFrameElement, pattern: string) => {
          const doc = iframe.contentDocument;
          if (!doc) return null;
          const re = new RegExp(pattern);
          const anchors = Array.from(doc.querySelectorAll("a"));
          const match = anchors.find((a) => re.test(a.href));
          return match ? match.href : null;
        }, linkPattern.source)
        .catch(() => null);
      if (!href) await page.waitForTimeout(300);
    }

    if (href) return href;
    throw new Error(
      `E-mail to ${recipient} matching ${subject} has no link matching ${linkPattern}`,
    );
  }

  throw new Error(
    `No e-mail to ${recipient} matching ${subject} among ${count} message(s)`,
  );
}

interface InboxMessage {
  subject: string;
  to: { address: string }[];
  html?: string;
  text?: string;
}

/**
 * Every message in the local inbox, read through MailDev's REST API.
 *
 * Driving the inbox UI works for pulling a link out of a message, but it is
 * the wrong tool for asking who received what: the list does not live-update,
 * and "the first row" is not a promise about ordering. This reads the data.
 */
export async function inboxMessages(): Promise<InboxMessage[]> {
  const res = await fetch(`${MAILDEV_URL}/api/email`);
  if (!res.ok) throw new Error(`local inbox not readable: ${res.status}`);
  const body = await res.json();
  return Array.isArray(body) ? (body as InboxMessage[]) : [];
}

/** The subjects of everything addressed to one recipient. */
export async function subjectsFor(recipient: string): Promise<string[]> {
  const messages = await inboxMessages();
  return messages
    .filter((m) => (m.to ?? []).some((t) => t.address === recipient))
    .map((m) => m.subject);
}

/** Empties the inbox without needing a page open on it. */
export async function emptyInbox(): Promise<void> {
  const res = await fetch(`${MAILDEV_URL}/api/email/all`, { method: "DELETE" });
  if (!res.ok) throw new Error(`could not empty local inbox: ${res.status}`);
}

/** Empties the local inbox so a test only ever sees its own mail. */
export async function clearInbox(page: Page) {
  await page.goto(MAILDEV_URL);
  const deleteAll = page.getByRole("button", { name: /Delete all/i });
  if (await deleteAll.count()) {
    await deleteAll.click();
    // The UI asks for confirmation in some builds.
    const confirm = page.getByRole("button", {
      name: /^(Delete|Confirm|OK)$/i,
    });
    if (await confirm.count()) await confirm.first().click();
  }
}

/** Talks to the Auth emulator's admin API — used to assert, not to act as a user. */
export async function authAccountExists(email: string): Promise<boolean> {
  const res = await fetch(
    `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:query`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer owner",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  const body = (await res.json()) as { userInfo?: { email?: string }[] };
  return (body.userInfo ?? []).some((u) => u.email === email);
}

/**
 * Creates a throwaway, already-verified account directly in the emulators.
 *
 * Tests that change a password must not touch a shared fixture account: if such
 * a test fails before restoring it, every later sign-in fails too and the real
 * failure is buried under a cascade of unrelated ones.
 */
export async function createVerifiedAccount(email: string, password: string) {
  const signUp = await fetch(
    `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (!signUp.ok) {
    throw new Error(`Could not create ${email}: ${await signUp.text()}`);
  }
  const { localId } = (await signUp.json()) as { localId: string };

  const profile = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${localId}`,
    {
      method: "PATCH",
      headers: {
        Authorization: "Bearer owner",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          email: { stringValue: email },
          firstName: { stringValue: "E2E" },
          secondName: { stringValue: "Fixture" },
          sportClub: { stringValue: "E2E Fixture Club" },
          tel_number: { stringValue: "+421900000001" },
          isAdmin: { booleanValue: false },
          isVerified: { booleanValue: true },
        },
      }),
    },
  );
  if (!profile.ok) {
    throw new Error(
      `Could not write profile for ${email}: ${await profile.text()}`,
    );
  }

  return localId;
}

/** Signs in through the Auth emulator REST API to verify a password works. */
export async function canSignIn(
  email: string,
  password: string,
): Promise<boolean> {
  const res = await fetch(
    `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  return res.ok;
}

/**
 * Reads straight from the Firestore emulator as an administrator.
 *
 * The REST API enforces security rules, and the tightened rules deny anonymous
 * reads of `users` — which is the point. The emulator accepts
 * `Authorization: Bearer owner` to bypass them, so assertions can inspect data
 * the application itself is not allowed to see.
 */
const ADMIN_HEADERS = {
  Authorization: "Bearer owner",
  "Content-Type": "application/json",
};

export async function readUserDoc(uid: string) {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}`,
    { headers: ADMIN_HEADERS },
  );
  if (!res.ok) return null;
  return (await res.json()) as { fields?: Record<string, any> };
}

export async function findUserByEmail(email: string) {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "users" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "email" },
              op: "EQUAL",
              value: { stringValue: email },
            },
          },
          limit: 1,
        },
      }),
    },
  );
  const body = await res.json();
  if (!Array.isArray(body)) {
    throw new Error(
      `runQuery on users failed: ${JSON.stringify(body).slice(0, 200)}`,
    );
  }
  const hit = (body as { document?: { name: string; fields: any } }[]).find(
    (r) => r.document,
  );
  return hit?.document ?? null;
}

/** Removes a season document, so a test that creates one leaves nothing behind. */
export async function deleteSeason(
  resortId: string,
  courseId: string,
  seasonId: string
): Promise<void> {
  await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents` +
      `/resorts/${resortId}/courses/${courseId}/seasons/${seasonId}`,
    { method: "DELETE", headers: ADMIN_HEADERS }
  );
}

/** The ids of every season on a slope. */
export async function seasonIds(
  resortId: string,
  courseId: string
): Promise<string[]> {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents` +
      `/resorts/${resortId}/courses/${courseId}/seasons`,
    { headers: ADMIN_HEADERS }
  );
  if (!res.ok) throw new Error(`seasons not readable: ${res.status}`);
  const body = (await res.json()) as { documents?: { name: string }[] };
  return (body.documents ?? []).map((d) => d.name.split("/").pop() as string);
}

/**
 * Switches a resort's automatic confirmation on or off.
 *
 * Written straight through the REST API rather than by driving the admin
 * screen, so a test about booking does not depend on the admin UI as well. The
 * admin UI has its own test.
 *
 * Retried on 409, which the emulator returns as "Transaction lock timeout".
 * Booking is a transaction that reads this very document — that is how the
 * setting is applied atomically — and a page closed in the middle of one
 * leaves the emulator holding the lock until it expires. The next test then
 * cannot write the setting it depends on, through no fault of its own. Waiting
 * is the whole fix: the lock is released by time.
 */
export async function setResortAutoConfirm(
  resortId: string,
  enabled: boolean,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const refusal = await patchAutoConfirm(resortId, enabled);
    if (!refusal) return;
    if (attempt === 8 || !refusal.includes("lock timeout")) {
      throw new Error(
        `could not set autoConfirmReservations on ${resortId}: ${refusal}`,
      );
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
}

/** The write itself. Returns null on success, or the refusal to report. */
async function patchAutoConfirm(
  resortId: string,
  enabled: boolean,
): Promise<string | null> {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/resorts/${resortId}` +
      `?updateMask.fieldPaths=autoConfirmReservations`,
    {
      method: "PATCH",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({
        fields: { autoConfirmReservations: { booleanValue: enabled } },
      }),
    },
  );
  return res.ok ? null : `${res.status} ${await res.text()}`;
}

export async function getResortAutoConfirm(resortId: string): Promise<boolean> {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/resorts/${resortId}`,
    { headers: ADMIN_HEADERS },
  );
  if (!res.ok)
    throw new Error(`resort ${resortId} not readable: ${res.status}`);
  const body = (await res.json()) as {
    fields?: { autoConfirmReservations?: { booleanValue?: boolean } };
  };
  // Absent counts as on, the same default the app applies.
  return body.fields?.autoConfirmReservations?.booleanValue !== false;
}

/** The slope the e2e calendar opens on, and the blocks it offers. */
export const E2E_COURSE_ID = "Tr_ningov__centrum_O_a_V_Kraj_aka";
export const E2E_COURSE_NAME = "Tréningové cetrum O a V Krajňáka - Jezersko";

/** Today in Bratislava, the same way the calendar works it out. */
export function todayIsoLocal(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Bratislava",
  }).format(new Date());
}

/**
 * Puts a training on today's calendar, already finished.
 *
 * It cannot be booked through the UI — today is closed to booking — and that
 * is exactly the state worth testing: the resort is standing there in the
 * evening looking at a training that did not happen.
 *
 * The id is arbitrary on purpose. The calendar keys cells by date, session and
 * line, never by document id, so a test that hand-built the real slot id would
 * be re-implementing production logic in order to check it.
 */
export async function seedFinishedTrainingToday(
  ownerUid: string,
  sportClub: string
): Promise<{ id: string; date: string; startTime: string; endTime: string }> {
  const date = todayIsoLocal();
  const startTime = "09:00";
  const endTime = "11:00";
  const id = `e2e-today-${Date.now()}`;

  // Local wall-clock times; the emulator and this process share a time zone.
  const startAt = new Date(`${date}T${startTime}:00`);
  const endAt = new Date(`${date}T${endTime}:00`);

  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/trainings/${id}`,
    {
      method: "PATCH",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({
        fields: {
          resortId: { stringValue: "Bachledka" },
          courseId: { stringValue: E2E_COURSE_ID },
          courseName: { stringValue: E2E_COURSE_NAME },
          date: { stringValue: date },
          session: {
            mapValue: {
              fields: {
                startTime: { stringValue: startTime },
                endTime: { stringValue: endTime },
              },
            },
          },
          lineNumber: { integerValue: "1" },
          startAt: { timestampValue: startAt.toISOString() },
          endAt: { timestampValue: endAt.toISOString() },
          discipline: { stringValue: "Slalom" },
          category: { stringValue: "Žiaci" },
          status: { stringValue: "created" },
          note: { stringValue: "" },
          participants: {
            mapValue: {
              fields: {
                [ownerUid]: {
                  mapValue: {
                    fields: {
                      sportClub: { stringValue: sportClub },
                      firstName: { stringValue: "E2E" },
                      secondName: { stringValue: "Fixture" },
                      email: { stringValue: `${ownerUid}@e2e.test` },
                      tel_number: { stringValue: "+421900000001" },
                      racers: { integerValue: "5" },
                      coaches: { integerValue: "0" },
                      tickets: { integerValue: "0" },
                      role: { stringValue: "owner" },
                      confirmedAt: { nullValue: null },
                    },
                  },
                },
              },
            },
          },
          participantUids: {
            arrayValue: { values: [{ stringValue: ownerUid }] },
          },
          clubs: { arrayValue: { values: [{ stringValue: sportClub }] } },
          racersTotal: { integerValue: "5" },
          coachesTotal: { integerValue: "0" },
          participantCount: { integerValue: "1" },
          confirmedCount: { integerValue: "0" },
          createdBy: { stringValue: ownerUid },
        },
      }),
    }
  );
  if (!res.ok) {
    throw new Error(
      `could not seed today's training: ${res.status} ${await res.text()}`
    );
  }
  return { id, date, startTime, endTime };
}

/** Whether a training document is still there. */
export async function trainingExists(id: string): Promise<boolean> {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/trainings/${id}`,
    { headers: ADMIN_HEADERS }
  );
  return res.ok;
}

/**
 * Stamps a training with the id its booking had before the migration.
 *
 * Mails sent before the move link to that old id, so the detail page has to
 * find the training by it. The migration sets the field; a booking made by a
 * test does not, hence this.
 */
export async function setTrainingLegacyId(
  trainingId: string,
  legacyId: string
): Promise<void> {
  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/trainings/${trainingId}` +
      `?updateMask.fieldPaths=legacyId`,
    {
      method: "PATCH",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ fields: { legacyId: { stringValue: legacyId } } }),
    }
  );
  if (!res.ok) {
    throw new Error(
      `could not set legacyId on ${trainingId}: ${res.status} ${await res.text()}`
    );
  }
}

/**
 * Removes trainings dated from today onwards.
 *
 * Only tests create future trainings — everything migrated from production is
 * in the past — so this clears test leftovers without touching the seeded data.
 * Without it a failed run leaves a booking behind and the next run joins that
 * one instead of its own.
 */
export async function clearFutureTrainings(): Promise<number> {
  // The load-test calendar lives in the same emulator, and it is dated from
  // today onwards, so this would quietly delete most of it. Deleting hours of
  // seeded data because somebody ran the tests is not a trade worth making
  // silently — refuse, and say how to put it aside.
  const seeded = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "trainings" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "loadTest" },
              op: "EQUAL",
              value: { booleanValue: true },
            },
          },
          limit: 1,
        },
      }),
    }
  );
  const seededRows = seeded.ok ? await seeded.json() : [];
  if (Array.isArray(seededRows) && seededRows.some((r) => r.document)) {
    throw new Error(
      [
        "The emulator holds load-test data, which these tests would delete.",
        "  Put it aside first:  npm run db:load:clear",
        "  Then bring it back:  npm run db:load",
      ].join("\n")
    );
  }

  // Closures are test leftovers too: a failed run leaves a blocked time block
  // behind, and the next run then counts one fewer bookable slot than it
  // expects — a failure that looks like a product bug.
  const trainings = await clearFutureIn("trainings");
  const closures = await clearFutureIn("closures");
  return trainings + closures;
}

async function clearFutureIn(collectionId: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);

  const res = await fetch(
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer owner",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: "date" },
              op: "GREATER_THAN_OR_EQUAL",
              value: { stringValue: today },
            },
          },
        },
      }),
    },
  );

  const rows = (await res.json()) as { document?: { name: string } }[];
  const names = Array.isArray(rows)
    ? rows.filter((r) => r.document).map((r) => r.document!.name)
    : [];

  await Promise.all(
    names.map((name) =>
      fetch(`${FIRESTORE_EMULATOR}/v1/${name}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer owner" },
      }),
    ),
  );
  return names.length;
}

/*
 * The resort calendar (redesign): a strip of day tabs, one day's grid of
 * cards, and the selected card's details in a panel beside it. Actions other
 * than booking a free block live in that panel, so a test selects a card
 * first and then clicks inside `.rc-side`.
 */

/** The day tabs of the visible week. */
export function dayTabs(page: Page) {
  return page.getByRole("tablist", { name: "Dni týždňa" }).getByRole("tab");
}

/** The panel showing the selected block. */
export function slotDetail(page: Page) {
  return page.getByTestId("slot-detail");
}

/** Selects a card: the first booked card of the signed-in club, by default. */
export async function selectMyCard(page: Page) {
  const mine = page.locator(".rc-cell.mine").first();
  await expect(mine).toBeVisible({ timeout: 20_000 });
  await mine.click();
  return mine;
}

/**
 * Cancels or leaves every training of the signed-in club in the visible week,
 * day by day, through the detail panel. Stops at a card it cannot remove
 * (confirmed by the resort, past the deadline) rather than looping on it.
 */
export async function deleteMyTrainings(page: Page) {
  const tabs = dayTabs(page);
  const days = await tabs.count();
  for (let d = 0; d < days; d += 1) {
    await tabs.nth(d).click();
    for (let i = 0; i < 6; i += 1) {
      const mine = page.locator(".rc-cell.mine");
      const before = await mine.count();
      if (!before) break;
      await mine.first().click();
      const del = slotDetail(page).locator(".handler-delete");
      if (!(await del.count())) break;
      page.once("dialog", (dlg) => dlg.accept());
      await del.click();
      await expect
        .poll(() => mine.count(), { timeout: 15_000 })
        .toBeLessThan(before);
    }
  }
}

/** Selects the first booked card that still has room (any club's). */
export async function selectBookedCard(page: Page) {
  const card = page.locator(".rc-cell", { hasText: "VOĽNÝCH" }).first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  return card;
}

/** Opens a section of the admin screen's sidebar (redesign). */
/**
 * Settles the admin screen on a resort. The superadministrator picks it in
 * the top bar; a resort administrator has no picker, only their resort's name
 * (`settings-resort-fixed`), so there is nothing to choose — just check it.
 */
export async function chooseResort(page: Page, resort = "Bachledka") {
  const picker = page.locator("#settings-resort");
  const fixed = page.getByTestId("settings-resort-fixed");
  await expect(picker.or(fixed)).toBeVisible({ timeout: 30_000 });
  if (await picker.count()) await picker.selectOption(resort);
  else await expect(fixed).toContainText(resort);
}

export async function openAdminSection(page: Page, label: string) {
  const item = page.locator(".ad-nav-item", { hasText: label });
  await expect(item).toBeVisible({ timeout: 30_000 });
  await item.click();
}

/**
 * Makes sure the slope the calendar opens on covers today.
 *
 * Needed by anything that acts on *today's* training. The resort page shows
 * the season running today, or the soonest one if none is, and a season now
 * carries exactly the days inside its own range — so a dev database whose
 * season starts tomorrow has no "dnes" tab at all, and a spec that wants one
 * fails for a reason that has nothing to do with what it tests.
 *
 * It moves the nearest season's start back to today and puts the range back
 * afterwards. Extending rather than adding, because two seasons covering one
 * day both render, one under the other.
 */
export async function ensureSeasonCoversToday(
  resortId: string,
  courseId: string
): Promise<() => Promise<void>> {
  const base =
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents` +
    `/resorts/${resortId}/courses/${courseId}/seasons`;
  const today = new Date().toLocaleDateString("sv-SE");

  const listed = await (await fetch(base, { headers: ADMIN_HEADERS })).json();
  const seasons = (listed.documents ?? []).map((d: any) => ({
    name: d.name as string,
    startDate: d.fields?.startDate?.stringValue ?? "",
    endDate: d.fields?.endDate?.stringValue ?? "",
  }));

  const covering = seasons.find(
    (s: any) => s.startDate && s.startDate <= today && today <= s.endDate
  );
  if (covering) return async () => {};

  // The one that ends furthest in the future, so pulling its start back to
  // today cannot put the start after the end.
  const target = seasons
    .filter((s: any) => s.endDate >= today)
    .sort((a: any, b: any) => (a.endDate < b.endDate ? 1 : -1))[0];
  if (!target) {
    throw new Error(
      `${resortId}/${courseId} has no season reaching today — seed the database`
    );
  }

  const write = async (startDate: string) => {
    await fetch(
      `${FIRESTORE_EMULATOR}/v1/${target.name}` +
        "?updateMask.fieldPaths=startDate&updateMask.fieldPaths=weeks",
      {
        method: "PATCH",
        headers: { ...ADMIN_HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: {
            startDate: { stringValue: startDate },
            weeks: weeksValue(startDate, target.endDate),
          },
        }),
      }
    );
  };

  await write(today);
  return () => write(target.startDate);
}

/**
 * A season's `weeks`, in the REST API's own shape.
 *
 * The same days `seasonWeeks` would write — Monday to Sunday, clipped to the
 * range at both ends — because the calendar renders exactly what is stored.
 */
function weeksValue(startDate: string, endDate: string) {
  const day = 86_400_000;
  const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const names = {
    en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    sk: ["Nedeľa", "Pondelok", "Utorok", "Streda", "Štvrtok", "Piatok", "Sobota"],
  };

  const start = at(startDate);
  const end = at(endDate);
  const monday = new Date(start.getTime() - ((start.getUTCDay() + 6) % 7) * day);
  const weeks: unknown[] = [];

  for (let w = monday; w <= end; w = new Date(w.getTime() + 7 * day)) {
    const from = w < start ? start : w;
    const weekEnd = new Date(w.getTime() + 6 * day);
    const to = weekEnd > end ? end : weekEnd;
    const days: unknown[] = [];
    for (let d = from; d <= to; d = new Date(d.getTime() + day)) {
      days.push({
        mapValue: {
          fields: {
            date: { stringValue: iso(d) },
            dayOfWeek: {
              mapValue: {
                fields: {
                  en: { stringValue: names.en[d.getUTCDay()] },
                  sk: { stringValue: names.sk[d.getUTCDay()] },
                },
              },
            },
          },
        },
      });
    }
    weeks.push({
      mapValue: {
        fields: {
          startOfWeek: { stringValue: iso(w) },
          endOfWeek: { stringValue: iso(to) },
          days: { arrayValue: { values: days } },
        },
      },
    });
  }
  return { arrayValue: { values: weeks } };
}
