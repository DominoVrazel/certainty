/**
 * Moves the emulator export scratch directory into ./.emulator-data.
 *
 * Runs after `firebase emulators:exec` has exited, because on Windows the
 * emulator's own rename fails while its Java process still holds file handles.
 * See exportState() in seed-emulator.mjs.
 */
import { cp, readdir, rename, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const TARGET = path.resolve("./.emulator-data");
/** Where the current snapshot waits while the new one is moved in. */
const BACKUP = path.resolve("./.emulator-data.previous");

const scratch = (await readdir(".")).filter((e) =>
  e.startsWith("firebase-export-")
);

if (scratch.length === 0) {
  if (existsSync(TARGET)) {
    console.log("✔ Emulator data already in place.");
    process.exit(0);
  }
  console.error(
    "\n✖ The emulator produced no export directory — ./.emulator-data was not created.\n"
  );
  process.exit(1);
}

// Newest wins, in case an earlier crash left one behind.
scratch.sort();
const source = scratch.pop();

/*
 * The old snapshot is moved aside, not deleted.
 *
 * This used to `rm` it first and then copy the new one in. A copy that failed
 * half way through — EPERM on Windows while something still holds a handle —
 * left no ./.emulator-data at all, and since the running stack keeps its data
 * in memory, the next restart came up empty: the only way back was re-seeding
 * from ./.firebase-seed. That happened. Now nothing is removed until the new
 * export is in place, and a failure puts the old one back.
 */
await rm(BACKUP, { recursive: true, force: true });
const hadTarget = existsSync(TARGET);
if (hadTarget) {
  try {
    await rename(TARGET, BACKUP);
  } catch (err) {
    console.error(
      `\n✖ Could not move the current snapshot aside (${err.code}).\n` +
        "  Nothing was changed. Stop the dev stack and run it again.\n"
    );
    process.exit(1);
  }
}

try {
  try {
    await rename(source, TARGET);
  } catch (err) {
    // Windows refuses to rename the directory the emulator just wrote, even
    // after the emulator process is gone. Copying works, so fall back to
    // copy + delete.
    if (err.code !== "EPERM") throw err;
    await cp(source, TARGET, { recursive: true });
    await rm(source, { recursive: true, force: true });
  }
} catch (err) {
  if (hadTarget) {
    await rm(TARGET, { recursive: true, force: true });
    await rename(BACKUP, TARGET);
    console.error(
      "\n✖ Export failed; the previous snapshot is back in place.\n"
    );
  }
  throw err;
}

await rm(BACKUP, { recursive: true, force: true });

for (const stale of scratch) {
  await rm(stale, { recursive: true, force: true });
}

console.log(`✔ Emulator data ready in ${TARGET}`);
console.log("  Start the app with: npm run dev");
