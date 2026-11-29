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
 * the list was empty, which it is at first. So it said all three at once:
 * "loading may take a while", and "if no resort appears the database is
 * empty, contact the administrator". Waiting two seconds for a calendar, you
 * were being told the system might be broken.
 *
 * Each situation says one thing now, and while it waits the shape of the
 * calendar is already on screen, so the eye has somewhere to settle and
 * nothing jumps when the real thing replaces it.
 *
 * The skier keeps the run and the flip it always had. On a phone it is gone:
 * at 390px it crosses half the screen and pulls the eye off the very thing
 * being waited for.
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

/** The week strip and two tracks of blocks, in outline. */
function CalendarOutline() {
  return (
    <div className="rl-outline" aria-hidden="true">
      <div className="rl-hero" />

      <div className="rl-days">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="rl-day rl-sk" />
        ))}
      </div>

      <div className="rl-grid">
        <div className="rl-times">
          <span className="rl-line" />
          <span className="rl-line" />
          <span className="rl-line" />
        </div>
        <div className="rl-track">
          <div className="rl-block rl-sk" />
          <div className="rl-block rl-sk" />
          <div className="rl-block rl-sk" />
        </div>
        <div className="rl-track">
          <div className="rl-block rl-sk" />
          <div className="rl-block rl-sk" />
          <div className="rl-block rl-sk" />
        </div>
      </div>
    </div>
  );
}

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
      <div className="skier-container" aria-hidden="true">
        {/* The run under the skier, with its gates, so the path leads
            somewhere instead of crossing empty white. */}
        <svg className="piste" viewBox="0 0 460 170" fill="none">
          <path
            d="M6 48 C 110 48, 180 88, 250 116 C 310 140, 380 148, 452 150"
            stroke="#e2e6eb"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx="70" cy="56" r="4" fill="#a3c0d4" />
          <circle cx="178" cy="86" r="4" fill="#a3c0d4" />
          <circle cx="286" cy="128" r="4" fill="#d14646" />
          <circle cx="398" cy="148" r="4" fill="#a3c0d4" />
        </svg>
        <img className="skier" src={skierImage} alt="" />
      </div>

      {/* Announced when it changes, so the wait is not silent to a screen
          reader that cannot see any of this. */}
      <div role="status" aria-live="polite">
        <h1 className="loading-text">{title}</h1>
        {line && <p className="loading-text loading-sub">{line}</p>}
      </div>

      {state === "loading" && <span className="loading-bar" aria-hidden="true" />}

      {state === "error" && (
        <button type="button" className="loading-retry" onClick={onRetry}>
          Skúsiť znova
        </button>
      )}

      {state === "loading" && <CalendarOutline />}
    </div>
  );
}

export default EmptyResortsPage;
