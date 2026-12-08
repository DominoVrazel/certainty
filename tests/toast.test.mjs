/**
 * The in-page notices that replaced window.alert().
 *
 *   npm run test:unit
 *
 * Small, but the bus is now the only way the app says "done" or "that did
 * not work" — a notice that is dropped is an action whose outcome nobody is
 * told. Pure: no Firebase, no DOM.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  notify,
  notifyError,
  notifyWarn,
  subscribeToasts,
  withToast,
  TOAST_MS,
} from "../src/services/toast.ts";

describe("saying something", () => {
  test("every subscriber hears it, with the kind asked for", () => {
    const heard = [];
    const off = subscribeToasts((t) => heard.push(t));
    try {
      notify("Ďakujeme za rezerváciu.");
      notifyWarn("Uložené, mail nie.");
      notifyError("Nepodarilo sa.");
    } finally {
      off();
    }
    assert.deepEqual(
      heard.map((t) => [t.kind, t.message]),
      [
        ["ok", "Ďakujeme za rezerváciu."],
        ["warn", "Uložené, mail nie."],
        ["error", "Nepodarilo sa."],
      ]
    );
  });

  test("an unsubscribed screen hears nothing more", () => {
    let count = 0;
    const off = subscribeToasts(() => (count += 1));
    notify("prvá");
    off();
    notify("druhá");
    assert.equal(count, 1);
  });

  test("an empty message is not a notice", () => {
    // The error paths pass `error.message`, which is not always there.
    const heard = [];
    const off = subscribeToasts((t) => heard.push(t));
    try {
      assert.equal(notify("   "), null);
      assert.equal(notifyError(""), null);
    } finally {
      off();
    }
    assert.deepEqual(heard, []);
  });

  test("each notice has its own id", () => {
    const first = notify("rovnaký text");
    const second = notify("rovnaký text");
    assert.notEqual(first.id, second.id);
  });
});

describe("what ends up on the screen", () => {
  const toast = (id, message, kind = "ok") => ({ id, kind, message });

  test("the newest is last", () => {
    const list = withToast([toast(1, "a")], toast(2, "b"));
    assert.deepEqual(
      list.map((t) => t.message),
      ["a", "b"]
    );
  });

  test("the same notice twice is one notice", () => {
    // A double-clicked button used to stack two identical alerts.
    const list = withToast([toast(1, "a")], toast(2, "a"));
    assert.deepEqual(list, [toast(2, "a")]);
  });

  test("the same text in another kind is another notice", () => {
    const list = withToast([toast(1, "a", "ok")], toast(2, "a", "error"));
    assert.equal(list.length, 2);
  });

  test("at most three stand at once", () => {
    let list = [];
    for (let i = 1; i <= 5; i += 1) list = withToast(list, toast(i, `n${i}`));
    assert.deepEqual(
      list.map((t) => t.message),
      ["n3", "n4", "n5"]
    );
  });

  test("none of them stay for ever", () => {
    // A notice nobody dismissed must not sit over the calendar all session.
    Object.values(TOAST_MS).forEach((ms) => {
      assert.ok(ms > 0 && ms <= 30_000, `${ms} ms`);
    });
    // A failure is read more slowly than a success.
    assert.ok(TOAST_MS.error > TOAST_MS.ok);
  });
});
