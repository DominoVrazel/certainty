import { useState, useEffect } from "react";
import "../EmptyResortsPage.css";
import skier_downhill from "../assets/images/skier_downhill.png";
import skier_uphill from "../assets/images/skier_uphill.png";

export type ResortsScreenState = "loading" | "empty" | "error";

interface EmptyResortsPageProps {
  state: ResortsScreenState;
  onRetry: () => void;
}

/**
 * The landing screen before the app knows which resort to send you to.
 *
 * It used to be one screen for three situations — still loading, nothing in
 * the database, and a read that failed — because the route picked it whenever
 * the list was empty, which it is at first. So it said all three things at
 * once: "loading may take a while", and "if no resort appears the database is
 * empty, contact the administrator". Waiting two seconds for a calendar, you
 * were being told the system might be broken.
 *
 * Each situation says one thing now. The skier keeps running through all of
 * them; it is the only part nobody complained about.
 */
const TEXT: Record<ResortsScreenState, { title: string; line?: string }> = {
  loading: {
    title: "Pripravujeme kalendár…",
  },
  empty: {
    title: "Zatiaľ tu nie je žiadne stredisko",
    line: "Hneď ako stredisko pribudne, nájdete tu jeho tréningové termíny.",
  },
  error: {
    title: "Strediská sa nepodarilo načítať",
    line: "Skontrolujte pripojenie a skúste to znova.",
  },
};

function EmptyResortsPage({ state, onRetry }: EmptyResortsPageProps) {
  const [skierImage, setSkierImage] = useState(skier_downhill);

  useEffect(() => {
    const interval = setInterval(() => {
      setSkierImage((prev) =>
        prev === skier_downhill ? skier_uphill : skier_downhill
      );
    }, 4000); // Switch images every 4 seconds (half of animation duration)

    return () => clearInterval(interval);
  }, []);

  const { title, line } = TEXT[state];

  return (
    <div className={`EmptyResortsPage_body is-${state}`}>
      <div className="skier-container">
        <img className="skier" src={skierImage} alt="" aria-hidden="true" />
      </div>

      {/* Announced when it changes, so the wait is not silent to a screen
          reader that cannot see the skier. */}
      <div role="status" aria-live="polite">
        <h1 className="loading-text">{title}</h1>
        {line && <p className="loading-text loading-sub">{line}</p>}
      </div>

      {state === "error" && (
        <button type="button" className="loading-retry" onClick={onRetry}>
          Skúsiť znova
        </button>
      )}
    </div>
  );
}

export default EmptyResortsPage;
