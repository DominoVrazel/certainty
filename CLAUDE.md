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
npm run test:unit     # 66 — pure logic, no Firebase (Node strip-types)
npm run test:rules    # 131 — firestore.rules against the emulator
npm run test:e2e      # 50 — Playwright, drives the real UI
```

The E2E suite refuses to run while the load-test data is in the emulator, because
it clears future trainings to get a clean calendar. Take it out and put it back:

```bash
npm run db:load:clear && npm run test:e2e && npm run db:load
```

`npm run db:load` fills the calendar for load testing (`--days=`, `--per-day=`).
Everything it writes carries `loadTest: true`, which is how `--clear` finds it
again. Both work with the stack running: the export falls back to the emulator
hub, so saving state no longer means taking the dev server down.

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

## Roles

Two kinds of administrator, on the user document:

- `isAdmin: true` with `resortId: "<resort>"` — administers that one resort. The
  admin screen asks them nothing: no resort dropdown anywhere.
- `isSuperAdmin: true` — administers all of them, and is the only one who can
  create or delete a resort, or hand a resort to an administrator. Every
  `isAdmin` check stays true for them.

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

## Known issues — need fixing

### 1. Nothing is deployed

Hosting, functions and both rulesets in this repo are ahead of production.
Checked on 2026-11-27: the live bundle is a single 800 KB chunk with no
`participantUids` in it, so the deployed app is still the pre-rework one on the
old `reservations` model — which is also why the deployed rules can only be the
open ones. (`curl -s https://certaintyapp.web.app/ | grep assets` names the
bundle; grep it for a string the rework introduced.) The deployed Firestore and
Storage rules are still

```
allow read, write: if true;
```

so on the live site anyone who loads it can read and write the whole database —
the `users` collection (~107 real names, emails, phone numbers) and the
`user_sessions` / `verify_user_sessions` collections holding password-reset
UUIDs included. `firestore.rules` and `storage.rules` here are least-privilege
and tested; they just have not shipped. `npm run deploy:rules` is the step, and
DEPLOY.md has the order.

### 2. `storage.rules` is behind the role model, and weaker than it reads

Two things, found on 2026-11-27 and left as they were rather than shipped
unverified:

- The logo rule gates `resorts/{resortId}/logo/` on `isAdmin()`, not on the
  resort, so one resort's administrator could overwrite another's logo with the
  SDK. The admin screen cannot — the upload is pinned to their own resort — and
  Firestore is scoped properly, so this is the one place the role model stops
  at the UI.
- Worse, and not obvious from reading it: Storage grants on **any** matching
  rule, and the catch-all `match /{allPaths=**}` also says `allow write: if
  isAdmin()`. So the image-only and 5 MB limits on the logo rule above it do
  nothing for the very people who upload logos. Verified against the emulator
  with a real ID token: an admin can PUT `text/html` into the logo path today.

Scoping both is a ten-line change that was written and then reverted, because
it could not be proved. `@firebase/rules-unit-testing` cannot cover Storage
rules here: they read the user document through `firestore.get`, and under the
emulator that cross-service read does not see the test project's data, so every
case comes back denied. Checking by hand against the running emulator is
possible (sign in at the Auth emulator for an ID token, then POST to
`127.0.0.1:9199/v0/b/<bucket>/o?uploadType=media&name=<path>`) but slow and
easy to misread — a rules file with a syntax error leaves the **previous**
ruleset in force, which looks exactly like a rule that passes.

### 3. The admin screen is one 1000-line component

`AdminPage.tsx` holds the resort settings, the promo codes, the logo upload, the
club list, the reservation browser and the statistics tab. The slope list and the
monthly report are already their own components under `src/components/admin/`;
the rest would follow the same way.

Smaller, still open: no email when the owner leaves a shared training, and none
when the resort un-confirms one; "Select Season" is the last English string on
the admin screen; the *Moje rezervácie* block needs three selects before it shows
anything, and its season list includes expired seasons; `ReservationDetailsModal`
does not show the booking's note at all (only the calendar cell does), while the
admin redesign in the design artifact lists it in the detail.

## Fixed

### Roles, and the rules that enforce them

See above. Worth knowing why two refusals are new rather than narrower: creating
or deleting a resort is the superadministrator's alone, since one write puts a
resort's slopes, calendars and every booking on them out of reach; and an
administrator can no longer write a role at all. The old ruleset let any admin
write any user document, which includes handing out the very flag it had just
checked them for.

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
