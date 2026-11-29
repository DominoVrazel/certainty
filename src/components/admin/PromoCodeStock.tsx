import React, { useCallback, useEffect, useState } from "react";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../../services/FirebaseService";
import {
  PROMO_WW,
  PROMO_ZSL,
  promoStock,
  promoStockWarning,
  promoSendingOn,
  type StoredPromoCode,
} from "../../services/promoCodes";
import { explainFirebaseError, readWithRetry } from "../../services/resilience";

export interface PromoCodeStockHandle {
  refresh: () => void;
}

interface PromoCodeStockProps {
  resortId: string;
  /** Bumped by the panel above when a CSV has just been uploaded. */
  reloadKey: number;
}

const KIND_LABEL: Record<string, string> = {
  [PROMO_ZSL]: "so ZSL číslom",
  [PROMO_WW]: "bez ZSL čísla",
};

/**
 * Whether this resort hands out promo codes, and what it has left.
 *
 * Not every resort does: Jasná is not giving codes out to begin with, and
 * until this switch existed the only thing stopping it was its pile being
 * empty — which nobody is told about. A club would order tickets, get a
 * mail with no code in it, and wait for one.
 *
 * So the switch says plainly whether codes go out, and while they do the
 * administrator can see how many are left of each kind, be warned before
 * they run out, and read the ones that remain.
 */
const PromoCodeStock: React.FC<PromoCodeStockProps> = ({
  resortId,
  reloadKey,
}) => {
  const [data, setData] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  /**
   * The switch's own position, so it moves under the finger instead of
   * waiting for a write and a re-read. Bound straight to the document it
   * sat still after a click, which reads as a control that does not work.
   * A failed write puts it back.
   */
  const [sendingOn, setSendingOn] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await readWithRetry(() =>
        getDoc(doc(db, "resorts", resortId))
      );
      const fresh = snap.exists() ? snap.data() : null;
      setData(fresh);
      setSendingOn(promoSendingOn(fresh));
    } catch (err) {
      setError(explainFirebaseError(err));
    } finally {
      setLoading(false);
    }
  }, [resortId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const stock = promoStock(data);
  const warning = promoStockWarning(stock, sendingOn);
  const all = Array.isArray((data as { promocodes?: unknown })?.promocodes)
    ? ((data as { promocodes: StoredPromoCode[] }).promocodes ?? [])
    : [];

  const toggle = async (on: boolean) => {
    setError(null);
    setSendingOn(on);
    setSaving(true);
    try {
      await updateDoc(doc(db, "resorts", resortId), { promoCodesEnabled: on });
    } catch (err) {
      setSendingOn(!on);
      setError(explainFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ad-field" data-testid="promo-stock">
      {/* The same switch the resort's other setting uses, so the admin
          screen has one kind of toggle rather than two. */}
      <label className="ad-switch" htmlFor="promo-enabled">
        <input
          id="promo-enabled"
          type="checkbox"
          checked={sendingOn}
          disabled={loading || saving}
          onChange={(e) => void toggle(e.target.checked)}
        />
        <span>
          <b>Posielať klubom promokódy</b>
          <span className="ad-hint" style={{ display: "block", marginTop: 4 }}>
            {sendingOn
              ? "Klub, ktorý si pri rezervácii objedná lístky, dostane kód e-mailom."
              : "Kódy sa neposielajú. V e-mailoch o nich nebude ani zmienka."}
          </span>
        </span>
      </label>

      {error && (
        <p className="ad-msg-err" role="alert">
          {error}
        </p>
      )}

      {sendingOn && !loading && (
        <>
          <p className="promo-counts" data-testid="promo-counts">
            <span>
              Kluby so ZSL číslom: <b className="ad-num">{stock.zsl}</b>
            </span>
            <span>
              Kluby bez ZSL čísla: <b className="ad-num">{stock.ww}</b>
            </span>
          </p>

          {warning && (
            <p className="ad-msg-err" role="status" data-testid="promo-warning">
              {warning}
            </p>
          )}

          {stock.total > 0 && (
            <>
              <button
                type="button"
                className="ad-btn sm ghost"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
              >
                {open ? "Skryť kódy" : `Zobraziť kódy (${stock.total})`}
              </button>

              {open && (
                <ul className="promo-list" data-testid="promo-list">
                  {all.map((entry, i) => (
                    <li key={i}>
                      <code className="ad-num">{String(entry?.Code ?? "")}</code>
                      <span>
                        {KIND_LABEL[String(entry?.Promo_name ?? "")] ??
                          String(entry?.Promo_name ?? "")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};

export default PromoCodeStock;
