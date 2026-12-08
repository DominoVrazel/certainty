import React, { useEffect, useState } from "react";
import {
  subscribeToasts,
  withToast,
  TOAST_MS,
  type Toast,
} from "../services/toast";

import "./Toast.css";

/**
 * The one place notices are shown. Mounted once, in `App.tsx`.
 *
 * Why not a hook per screen: the notices outlive the thing that caused them.
 * A booking closes its form and swaps the calendar for a loader, so a notice
 * owned by either would be unmounted with it — which is the same trap the
 * selected day and block fell into (see ResortPage).
 */
const ToastHost: React.FC = () => {
  const [items, setItems] = useState<Toast[]>([]);

  useEffect(
    () =>
      subscribeToasts((toast) => {
        setItems((prev) => withToast(prev, toast));
        window.setTimeout(() => {
          setItems((prev) => prev.filter((t) => t.id !== toast.id));
        }, TOAST_MS[toast.kind]);
      }),
    []
  );

  if (!items.length) return null;

  return (
    <div className="app-toasts">
      {items.map((toast) => (
        <div
          key={toast.id}
          className={`app-toast app-toast--${toast.kind}`}
          // A success is announced politely, a failure interrupts: a screen
          // reader has to hear that the booking did not happen.
          role={toast.kind === "ok" ? "status" : "alert"}
          aria-live={toast.kind === "ok" ? "polite" : "assertive"}
        >
          {/*
            No close button, and nothing here takes a click (see Toast.css).
            A notice that can be clicked is a notice that can sit over the
            button somebody is reaching for. They go by themselves instead.
          */}
          <span className="app-toast-text">{toast.message}</span>
        </div>
      ))}
    </div>
  );
};

export default ToastHost;
