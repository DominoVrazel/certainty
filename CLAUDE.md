# certainty

Ski training reservation app (bachelor's thesis). React + Vite frontend, Firebase
backend (Firestore, Auth, Cloud Functions, Storage), project id `certaintyapp`.

## Local development

Everything runs against the Firebase Emulator Suite — see [README-LOCAL.md](README-LOCAL.md).
For shipping, see [DEPLOY.md](DEPLOY.md); nothing needs switching back before a deploy.

```bash
npm run dev
```

Key points:
- `src/services/FirebaseService.ts` is the **only** place that connects to Firebase.
  Import `db`, `auth`, `storage`, `functions` from it. Never call `getFirestore()`,
  `getAuth()` or `getFunctions()` directly in a component — that bypasses the
  emulator and silently hits production.
- Under the emulator `db` is built with `experimentalForceLongPolling`. Firestore's
  transport auto-detection fails in headless Chromium often enough that the admin
  E2E spec failed five or six times in ten; pinned, it passed thirty times running.
- `npm run dev:cloud` runs against production. Use deliberately, not by habit.
- `scripts/with-jdk.mjs` hands the emulators `JAVA_TOOL_OPTIONS=-Xmx4096m`. With
  the load-test calendar in it the Firestore emulator ran out of heap after a
  long session, and from then on every write came back `500 UNKNOWN` — which
  reads like a broken rule, not a dead emulator. If writes start failing that
  way, `firestore-debug.log` says `OutOfMemoryError`; restart the stack.
- `.firebase-seed/` holds a snapshot of real production user data. Gitignored, and
  must stay that way.

### Tests

```bash
npm run test:unit     # 208 — pure logic, no Firebase (Node strip-types)
npm run test:rules    # 151 — firestore.rules against the emulator
npm run test:e2e      # 73 — Playwright, drives the real UI
npm run test:storage  # 7 — storage.rules, against the running dev stack
```

The suite acts as **Bachledka's own administrator** (`ADMIN_EMAIL`,
viliam.juris@bachledka.sk) — the account a resort really has.
`SUPERADMIN_EMAIL` is for what only the superadministrator may do (creating
and deleting resorts, every role), and `chooseResort(page)` settles the admin
screen on a resort for either: the superadministrator picks it, a resort
administrator has no picker and only has it checked. From 2026-11-05 to
2026-12-17 the whole suite ran as the superadministrator, and switched back,
twelve tests failed — every one waiting for a picker that a resort's own
administrator is rightly never shown.

The E2E suite refuses to run while the load-test data is in the emulator, because
it clears future trainings to get a clean calendar. Take it out and put it back:

```bash
npm run db:load:clear && npm run test:e2e && npm run db:load
```

`npm run db:load` fills the calendar for load testing (`--days=`, `--per-day=`).
Everything it writes carries `loadTest: true`, which is how `--clear` finds it
again. Both work with the stack running: the export falls back to the emulator
hub, so saving state no longer means taking the dev server down.

`npm run db:save` writes the running emulator's state into `.emulator-data`, and
is worth doing before killing the stack: the emulator keeps everything in
memory, so a restart shows whatever was last exported. Nothing is deleted until
the new export is in place — `finalize-export.mjs` moves the old snapshot to
`.emulator-data.previous` and puts it back if the copy fails. It used to `rm`
the snapshot first, and a copy that failed half way left no `.emulator-data` at
all; the next restart came up empty and the only way back was `npm run db:seed
&& npm run db:migrate:persist` from `.firebase-seed`.

### Where the logic lives

The screens are large and old; the decisions were pulled out of them so they can
be read and tested on their own. All four are free of any Firebase import:

- `src/services/policy.ts` — booking and change deadlines, what a club may still
  do, and what a change to a slope would hide.
- `src/services/roles.ts` — who may administer what (see below).
- `src/services/seasons.ts` — which season calendar a slope shows, and overlap.
- `src/services/resilience.ts` — read deadlines and retries, and turning a
  Firebase error into something a user can act on.

`firestore.rules` mirrors `policy.ts` and `roles.ts`. The pairs must change
together: the screen and the database disagreeing about what is allowed is the
failure mode that keeps coming back, so each pure module has a unit test and a
rules test that assert the same thing.

### The resort page (redesign, branch `dizajn`)

Built from the design artifact's "ZSL Stredisko nahlad" (its `code/SCREENS.md`
row says what each part is for). A banner with the resort's name, the slopes as
a row of buttons, a strip of the week's days, one day as a grid of time ×
track, and the selected block in a panel beside it — a sheet from the bottom on
a phone. The header carries the account menu, with Administrácia in it.

- `src/components/calendar/slotState.ts` — what one block is and what the
  viewer may do with it. The old `SessionCell` worked this out inline; now the
  card (`SlotCard`) and the panel (`SlotDetail`) both read it, so they cannot
  disagree about which buttons exist. Pure, but it imports `READ_ONLY`, which
  reads `import.meta.env` — that is why it has no Node unit test yet.
- The picked day and block live in `ResortPage`, not in `CalendarWeek`: the
  page swaps the calendar for a loader during every write, and state kept
  inside was lost with it — confirming a booking threw the panel back to a
  free block.
- The calendar opens on today if anything can be booked on it, otherwise on the
  first day that can. That is also what keeps the E2E suite's "first
  Rezervovať" meaning a bookable block.
- The day strip shows **seven days from `calendarAnchor`**, and pages seven
  at a time (`dayWindowStart` and `dayWindow` in `seasons.ts`). The page
  number is the only state; the window is derived from it. It was
  Monday-aligned for a week, so that a season's first week could not arrive
  split across two pages — the cure was worse, because the page a club opened
  on reached back to days already gone and the boundaries fell on weekdays
  rather than on the day it was looking.
- **The anchor is today, or the season's first day when it has not opened
  yet** (`calendarAnchor`, over `firstCalendarDay`). Anchored on today flat,
  a season opening part-way through a page left a club a part-empty first
  screen with the rest of that season's opening week behind the arrow: on
  8. 12. 2026, with Malá Franková opening on the 12th, page one was
  8.–14. 12. and three of those days existed. Only the *start* moves, and
  only forwards — how far ahead a club may look is still measured from today,
  the strip's days are still filtered against `forwardLimit`, and a season
  past the horizon still shows an empty strip. That is what makes this not
  the Monday alignment over again. The page the strip opens on is per slope,
  because each has its own calendar.
- The back arrow compares against the **anchor**, not today
  (`CalendarWeek`'s `anchor` prop). Against today it would be lit on page one
  of a season still to open while `handlePreviousWeek` refuses the click —
  a button that lies.
- **How far ahead a club may look and book is the resort's setting**
  (`bookingHorizonDays`, a fortnight until it says otherwise, beside the
  deadlines in Nastavenia strediska); an administrator gets a year.
  `forwardLimit` applies it and clips both to the last day of the slope's
  season calendar. It trims the days on the strip as well as gating the
  arrow: the arrow compares the *first* day of the next page, so a club
  whose limit fell on 22. 12. could step onto the page starting that day and
  read the whole week to the 28th, with a Rezervovať button on every one of
  them. `mayBook` takes the limit as a date and `firestore.rules` reads the
  same field, so the three agree — the number lives in one place, and the
  rule's `withinHorizon` compares against the midnight *after* the last day,
  because the whole of that day counts. Consequence, decided and kept: a
  club cannot reach a season that starts past its horizon, so it sees an
  empty strip where the resort sees the whole calendar.
- A day card is a seventh of the strip and no wider (`flex: 0 1 calc((100% -
  36px) / 7)`). It grew into whatever room was left, so the last page of a
  season showed its one day stretched across the row.
- On a phone the strip scrolls under the finger: `.rc-day` is a fixed width
  there instead of `flex: 1 0 96px`, which squeezed seven days into the
  width so the strip never moved. The arrows stay — scrolling reaches the
  seven days loaded, the arrows load the next seven.
- The banner photo is one bundled picture (`src/assets/images/resort-hero.jpg`)
  for every resort. A resort has a logo in Storage but no photo; its own photo
  needs an upload in the admin screen and a `storage.rules` entry beside the
  logo's.
- E2E: actions other than booking a free block are in the panel, so a spec
  selects a card first. `tests/e2e/helpers.ts` has `dayTabs`, `slotDetail`,
  `selectMyCard`, `selectBookedCard` and `deleteMyTrainings`.
  `E2E_BASE_URL=http://localhost:5173` runs the suite against a second Vite
  (a worktree); spec 12 then fails by design, because the mailed link points
  at 5174.
- The shared `Modal` (login, registration, joining a training, the admin's
  edit windows) is restyled in `src/components/AppModal.css`, scoped to
  `.app-modal` with `!important` where `Modal.css`'s vw rules would otherwise
  win. Password reset is its own window inside `LoginModal` (the login form is
  swapped out, not extended). `GDPRPage.css` and `ForgottenPass.css` were
  rewritten; the latter used to style bare `h2` and `form` for the whole app.
- On phones the slopes are a native `<select>` (`.rc-seg-select`); the button
  row is for wider screens. Both stay in the DOM, CSS picks one.

### The admin screen (redesign, branch `dizajn`)

Built from the design artifact's "ZSL Admin nahlad". Its own sidebar instead
of the site header (`AdminAwareHeader` in `App.tsx` hides the header on
`/adminpage` for an administrator): Prehľad, Zjazdovky, Sezóny, Nastavenia
strediska, Strediská (superadministrator only) and Používatelia, with the
account and Odhlásiť at its foot. A resort picker sits in the top bar only for
someone who has a choice to make.

- `src/components/admin/AdminDesign.css` — the `ad-` design system (panels,
  buttons, fields, switch, segmented control, tables, inline confirms). Every
  class is prefixed because `AdminPage.css` still styles `.block`,
  `.btn-primary`, `.form-group` and more for the whole app, and `App.css`
  makes every button hover transparent — hovers carry `!important`.
- One field style for every input, select, date and time in the admin, in a
  panel or a window: `.ad-input`/`.ad-select`, 40 px and 16 px text like the
  user view's windows. Pickers in the top bar and panel heads are the same
  field at 36 px, to sit with the buttons. No steppers: numbers are plain
  fields, as they are in the edit windows.
- The monthly report's club list is a fixed height — six clubs, the rest
  scroll under a sticky day axis — and an empty month keeps that height, so
  the overview does not jump between months. Rows are fixed at 22 px for the
  sum to hold; a long club name is cut with an ellipsis.
- The sidebar is sticky at screen height, so its foot (name and role, then
  Zobraziť kalendár, Nastavenia účtu, a red Odhlásiť) is always in view; on a phone the same
  links are in a "Môj účet" menu like the user view's. Sticky only works
  because `html, body` in `AdminPage.css` are `overflow-x: clip` — `hidden`
  made the body a scroll container and nothing inside could stick.
- Používatelia is `admin/UserList.tsx`: twenty to a page, with a search over
  name, e-mail, club, phone and ZSL number that ignores case and diacritics.
  A spec that needs one account searches for it — it may not be on page one.
- `admin/SeasonWeek.tsx` — "Rezervácie v sezóne" on Prehľad: a week of the
  chosen slope and season, live, with cancel (inline confirm), edit, and a
  "⋯" menu for confirm, un-confirm, detail and move. It opens on the season
  running today, else the latest.
- `src/services/bookingActions.ts` — `sendEmail`, `cancelForEveryone` and
  `confirmAndNotify`, shared by the resort calendar and the season week, so an
  admin acting from either sends the same mails.
- Deleting a slope or a resort asks on the row (`.ad-confirm`), and a refusal
  says why on the row too — no `window.confirm`/`alert` left in these lists,
  so E2E clicks the row's button rather than accepting a dialog.
- `ReservationDetailsModal` has a `full` variant for the season week, which has
  no panel beside it: every fact including the note and the clubs.
- The season week opens on the same slope as the resort calendar:
  `calendarCourseOrder` in `seasons.ts` is the one place that puts the second
  slope first (an old rule of the calendar's), and both read it.
- "Kontakt strediska" (`admin/ResortContactPanel.tsx`) sets `contact: {email,
  phone}` on the resort document; the banner and the Návod window read it
  through `contactFrom` in `policy.ts`. A resort that never set one falls back
  to its `email` (where booking mail goes). Whoever administers the resort may
  write it — the existing resort update rule.
- Nastavenia účtu (`AccountSettings.tsx`, `src/AccountSettings.css`) is the
  GDPR page's card with the windows' fields, all under `.acc-`. The ZSL number
  is really optional now; it used to be refused when empty.

### Promo codes

A club is mailed **one code per training ticket it orders**, when booking a
free block and when joining somebody else's training — both forms ask for
tickets. Which kind depends on the club: `trening_ZSL` for an account with a
ZSL number, `trening_WW` for one without. Nothing downstream notices a
mismatch, so both directions have an E2E in `21-promo-code-sent.spec.ts`.

**The pile is read and written in a Cloud Function** (`claimPromoCodes`),
under one transaction, and the kind comes from the caller's own user
document. The page used to do all of it: pick codes out of the resort
document and write the remainder back. Writing that document is the resort
administrator's, so a club got PERMISSION_DENIED, which the page logged and
swallowed — the codes went out by mail and stayed in the pile for the next
club. It worked until the least-privilege rules shipped (2026-11-28) and was
invisible to anybody testing from an admin account, which is every test
here but the one that joins as a club. The kind coming from the client was
the other half: `localStorage` could be edited.

- `src/services/promoCodes.ts` — the switch (`promoSendingOn`, a missing
  field means on), what is left (`promoStock`), the warnings, the redeem
  address, **and reading codes out of a file**.
- The file is the ticketing system's export, `.xlsx` or `.csv`. It has
  fifteen columns and exactly one is kept: `Code`. The code is stored whole,
  `ZSL_trening_HHZG6D`, because that is the string the club types into the
  shop. The kind is read off the **front** of the code, never from anywhere
  in it — the tail is six random characters, and across a thousand codes one
  spelling "ZSL" or "WW" by chance is expected rather than unlikely.
  Headers are matched on letters and digits alone, so the CSV's
  `Promo_name` and the workbook's `Promo name` are one column. An `.xlsx` is
  a zip: `fflate` unpacks it and `sheetRows` reads the sheet, by each cell's
  own column letter rather than by counting, since the export leaves empty
  cells out entirely.
- The mails list the codes one per line, with "Promo kód"/"Promo kódy" by
  the count (`UserEmailRES`, `EmailAddedToTraining`). The joining mail also
  names every club already on the training — it said "Pridali ste sa ku v
  deň …" with the club missing, then named only the owner.
- **With sending off, neither form asks for tickets.** The number only
  ever decided how many codes to mail, so a resort that hands out none was
  asking a question and then ignoring the answer. `promoSendingOn` is read
  with the rest of the resort document in `ResortPage` and passed to both
  forms as `askTickets`; it defaults to asking, so an unread resort does not
  hide a field that belongs there. The booking window and the joining window
  are separate components with their own copy of the field, so each has its
  own E2E — only the booking one did, and the other was never checked.
- The mails carry the logo once, at the foot. Every club-facing template had
  it twice, top and bottom.
- `admin/PromoCodeStock.tsx` — the panel. With the pile empty the detail
  stays open, because the uploader lives in it and "Zmazať všetky" used to
  take the only way back off the screen. Only once the document has loaded:
  an unread resort also counts as empty, and the panel opened every time.

### Notices, and what an action no longer waits for

Every action used to report itself with `window.alert()` and wait for its
mails before saying anything. Both are gone.

- `src/services/toast.ts` — a notice bus (`notify`, `notifyWarn`,
  `notifyError`), and `withToast`, which decides what stands on the screen:
  at most three, never the same text twice. Pure, a leaf, unit-tested
  (`tests/toast.test.mjs`). `ToastHost` in `src/components/Toast.tsx` is the
  only subscriber, mounted once in `App.tsx` — outside every screen, because
  a booking's notice has to outlive the form that made it and the loader
  that replaces the calendar while it is written.
- **A notice takes no clicks** (`pointer-events: none`, no close button, it
  goes by itself after 6 s, 8 for a warning or a refusal), and it sits at the
  top centre. Not the usual bottom right: that is the detail panel, with every
  action for the selected block in it. One that could be clicked would be one
  that can cover the button somebody is reaching for — and that is a
  Playwright "element intercepts pointer events" away from a flaky suite.
- Top centre is also where the account menu opens, so that menu is
  `z-index: 1300` and the notices 1200. Taking no clicks was not enough: a
  refusal saying "sign in first" stood over Prihlásiť, which could be clicked
  but not read. A refusal stayed twelve seconds, which is how long that
  lasted; it is eight now.
- **The write is awaited, the telling is not.** Click to confirmation was
  2 389 ms over 24 requests (measured with `PERF=1`, `zz-perf-action.spec.ts`):
  the codes out of the pile, the resort's settings, then two mails one after
  another, and only then the alert. None of it decides whether the booking
  happened — `createTraining` does, in one transaction. So the codes and the
  mails now follow the notice, in `bookingActions.ts` (`cancelForEveryone`,
  `leaveAndNotify`, `confirmAndNotify` hand their mails off) and in
  `ResortPage`'s two `announce()` chains.
- This is only safe *because* the alert is gone: a modal alert blocks the
  page's thread, so the leftover work could not run until somebody pressed
  OK. That was the production report ("the mail arrives only when I dismiss
  the alert"), and the first cure — awaiting both sends before the alert —
  is what made the club wait through them.
- `sendEmail` answers `true`/`false` instead of only logging. Nothing waits
  for the mail any more, so a failure that used to be a line in the console
  is said out loud: "Rezervácia je uložená, ale potvrdzovací e-mail sa
  nepodarilo odoslať."
- **The codes are claimed after the booking, never before.** Claimed first,
  a slot somebody else had taken a moment earlier left the codes gone from
  the pile with nobody holding them.
- **A failed claim must not take the mails with it** (`claimCodesOrNone` in
  `ResortPage`). The claim is the first step of the chain and was awaited
  bare, so anything it threw — a transaction losing to a contending write,
  the callable unreachable — skipped both sends: the booking was in the
  database and nobody was told. It now answers with no codes and says so in
  a warning; the booking is already made by then, and a confirmation
  without codes beats no confirmation. `resortMailSettings` has had the
  same guard from the start.
- `resortMailSettings` in `services/resorts.ts` reads the resort document
  **once** for both the booking address and the redeem link;
  `currentBookingEmail` is now a thin wrapper over it. A booking used to
  fetch the same document twice.
- Because the page no longer waits, a test can finish while the booking's
  own work is still settling. Spec 21's fixture rewrites the resort document
  between tests and the emulator answered **409** against `claimPromoCodes`'s
  transaction; `writeFields` retries that now. Anything else that rewrites a
  document the app has just acted on wants the same.
- E2E: a success is `.app-toast--ok`, a refusal `.app-toast--error`. A `page.on("dialog", …)`
  is still needed for `window.confirm` (cancelling, confirming), but a
  `page.once(…)` left for a *booking* now stays pending and collides with
  the next real confirm — "Cannot accept dialog which is already handled" is
  what that looks like, and it is why four of spec 03's tests failed first
  time round.

### The phone's safe area, and `vh`

Reported from a phone: Prihlásiť, Rezervovať and Zrušiť sat under Android's
navigation bar. Two causes, fixed together because fixing one alone makes the
other worse.

- `index.html` now asks for `viewport-fit=cover`, so the page may use the
  whole screen — and in exchange the browser stops holding the system's
  furniture out of it. Android's navigation bar (buttons or the gesture pill)
  and iOS's home indicator then sit **over** the foot of the page, so
  `viewport-fit=cover` on its own would have made the overlap worse.
- The paddings are the other half. `--safe-top`, `--safe-bottom`,
  `--safe-left` and `--safe-right` are declared in `App.css` as `0px` and then
  overwritten inside `@supports (padding: env(safe-area-inset-bottom))` —
  `env(…, 0px)` would not do, because a browser that does not know `env()`
  drops the whole declaration and leaves every `calc()` reading the variable
  invalid.
- Everything anchored to the bottom pads by `--safe-bottom`: the phone's
  detail sheet (`.rc-side`), the window that comes up from the bottom
  (`.app-modal .modal-container` at ≤ 640 px — `padding: 0 !important` there,
  so the inset has to shout too), the admin's sticky sidebar (the red Odhlásiť
  is its last item) and the foot of each scrolling page (`.rc`,
  `.ad-content`). The notices pad by `--safe-top`.
- **The insets were not the whole story.** Reported again from a phone with
  the fix live: the booking window's green button was cut off by the bottom
  of the screen and *scrolling down did not reach it*. `position: fixed`
  resolves against the layout viewport, and on Android Chrome that stays the
  height the page has with the toolbar **hidden** — so `inset: 0` with
  `align-items: flex-end` put the window's bottom edge a toolbar's height
  below the visible screen. Scrolling could not help, because what was cut
  off was the window's own box rather than content inside it. The height was
  never the problem; the position was. `.app-modal.modal-backdrop` is
  `height: 100dvh` now, with `inset: 0` left above it as the fallback.
- **Never subtract one viewport unit from another.** The same change also put
  `.rc-side` on `bottom: calc(100vh - 100dvh)`, guessing that the difference
  was the browser's toolbar. A phone said otherwise: with `viewport-fit=cover`
  it comes out as the *navigation bar*, which the sheet's `padding-bottom`
  already allows for, so the sheet was lifted by a bar and padded by one as
  well and stood with a bar's worth of hole beneath it. Each browser counts
  different pieces of its own furniture into `vh` and into `dvh`, so their
  difference has no settled meaning and nothing measured on one phone
  generalises to the next.
- **So every bottom-anchored overlay is anchored from the top instead**, which
  is what bottom-sheet libraries do and what the rules here now are:
  1. the top edge of the viewport is never ambiguous, the bottom edge is the
     one that argues with the toolbar — so position from the top;
  2. exactly one viewport-dependent number, a single `100dvh`, which the
     browser recomputes by itself as the toolbar hides and returns, with no
     JavaScript and no resize listener;
  3. `env(safe-area-inset-*)` is the *only* thing that answers for the
     system's bars, always as padding, never as a shift.

  The window gets this from the backdrop: `height: 100dvh` with the content at
  `flex-end`. `.rc-side` has no backdrop to sit in, so it gets the same
  geometry on its own — `top: 100dvh` and `transform: translateY(-100%)` when
  open, both states relative to the element itself. Measured at 375 × 812: the
  open sheet's foot lands on 812 exactly, nothing below the fold.
- **Every screen brings its own foot**, so the inset is on each of them, not
  in one place: `.rc`, `.ad-content`, `.acc-page`, `.gdpr-container`,
  `.ForgottenPass-body`, `.EmptyResortsPage_body`. The trap is that each of
  those also has a phone block that rewrites `padding` **wholesale** — set the
  inset only on the base rule and it is gone on exactly the screens that need
  it. Both rules, every time; `tsc` cannot catch this one, so a new full-page
  screen has to remember it.
- **The sides matter on an iPhone held sideways**, where the notch takes 44 px
  off one long edge — and where the phone is **812 px wide**, so it never
  reaches the `≤ 640 px` rules. The side insets therefore go on the *base*
  padding of `.rc` and `.ad-content` as well as on the phone override, which
  replaces padding wholesale.
- `SeasonWeek`'s "⋯" bubble is placed from JS and had no bottom clamp; placed
  below a button near the foot it would now land under the navigation bar. It
  reads `--safe-bottom` off the root element and clamps.
- **Every `100vh` is paired with `100dvh`**, the `vh` line first as the
  fallback. `100vh` is the viewport with the browser's bars *hidden*, so a box
  sized that way is taller than the screen for as long as they show and its
  foot is out of reach — which is what the admin sidebar's `height: 100vh`
  did to its own foot, the thing it is sticky in order to keep in view.

Verified by forcing the variables to the values a real iPhone reports.
Upright at 375 × 812 with a 34 px bottom inset: the sign-in window's Prihlásiť
ends 62 px above the foot rather than 28, the sheet's last button 48 px rather
than 14, the page's foot pads 66 px and the admin's content the same.
Sideways at 812 × 375 with 44 px sides and a 21 px foot: the page pads 76 px
left and right, and `.rc-page` is 315 px — the screen less the header, so the
`dvh` resolved.

## Roles

Two kinds of administrator, on the user document:

- `isAdmin: true` with `resortId: "<resort>"` — administers that one resort. The
  admin screen asks them nothing: no resort dropdown anywhere.
- `isSuperAdmin: true` — administers all of them, and is the only one who can
  create or delete a resort, or make a superadministrator. Every `isAdmin`
  check stays true for them.

Roles on the Používatelia list: the superadministrator gives any. A resort
administrator gives at most an administrator of their own resort — to a club,
or back to a club from one of their resort's administrators — and never on
their own account or a superadministrator's (`mayChangeRole`, `mayGrant`).

An administrator with no `resortId` keeps the reach every admin had before roles
existed — over every resort. Every account in the database predates them, and
turning those accounts into administrators of nothing would have locked each
resort out of its own calendar. The admin screen says so and offers the fix.

Locally `npm run db:seed` assigns the roles (production's snapshot has none):
`dominikvrazel.sk@gmail.com` is the superadministrator, every other admin gets
the only resort there is.

## Fixed, and worth knowing

### /AdminPage had no guard

The route rendered the admin screen for anybody who typed the URL, signed out.
The rules refused every read behind it, so nothing leaked, but every form was
there — including, once roles existed, the one that creates resorts and the one
that hands out administrator rights. The screen is now behind the user's own
document (`useAdminIdentity`, which follows the Auth session rather than
reading it once), and the screen component only mounts for an administrator, so
none of its loading effects run for anybody else.

While fixing it: the Auth session lives in IndexedDB and the header reads
localStorage, so clearing site storage left a valid token behind a header that
said "Prihlásiť" — and every rule still honoured that token. `App.tsx` now
reconciles that direction too, by signing out.

### Verifying an e-mail, and where it leads

The link in the verification mail ends on `/verify-user`, which now opens the
sign-in window (`setShowLoginModal`, the same one registration uses) after a
couple of seconds, with a button for not waiting. It used to end on a line of
text with nowhere to go.

**Verification is spent once.** The function flips `isVerified` and deletes
the session, so a second call for the same token answers `NOT_FOUND` — and
the effect ran twice (StrictMode in development, any re-render in
production), so the second answer overwrote the first and the screen said
"Pouzivatel nebol najdeny" about an account it had just verified. That was
the production report, and it is why the registration spec failed about one
run in three. A `useRef` holds the token already spent.

### Phone numbers from any country

Registration and Nastavenia účtu each had `/^\+\d{3}\d{9}$/` — a
three-digit country code and nine digits, i.e. Slovakia and Czechia. A Polish
club could not register, reported from production. It had never worked, only
been worked around: the regex is unchanged since 2024-12-11, and the three
Polish accounts in production bent their number to fit (two stored as
`+048…`, one with a digit too many), so none of them is a number the resort
can dial.

- **`src/components/PhoneField.tsx`** — a country picker beside the number.
  The picker is a native `<select>` laid invisibly over a box that shows
  only "PL +48": a select shows its option's whole label, and "Poľsko
  (+48)" does not fit the box. The placeholder is a real mobile number of
  the chosen country (`examplePhone`), so the length to aim for is visible.
  A number pasted with its own `+…`/`00…` moves the picker with it.
- **`src/services/phone.ts`** — `libphonenumber-js/max`, Google's numbering
  plans: a number passes only if that country really issues it, by length
  *and* by digit pattern (`+421 123 456 789` has the old rule's length and
  is refused). Pure, unit-tested in `tests/phone.test.mjs`. The `max`
  metadata is about 40 kB gzipped in the main bundle, because registration
  is; the `min` set checks length only, which is what this replaces.
- Stored as before, E.164 (`+48501234567`), so nothing reading `tel_number`
  changes. `normalizePhone` drops spaces, dashes and brackets, reads `00` as
  `+` and drops the `+0` padding the old rule forced. Nothing in
  `firestore.rules` or the functions checks the phone. The three stored
  Polish numbers are not rewritten; a `+048` one comes back as Poland in
  the picker and is fixed the next time its club saves Nastavenia účtu.

### Registration checks every field

Clicked through field by field on 2026-12-17, the form checked the password,
the phone and the ZSL number and nothing else. These all made accounts: a
name, surname or club of three spaces, `<b>Hack</b><img src=x>` as a name,
"12345 !!!", a 300-letter name, a 500-letter club, and an e-mail stored as
typed ("…@Example.TEST") while Auth keeps it in lower case. An empty form
said only "you must consent"; a malformed e-mail got the browser's own bubble
beside the previous attempt's message; a double click was one account only by
luck, the button never locked.

- **`src/services/registration.ts`** — every field's rule
  (`registrationProblems`), the values as stored (`normalizeRegistration`:
  trimmed, inner spaces collapsed, e-mail lower case, ZSL without spaces) and
  Slovak for Auth's refusals (`authErrorMessage`; the fallback used to be
  Firebase's English `message`). Names are Unicode letters with space,
  hyphen, apostrophe and dot, ≤ 50; a club ≤ 80, at least one letter, no
  `< > { }`. Pure, `tests/registration.test.mjs`. `profileProblems` is the
  part Nastavenia účtu shares, so a profile cannot be saved into a shape it
  could not be registered in.
- `RegisterModal` is `noValidate`, shows **every** problem at once under its
  own field (`.field-error`, `aria-invalid`, red border), puts focus on the
  first, and clears a field's message as it is corrected. A ref locks the
  submit — state alone is read from the render the double click happened in.
- The phone field takes no letters at all.
- **`firestore.rules`** holds the same limits for anybody who skips the form
  (`validProfile`, `validEdit`): a registration must arrive with
  `isVerified == false` — before, the SDK could create an account already
  verified and never see the mail — with the e-mail Auth has for the
  account, only the profile's keys, and the names, club, phone (E.164 shape)
  and ZSL number in shape. A club's own edit is checked on the fields it
  changes and may not change `email`. Rules have no Unicode letter class or
  numbering plans, so they hold shape and size and the form holds the rest.
- The rule compares the e-mail in lower case (`email.lower()`). The bundle
  before this one stores it as typed, and a tab still running it after the
  deploy would otherwise create the Auth account and then be refused the
  profile — an account that can neither sign in nor register again.
  Everything else that bundle writes already fits, so the order of the
  rules and the frontend deploy does not matter here.
- Production checked read-only against the new rules: 113 profiles, every
  name and club passes; 7 phones do not (six Czech numbers stored under
  `+421`, one Polish with a digit too many). The rules take their shape; the
  screen asks for a fix the next time that club saves Nastavenia účtu.
- Still open, not done here: verification is enforced only by the sign-in
  screen, not by the rules, and `startEmailVerification` can be called for
  any address.

## Known issues — need fixing

### 1. The admin screen still holds its settings inline

`AdminPage.tsx` is down to about 750 lines: the shell, the sidebar and the
resort settings (automatic confirmation, deadlines). The slope list, season
week, monthly report, user list and contact panel are their own components
under `src/components/admin/`; the settings block would follow the same way.

The legacy stylesheets (`App.css`, `AdminPage.css`, `Calendar.css`,
`ResortPage.css`, `Modal.css`) were pruned of every rule whose class nothing
renders any more, about 1 500 lines. What is left still matters — including
the global `button:hover`, `.block` and `.btn-primary` rules the `ad-`/`rc-`
prefixes exist to dodge. `tsc --noUnusedLocals` comes back clean; keep it that
way when removing a screen.

A cancellation mail says who did it: the resort calling a training off
("ZRUŠENÁ strediskom") or the club cancelling its own booking ("na vašu
žiadosť", `cancelledByClub` through to `UserEmailRESDeleted`). The club's
own cancellation sent no mail at all until it was reported from production —
`leaveTraining` only wrote to the database, and the mail hung off the
resort's "cancel for everyone" alone.

**A club's cancellation is announced to the resort too**
(`AdminEmailRESDeleted`, `ADMIN_DELETE_RES`), the way a new booking is, and
to the same address — so the resort's "Posielať upozornenia" switch governs
both: with it off `currentBookingEmail` answers with an empty string and
there is nobody to write to. It says whether the training is gone or carries
on without that club (`trainingRemains`), and only the second carries a link,
a deleted training having no page. Not sent when the resort cancels: nobody
needs a mail about their own click. Note the slot the template prints: this
one reads `course` where the club's reads `courseName`, and fed the id it
said "Zjazdovka: Tr_ningov__centrum_O_a_V_Kraj_aka".

Smaller, still open: no email when the resort un-confirms a reservation.

A club leaving a shared training no longer sends one either, and that is
settled rather than open: the clubs on a training are equal, so nobody is
losing a training somebody else arranged for them. What is left of
`role: "owner"` is the edit window — the owner, like an admin, edits the
whole reservation, while another club edits only its own part
(`slotState.ts`, `EditReservationModal.tsx`).

## Fixed

### Shipped — the rework is in production (2026-11-28)

The whole move went out in one window, before the season started. Order, and
the state each step left behind, is in PLAN-REWORK.md; DEPLOY.md is the runbook.

What is live now: the new bundle on the `trainings` model, the least-privilege
`firestore.rules` and `storage.rules`, all six indexes, and
`dominikvrazel.sk@gmail.com` as the superadministrator. Production holds 709
trainings, 418 closures and 66 orphan-participant documents, verified against
the legacy collections with `node scripts/verify-migration.mjs --target=prod`
— every check green, 1312 participant records, nothing off by one.

**The old rules really are gone.** Unauthenticated, from outside, against the
Firestore REST API: `users`, `user_sessions` and `verify_user_sessions` all
answer **403**, and `trainings` answers 200 because the calendar is meant to be
public. That is the check worth repeating after any rules deploy — a deploy
that "succeeded" says nothing about what it allows:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  "https://firestore.googleapis.com/v1/projects/certaintyapp/databases/(default)/documents/users?pageSize=1"
```

Two things the window taught, both now in DEPLOY.md: deploy the **rules before
the frontend**, not after, or there is a minute where the new app shows working
booking buttons over a database that still refuses every write; and the first
`deploy:rules` asks to grant Storage an IAM role for cross-service rules —
answer yes, or `firestore.get` in `storage.rules` cannot read the user's role
and logo uploads are denied for everybody.

**Still to come: step 11.** `reservations`, its `addedUsers` subcollection and
`closedTracks` are still in production, untouched. Nothing reads them except
the old confirmation links in already-sent e-mails. Dropping them is the only
irreversible part of the move and waits for the opening weekend — fresh
`db:pull` first, then `scripts/drop-legacy-collections.mjs`.

### Storage rules, scoped to the resort

`resorts/{resortId}/logo/` is the resort's own administrator's now, not every
administrator's. The second half was the one that mattered: Storage grants on
**any** matching rule, and the catch-all `match /{allPaths=**}` also said
`allow write: if isAdmin()`, so the image-only and 5 MB limits on the logo rule
above it did nothing for exactly the people who upload logos — an admin could
put an HTML file in the logo folder, and did, in the test that found it. The
catch-all is the superadministrator's now; nothing in the app writes there.

`npm run test:storage` covers it, and needs the dev stack up: Storage rules
read the role through `firestore.get`, which under the emulator cannot see a
test project's Firestore, so `@firebase/rules-unit-testing` denies every case
and proves nothing. Two traps worth knowing before touching that file:

- a `storage.rules` with a syntax error leaves the **previous** ruleset in
  force, and so does a shell redirect (`>`) that truncates the file — the
  emulator logs `Rules content empty. Compilation aborted` and keeps what it
  had. A rule that never loaded looks exactly like a rule that passes;
- uploading with `fetch` to `?uploadType=media` stores the object as
  `application/octet-stream` whatever the Content-Type header says, so the
  image check refuses an image and the rule gets the blame. The test uploads
  through the SDK, the way the admin screen does.

### Roles, and the rules that enforce them

See above. Worth knowing why two refusals are new rather than narrower: creating
or deleting a resort is the superadministrator's alone, since one write puts a
resort's slopes, calendars and every booking on them out of reach; and an
administrator writes a role only within their own resort (see Roles above), as
a write that changes nothing else. The old ruleset let any admin write any user
document, which includes handing out the very flag it had just checked them
for.

### Resorts, slopes and season calendars can be changed

All three could only be created. They now list what exists, with a pencil and a
bin, and the slopes have a detail window. Nothing in Firestore ties a booking to
its resort, its slope or its season, so deleting any of them — or merely
shortening a season — would leave bookings in the database with no day to render
them on. Each refuses while that is true, and the bin is dead on arrival with the
counts in its title rather than asking first and refusing after.

Deleting a resort is the superadministrator's, and cascades: Firestore keeps a
subcollection alive under a deleted document, so the slopes and season calendars
have to be removed explicitly or they survive where no query will ever list
them. The "nothing booked" half cannot live in the rules — they cannot query a
collection — so it is in `deleteResort`, the way the season overlap check is.

### Deadlines are the resort's to set

A club could change a booking until the training began, while the screen closed
it for the whole calendar day: the visible rule and the enforced one were a
working day apart. Both deadlines are now settings under "Automaticky potvrdzovať
rezervácie" — a whole day or a number of minutes — with booking and joining
sharing one. An admin is never subject to either.

Confirmation is the resort's too: with automatic confirmation off, the admin
confirms by hand, and a booking confirmed by hand is locked to the clubs on it
(`confirmedBy: "resort"`). The resort can always change it, and can un-confirm —
but only a confirmation given by hand. An automatic one (`confirmedBy: "auto"`)
locked nothing, so ZRUŠIŤ POTVRDENIE is not offered on it and
`unconfirmTraining` refuses it (`not-confirmed-by-resort`). `firestore.rules`
does not check this; it is a screen-and-service rule. Deliberate consequence: a
resort that switches automatic confirmation off later keeps its earlier
auto-confirmed bookings confirmed, with nothing to un-confirm — nobody decided
those, so there is nothing to take back.

Check-in is gone. It fed one column of one report, in a two-hour window while
the coaches were on the slope, and it was the only write that outlived the start
of a training.

### Reads that stall, and screens that looked finished

Every list on the admin screen came back empty on a stalled connection, with no
error and no retry. `readWithRetry` gives a read a deadline and a couple of
attempts, and the screens say what happened.

The admin reservation browser also showed empty for about half a season: its
window was a fixed month back and six forward while the calendar below walks
every week of a season.

### Functions runtime was decommissioned

`functions/package.json` declared Node 18, which Google decommissioned on
2025-10-30 — every functions deploy failed with a runtime error. Now Node 22.
Found with `npm run deploy:check`, which is worth running before any deploy.

### `params.value()` in function config

`onRequest`'s options object is evaluated at deploy time, before Params resolve, so
`cors: [..., appDomain.value()]` warned and risked baking in an empty origin. `cors`
is typed as plain strings and cannot take a Param either, so it now reads
`process.env.APP_DOMAIN`, which the CLI has already loaded from `.env` (or
`.env.local` under the emulator). Deployed allow-list resolves to
`["http://localhost:5173", "http://localhost:5174", "http://127.0.0.1:5173",
"http://127.0.0.1:5174", "https://certaintyapp.web.app"]` — the dev server is on
5174, 5173 is kept for an older checkout.

Note that `emailApp` also sets `Access-Control-Allow-Origin: *` inside the handler,
which overrides the `cors` option for actual requests. Worth deciding whether that
wildcard is intended — it is the reason any origin is accepted today.

### Emails and local URLs

`functions/src/index.ts` now selects its nodemailer transport off
`FUNCTIONS_EMULATOR`: production still sends through Gmail, the emulator delivers to
a local MailDev inbox. `functions/.env.local` overrides the URL params so local
emails link to `localhost:5174`. See [README-LOCAL.md](README-LOCAL.md).
