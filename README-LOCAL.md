# Local development

The app runs fully offline against the Firebase Emulator Suite — Firestore, Auth,
Cloud Functions, Storage and email. Production is never touched.

## One-time setup

Authenticate once so the pull script can read production:

```bash
gcloud auth application-default login
```

That is all. The emulators need JDK 21+, but `scripts/with-jdk.mjs` finds an
installed one and puts it on PATH for the emulator process, so you do not have to
touch any environment variables. It prints which JDK it picked on startup.

## Loading data

Copy production into your local emulators. Run these two once (and again whenever
you want fresher data):

```bash
npm run db:pull
```

```bash
npm run db:seed
```

- `db:pull` reads production **read-only** and writes a snapshot to
  `./.firebase-seed` — all Firestore collections plus the list of Auth accounts.
- `db:seed` loads that snapshot into the emulators and saves the result to
  `./.emulator-data`, which is what the app boots from.

Both directories are gitignored. **`.firebase-seed` contains real user data — never
commit it.**

## Running

```bash
npm run dev
```

| Port | What |
| --- | --- |
| 5174 | The app (Vite) |
| 4000 | Emulator UI — browse and edit local Firestore/Auth data |
| 1080 | Local inbox — every email the app sends while developing |
| 8080 / 9099 / 9199 / 5001 | Firestore / Auth / Storage / Functions emulators |

The browser console prints a green `Firebase emulators connected` line so you can
tell at a glance which backend you are on.

The Hosting emulator is deliberately left out. It would serve the prebuilt `dist/`
folder on port 5000, which is a trap: `npm run build` runs in the default Vite mode,
so that bundle has no `VITE_USE_EMULATORS` and talks to **production** while looking
identical to the local app. Deploys are unaffected — `npm run deploy` still uses the
`hosting` block in `firebase.json`.

## Email

Emails work locally and behave as they do in production — same nodemailer call, same
rendered templates, same recipients — except delivery goes to a local SMTP server
(MailDev) instead of Gmail. Read them at <http://localhost:1080>.

This matters because the local database is seeded from production, so it is full of
real addresses. Without it, testing a reservation would email an actual person.
`functions/src/index.ts` picks the transport off `FUNCTIONS_EMULATOR`, so the
deployed function is untouched and still sends through Gmail.

The Functions emulator runs the **compiled** output in `functions/lib`, not the
TypeScript in `functions/src`. `npm run dev` and `npm run emu` build it first, so
starting the stack always picks up your changes — but a template edited while the
stack is running needs a rebuild before the emulator sees it:

```bash
npm --prefix functions run build:watch
```

Without that, you edit a template and keep testing the previously compiled one, and
nothing anywhere says so.

Links inside those emails point at `http://localhost:5174` rather than the live site,
because `functions/.env.local` overrides the URL params. The Firebase CLI loads
`.env.local` **only** under the emulator — it is never deployed.

## Logging in locally

Production password hashes cannot be replayed against the Auth emulator, so every
migrated account gets the same local password:

```
Heslo123
```

Use any migrated email with it. Which account you pick now decides what the admin
screen looks like, because there are two kinds of administrator (see the Roles
section of [CLAUDE.md](CLAUDE.md)):

| Account | Role | The admin screen |
| --- | --- | --- |
| `dominikvrazel.sk@gmail.com` | superadministrator | every resort, can create one, hands out roles |
| `viliam.juris@bachledka.sk` | administrator — Bachledka | Bachledka only, and is never asked which resort |
| any other migrated email | club | no admin screen at all |

`npm run db:seed` assigns those roles; the production snapshot itself has none.
Override the password with the `DEV_PASSWORD` env var before `db:seed`, and the
superadministrator with `SEED_SUPERADMIN`.

## Other scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Emulators + Vite + local inbox. The normal way to work. |
| `npm run dev:cloud` | Vite alone, against **production** Firebase. Use sparingly. |
| `npm run emu` | Emulators only, no Vite. |
| `npm run build:functions` | Compile `functions/src` → `functions/lib`. |
| `npm run db:pull` | Refresh the production snapshot. |
| `npm run db:seed` | Reload the emulators from the snapshot. |
| `npm run db:verify` | Check the snapshot still contains the orphaned records. |
| `npm run db:migrate:check` | Dry run of the trainings migration. |
| `npm run db:migrate` | Run the migration against the emulator. |
| `npm run db:migrate:persist` | Same, but saves the result to `./.emulator-data`. |
| `npm run db:verify:migration` | Compare migrated data against the legacy shape. |
| `npm run test:unit` | Pure-logic tests — deadlines, roles, seasons, slopes, resorts. No emulator needed. |
| `npm run test:rules` | Security-rules tests. |
| `npm run test:e2e` | End-to-end tests through the real UI. Clear the load data first. |
| `npm run db:load` | Fill the calendar for load testing (`--days=`, `--per-day=`). |
| `npm run db:load:clear` | Take that data back out. Everything it wrote carries `loadTest: true`. |
| `npm run bench` | Count the round trips the calendar and the admin list cost. |
| `npm run deploy` | Deploy hosting only. |

### When the stack will not start

- **"No local emulator data found"** although you never deleted anything: the
  emulators save on exit into a `firebase-export-*` folder, and
  `scripts/finalize-export.mjs` moves it to `.emulator-data` once they are
  gone. A stack that was killed rather than stopped never got that far. Run
  `node scripts/finalize-export.mjs` — it takes the newest export — then
  `npm run dev` again.
- **A second checkout on another port** (a worktree on 5173, say) shares
  `node_modules` and with it Vite's dependency cache. Start the two Vites
  together and they can pre-bundle React twice: the page stays blank with
  "Invalid hook call" in the console. Stop the second one, make sure its
  process is gone (`netstat -ano | findstr :5173`), and start it again once
  the first is up.

## Trying the migration

```bash
npm run db:seed && npm run db:migrate && npm run db:verify:migration
```

The migration only writes `trainings`, `closures` and
`trainingsOrphanedParticipants`; it never touches the legacy collections, so
rolling back means deleting those three. It is idempotent — document ids come
from the data and every write is a full `set`, so reruns converge rather than
duplicate.

`db:migrate` writes into the emulator that is already running and nothing
exports it, so the migrated collections disappear when you stop the stack. To
keep them, use the persisting variant instead — it runs the migration in an
emulator session of its own and writes the result back to `./.emulator-data`,
which is what `npm run dev` boots from:

```bash
npm run db:migrate:persist
```

Run it with the stack **stopped**. Migration writes about 1100 documents, and
against an emulator that is also serving the app the batch times out with
`DEADLINE_EXCEEDED`.

Local edits are discarded when you stop `npm run dev`; rerun `npm run db:seed` to get
back to a known state.

## How the wiring works

`src/services/FirebaseService.ts` is the only place that connects to emulators. It
switches on `VITE_USE_EMULATORS`, which `.env.emulator` sets and `npm run dev`
selects via `vite --mode emulator`. Import `db`, `auth`, `storage` and `functions`
from that module — never call `getFunctions()` or `getFirestore()` directly in a
component, or it will bypass the emulator and hit production.

In a production build `import.meta.env` has no `VITE_USE_EMULATORS`, so the guard
compiles to a constant false and the emulator branch never runs. It is still present
in the bundle as dead code; that is harmless, just slightly wasted bytes.

## Why the JDK is handled in code

`firebase-tools` requires JDK 21+ and resolves `java` from PATH — it **ignores
`JAVA_HOME`**. On this machine JDK 11 sits in the *machine* PATH, which the user
PATH cannot override, so `setx` does not help without admin rights. Rather than
make that everyone's problem, `scripts/with-jdk.mjs` scans the usual install
locations, picks the newest JDK 21+, and prepends it to PATH for the child process
only.

## Security note

The emulator loads the same `firestore.rules` and `storage.rules` that
production runs, so a refusal you hit locally is a refusal a club would hit.
They are least-privilege and covered by `npm run test:rules` (131) and
`npm run test:storage` (7) — if a screen works locally only because you are
signed in as the seeded superadministrator, it will not work for anybody else.

Production ran `allow read, write: if true` until 2026-11-28; see
[CLAUDE.md](CLAUDE.md) for what shipped and how to re-check it from outside.
