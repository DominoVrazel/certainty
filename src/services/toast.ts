/**
 * In-page notices, in place of `window.alert()`.
 *
 * Every action in the app used to report itself through `alert()`, which has
 * two costs. The visible one is that it has to be clicked away. The hidden
 * one is worse: a modal alert blocks the page's thread, so anything the
 * handler still had to do — fetch an auth token, send a mail — could not run
 * until the club pressed OK. That was a production report ("the mail arrives
 * only when I dismiss the alert"), and the cure at the time was to await the
 * mails *before* the alert, which made the club wait for them instead.
 *
 * A notice that is part of the page blocks nothing: the handler keeps
 * running while the club reads it, or ignores it.
 *
 * This is a bus rather than a hook so services can speak too, and so no
 * screen has to thread a callback down to the component that needs it.
 * `ToastHost`, mounted once in `App.tsx`, is the only subscriber in the app.
 */

export type ToastKind = "ok" | "warn" | "error";

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

/**
 * How long a notice stays up, by kind.
 *
 * A failure is read more slowly than a success, and often says what to do
 * next; a warning ("the booking is saved, but the mail did not go") is the
 * one somebody may want to copy out. None of them stay for ever — a notice
 * nobody dismissed must not sit over the calendar for the rest of the
 * session.
 *
 * A refusal used to stay twelve seconds, which is a long time to wait when
 * the refusal is "sign in first" and the next thing you do is open the
 * account menu over it. Eight is enough to read a sentence, and a failure
 * worth more than that is in the console as well.
 */
export const TOAST_MS: Record<ToastKind, number> = {
  ok: 6000,
  warn: 8000,
  error: 8000,
};

type Listener = (toast: Toast) => void;

const listeners = new Set<Listener>();
let nextId = 1;

/** Returns the unsubscribe, so an effect can hand it straight back. */
export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Says something to whoever is looking at the page.
 *
 * An empty message is dropped rather than shown as an empty box — the error
 * paths pass `error.message`, which is not always there.
 */
export function notify(message: string, kind: ToastKind = "ok"): Toast | null {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return null;
  const toast: Toast = { id: nextId, kind, message: text };
  nextId += 1;
  // A copy: a listener that unsubscribes while being told must not change
  // the set under the loop.
  [...listeners].forEach((listener) => listener(toast));
  return toast;
}

/** The booking is saved, but something after it did not happen. */
export const notifyWarn = (message: string) => notify(message, "warn");

/** The action did not happen. */
export const notifyError = (message: string) => notify(message, "error");

/**
 * What to put on the screen once `toast` arrives.
 *
 * Kept out of the component so it can be read on its own: at most three
 * notices, and the same text never twice — a double-clicked button used to
 * stack two identical alerts, and would stack two identical notices.
 */
export function withToast(current: Toast[], toast: Toast, max = 3): Toast[] {
  const rest = current.filter(
    (t) => !(t.message === toast.message && t.kind === toast.kind)
  );
  return [...rest, toast].slice(-max);
}
