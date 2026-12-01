/**
 * Recomputes every season's days from its own date range.
 *
 *   node --experimental-strip-types scripts/repair-season-weeks.mjs --target=prod
 *   node --experimental-strip-types scripts/repair-season-weeks.mjs --target=prod --confirm
 *
 * Why it is needed: the calendar renders exactly the days stored on the
 * season document, and two things put wrong days there.
 *
 *   - The generator stepped back to the Monday on or before `startDate` and
 *     listed every day from it, clipping only the far end. A season opening
 *     on Friday 2027-01-01 carried 2026-12-28 to 12-31, and a club could
 *     book the slope four days before it opened. Found on track 7.
 *   - `updateSeasonRange` wrote the dates without touching the days, so
 *     every edit since left them as they were.
 *
 * Both are fixed in the app; this brings the documents already written into
 * line with it.
 *
 * Safe by default: it reports and changes nothing until `--confirm`, and it
 * refuses a season whose removed days carry bookings — hiding a booked day
 * would leave the booking in the database with nowhere to show.
 */
import admin from "firebase-admin";
import { seasonWeeks } from "../src/services/seasons.ts";

const PROJECT_ID = "certaintyapp";
const DEFAULT_EMULATOR = "127.0.0.1:8080";

const argv = process.argv.slice(2);
const flag = (n) => argv.some((a) => a === `--${n}`);
const value = (n) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : null;
};

const target = value("target") ?? "emulator";
const confirmed = flag("confirm");

if (!["emulator", "prod"].includes(target)) {
  console.error('✖ --target must be "emulator" or "prod".');
  process.exit(1);
}
if (target === "emulator") {
  process.env.FIRESTORE_EMULATOR_HOST ??= DEFAULT_EMULATOR;
  console.log(`▸ target: emulator (${process.env.FIRESTORE_EMULATOR_HOST})`);
} else {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    console.error("✖ FIRESTORE_EMULATOR_HOST is set but --target=prod was asked for.");
    process.exit(1);
  }
  console.log("▸ target: PRODUCTION");
}
console.log(`▸ mode  : ${confirmed ? "writing" : "dry run — nothing will be written"}\n`);

admin.initializeApp({
  projectId: PROJECT_ID,
  ...(target === "prod" ? { credential: admin.credential.applicationDefault() } : {}),
});
const db = admin.firestore();

const daysOf = (weeks) =>
  (weeks ?? []).flatMap((w) => (w.days ?? []).map((d) => d.date)).filter(Boolean);

/** Bookings on one slope on a given day. */
async function bookingsOn(courseId, dates) {
  if (!dates.length) return 0;
  let total = 0;
  // `in` takes thirty values at a time.
  for (let i = 0; i < dates.length; i += 30) {
    const chunk = dates.slice(i, i + 30);
    const snap = await db
      .collection("trainings")
      .where("courseId", "==", courseId)
      .where("date", "in", chunk)
      .count()
      .get();
    total += snap.data().count;
  }
  return total;
}

let checked = 0;
let wrong = 0;
let fixed = 0;
let refused = 0;

for (const resort of (await db.collection("resorts").get()).docs) {
  for (const course of (await resort.ref.collection("courses").get()).docs) {
    for (const season of (await course.ref.collection("seasons").get()).docs) {
      checked += 1;
      const data = season.data();
      const { startDate, endDate } = data;

      const have = daysOf(data.weeks);
      const want = daysOf(seasonWeeks(startDate ?? "", endDate ?? ""));

      const removed = have.filter((d) => !want.includes(d));
      const added = want.filter((d) => !have.includes(d));
      if (!removed.length && !added.length) continue;

      wrong += 1;
      const where = `${resort.id} / ${course.id} / ${season.id}`;
      console.log(`▸ ${where}`);
      console.log(`    rozsah : ${startDate} → ${endDate}`);
      if (removed.length) {
        const before = removed.filter((d) => d < startDate);
        const after = removed.filter((d) => d > endDate);
        console.log(
          `    zmizne : ${removed.length} dní` +
            (before.length ? ` (${before.length} pred začiatkom: ${before.slice(0, 4).join(", ")}${before.length > 4 ? "…" : ""})` : "") +
            (after.length ? ` (${after.length} po konci)` : "")
        );
      }
      if (added.length) {
        console.log(`    pribudne: ${added.length} dní (${added.slice(0, 4).join(", ")}${added.length > 4 ? "…" : ""})`);
      }

      const booked = await bookingsOn(course.id, removed);
      if (booked > 0) {
        refused += 1;
        console.log(
          `    ✖ NECHÁVAM TAK: na dňoch, ktoré by zmizli, je ${booked} rezervácií.\n` +
            "      Presuňte ich alebo zrušte, prípadne upravte rozsah sezóny."
        );
        continue;
      }

      if (confirmed) {
        await season.ref.update({ weeks: seasonWeeks(startDate, endDate) });
        fixed += 1;
        console.log("    ✔ opravené");
      } else {
        console.log("    (opraviteľné — spustite s --confirm)");
      }
      console.log("");
    }
  }
}

console.log(
  `\n▸ sezón skontrolovaných: ${checked}, nesúhlasí: ${wrong}, ` +
    `opravených: ${fixed}, nechaných pre rezervácie: ${refused}`
);
if (!confirmed && wrong > 0) {
  console.log("  Nič sa nezapísalo. Spustite znova s --confirm.");
}
console.log("");
process.exit(0);
