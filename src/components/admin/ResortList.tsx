import { useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../../services/FirebaseService";
import {
  deleteResort,
  resortUsage,
  ResortInUseError,
  type Resort,
  type ResortUsage,
} from "../../services/resorts";
import { explainFirebaseError } from "../../services/resilience";
import { whyResortNotDeletable } from "../../services/policy";

/**
 * The resorts in the system, for the superadministrator who creates them.
 *
 * They could only be created. A resort typed wrong, or made while trying the
 * form out, stayed on the landing page for good — and a resort is the widest
 * thing in the database: its slopes, their season calendars and every booking
 * in them hang off it.
 *
 * Laid out like the slope list, and with the same rule: a resort that has been
 * booked on cannot be removed. Its button says so in its title before it is
 * pressed, and pressing it explains why in the row instead of asking first.
 * Both the question and the refusal are inline rows, not browser dialogs.
 */

interface ResortListProps {
  /** Bumped by the parent after a resort is added, so the list refreshes. */
  refreshKey?: number;
  onChanged?: () => void;
}

/** The row also shows the administrator's address, which `Resort` lacks. */
type ListedResort = Resort & { email: string };

/** Which inline row is open under a resort: the question, or the refusal. */
type Pending = { id: string; kind: "confirm" | "blocked" } | null;

const coursesWord = (n: number) =>
  n === 1 ? "zjazdovka" : n >= 2 && n <= 4 ? "zjazdovky" : "zjazdoviek";

export default function ResortList({
  refreshKey = 0,
  onChanged,
}: ResortListProps) {
  const [resorts, setResorts] = useState<ListedResort[]>([]);
  const [usage, setUsage] = useState<Record<string, ResortUsage>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      // The same read as listResorts, keeping the e-mail it drops.
      const snap = await getDocs(collection(db, "resorts"));
      const all = snap.docs
        .map((d) => ({
          id: d.id,
          name: (d.data().name as string) ?? d.id,
          email: (d.data().email as string) ?? "",
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "sk"));
      setResorts(all);
      // One aggregate query per resort and per collection. There are two
      // resorts and will not be twenty, and the alternative — reading the
      // bookings to count them — is thousands of documents to answer "is this
      // zero".
      const counted = await Promise.all(
        all.map(async (r) => [r.id, await resortUsage(r.id)] as const)
      );
      setUsage(Object.fromEntries(counted));
    } catch (err) {
      console.error("Strediská sa nepodarilo načítať: ", err);
      setError(explainFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const ask = (resort: ListedResort) => {
    setError(null);
    const used = usage[resort.id];
    const blocked = whyResortNotDeletable(
      used ?? { trainings: 0, closures: 0 }
    );
    setPending({ id: resort.id, kind: blocked ? "blocked" : "confirm" });
  };

  const remove = async (resort: ListedResort) => {
    setBusy(resort.id);
    setError(null);
    try {
      await deleteResort(resort.id);
      setPending(null);
      await load();
      onChanged?.();
    } catch (err) {
      console.error("Stredisko sa nepodarilo zmazať: ", err);
      setPending(null);
      setError(
        err instanceof ResortInUseError ? err.message : explainFirebaseError(err)
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ad-panel" data-testid="existing-resorts">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Partnerské strediská</h2>
          <p className="ad-panel-sub">Zobrazujú sa v hornom menu appky</p>
        </div>
      </div>

      {error && (
        <div className="ad-panel-body">
          <p className="ad-msg-err" role="alert">
            {error}
          </p>
        </div>
      )}

      {loading && resorts.length === 0 && (
        <p className="ad-empty">Načítavam…</p>
      )}

      {!loading && !error && resorts.length === 0 && (
        <p className="ad-empty">Zatiaľ žiadne nie je.</p>
      )}

      {resorts.length > 0 && (
        <ul className="ad-list">
          {resorts.map((r) => {
            const used = usage[r.id];
            const locked = !!used && (used.trainings > 0 || used.closures > 0);
            const open = pending?.id === r.id ? pending.kind : null;
            return (
              <li key={r.id}>
                <span className="name">{r.name}</span>
                <span className="meta">
                  {[
                    r.email || null,
                    used ? `${used.courses} ${coursesWord(used.courses)}` : null,
                    used ? `${used.trainings} rezervácií` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="actions">
                  <button
                    type="button"
                    // `locked` is a marker only (no ad- style hangs off it):
                    // the E2E reads it to know the button will refuse.
                    className={
                      "ad-btn sm ghost danger-text" + (locked ? " locked" : "")
                    }
                    disabled={busy === r.id}
                    title={
                      locked
                        ? `Nedá sa zmazať — ${used.trainings} rezervácií, ${used.closures} uzávierok`
                        : "Zmazať stredisko"
                    }
                    aria-label={`Zmazať ${r.name}`}
                    aria-expanded={open !== null}
                    onClick={() => ask(r)}
                  >
                    Zmazať
                  </button>
                </span>

                {open === "confirm" && (
                  <div className="ad-confirm" role="alertdialog">
                    <span className="grow">
                      Zmazať stredisko „{r.name}“?
                      {used?.courses
                        ? ` Zmažú sa aj jeho zjazdovky (${used.courses}) a ich sezónne kalendáre.`
                        : ""}{" "}
                      Túto akciu sa nedá vrátiť.
                    </span>
                    <button
                      type="button"
                      className="ad-btn sm danger"
                      disabled={busy === r.id}
                      onClick={() => remove(r)}
                    >
                      {busy === r.id ? "Mažem…" : "Zmazať"}
                    </button>
                    <button
                      type="button"
                      className="ad-btn sm ghost"
                      disabled={busy === r.id}
                      onClick={() => setPending(null)}
                    >
                      Ponechať
                    </button>
                  </div>
                )}

                {open === "blocked" && (
                  <div className="ad-confirm" role="alert">
                    <span className="grow">
                      Stredisko nemožno zmazať, je v ňom{" "}
                      {used?.trainings ?? 0} rezervácií a {used?.closures ?? 0}{" "}
                      uzávierok. Ak ho chcete len prestať ponúkať, nechajte
                      skončiť jeho sezónne kalendáre.
                    </span>
                    <button
                      type="button"
                      className="ad-btn sm ghost"
                      onClick={() => setPending(null)}
                    >
                      Rozumiem
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
