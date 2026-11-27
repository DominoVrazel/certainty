import { useEffect, useState } from "react";
import {
  deleteResort,
  listResorts,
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
 * booked on cannot be removed, and its bin is dead before it is pressed rather
 * than asking "are you sure?" and refusing after.
 */

interface ResortListProps {
  /** Bumped by the parent after a resort is added, so the list refreshes. */
  refreshKey?: number;
  onChanged?: () => void;
}

export default function ResortList({
  refreshKey = 0,
  onChanged,
}: ResortListProps) {
  const [resorts, setResorts] = useState<Resort[]>([]);
  const [usage, setUsage] = useState<Record<string, ResortUsage>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const all = await listResorts();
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

  const remove = async (resort: Resort) => {
    const used = usage[resort.id];
    const blocked = whyResortNotDeletable(
      used ?? { trainings: 0, closures: 0 }
    );
    if (blocked) {
      alert(blocked);
      return;
    }

    const alsoGoes = used?.courses
      ? ` Zmažú sa aj jeho zjazdovky (${used.courses}) a ich sezónne kalendáre.`
      : "";
    if (
      !window.confirm(
        `Naozaj zmazať stredisko „${resort.name}“?${alsoGoes} Túto akciu sa ` +
          "nedá vrátiť."
      )
    )
      return;

    setBusy(resort.id);
    try {
      await deleteResort(resort.id);
      await load();
      onChanged?.();
    } catch (err) {
      console.error("Stredisko sa nepodarilo zmazať: ", err);
      alert(
        err instanceof ResortInUseError ? err.message : explainFirebaseError(err)
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="form-group existing-resorts" data-testid="existing-resorts">
      <span className="form-label">Strediská v systéme:</span>

      {loading && <p className="form-hint">Načítavam…</p>}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && resorts.length === 0 && (
        <p className="form-hint">Zatiaľ žiadne nie je.</p>
      )}

      {resorts.length > 0 && (
        <ul className="existing-resorts-list">
          {resorts.map((r) => {
            const used = usage[r.id];
            const locked = !!used && (used.trainings > 0 || used.closures > 0);
            return (
              <li key={r.id}>
                <span className="resort-text">
                  {r.name}
                  {used && (
                    <span className="course-meta">
                      {" — "}
                      {used.courses}{" "}
                      {used.courses === 1
                        ? "zjazdovka"
                        : used.courses < 5
                        ? "zjazdovky"
                        : "zjazdoviek"}
                      {" · "}
                      {used.trainings} rezervácií
                    </span>
                  )}
                </span>
                <span className="course-actions">
                  <button
                    type="button"
                    className={locked ? "danger locked" : "danger"}
                    disabled={busy === r.id}
                    title={
                      locked
                        ? `Nedá sa zmazať — ${used.trainings} rezervácií, ${used.closures} uzávierok`
                        : "Zmazať stredisko"
                    }
                    aria-label={`Zmazať ${r.name}`}
                    onClick={() => remove(r)}
                  >
                    <i className="fas fa-trash-alt"></i>
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
