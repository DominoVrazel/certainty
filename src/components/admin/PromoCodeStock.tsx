import React, { useCallback, useEffect, useState } from "react";
import { doc, getDoc, runTransaction, updateDoc } from "firebase/firestore";
import { db } from "../../services/FirebaseService";
import {
  PROMO_WW,
  PROMO_ZSL,
  promoStock,
  promoStockWarning,
  promoSendingOn,
  promoRedeemUrl,
  promoRedeemWarning,
  codesLabel,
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
  /**
   * The CSV uploader. It belongs under the switch rather than beside it:
   * a resort that does not hand out codes has no reason to be offered a
   * box for loading more of them.
   */
  children?: React.ReactNode;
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
  children,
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
  /** The redeem address as it is being typed. */
  const [url, setUrl] = useState("");
  const [savingUrl, setSavingUrl] = useState(false);
  const [urlDone, setUrlDone] = useState(false);
  /** Which row is being removed, and whether "remove all" is armed. */
  const [removing, setRemoving] = useState<number | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);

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
      setUrl(promoRedeemUrl(fresh));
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
  const savedUrl = promoRedeemUrl(data);
  const typedUrl = url.trim();
  const badUrl = typedUrl !== "" && !/^https?:\/\/\S+$/i.test(typedUrl);
  const urlChanged = typedUrl !== savedUrl;
  const redeemWarning = promoRedeemWarning(savedUrl, sendingOn);
  const warning = promoStockWarning(stock, sendingOn);
  /**
   * With nothing left, the detail stays open.
   *
   * The uploader lives in it, and the row above only expands while there is
   * a list to expand — so zeroing the pile took the one control that could
   * refill it off the screen, and the resort was stuck with no codes and no
   * way to add any.
   */
  const empty = stock.total === 0;
  const expanded = open || empty;

  /*
   * And it stays open once codes arrive, rather than snapping shut the
   * moment an upload lands: what the admin wants to see then is the pile
   * they have just filled.
   */
  useEffect(() => {
    // `!loading`, or it opens every time: until the resort document arrives
    // there is no pile to count, and a pile of nothing reads as empty.
    if (!loading && empty) setOpen(true);
  }, [loading, empty]);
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


  /**
   * Removing codes happens in a transaction, not a read-then-write: the
   * same array is what a booking takes a code out of, and a club booking
   * while the admin tidies would otherwise be undone by whichever write
   * landed last.
   */
  const removeAt = async (index: number) => {
    setError(null);
    setRemoving(index);
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, "resorts", resortId);
        const snap = await tx.get(ref);
        const list = (snap.data()?.promocodes ?? []) as StoredPromoCode[];
        if (index < 0 || index >= list.length) return;
        tx.update(ref, {
          promocodes: [...list.slice(0, index), ...list.slice(index + 1)],
        });
      });
      await load();
    } catch (err) {
      setError(explainFirebaseError(err));
    } finally {
      setRemoving(null);
    }
  };

  const removeAll = async () => {
    setError(null);
    setRemoving(-1);
    try {
      await updateDoc(doc(db, "resorts", resortId), { promocodes: [] });
      setConfirmWipe(false);
      await load();
    } catch (err) {
      setError(explainFirebaseError(err));
    } finally {
      setRemoving(null);
    }
  };

  const saveUrl = async () => {
    setError(null);
    setUrlDone(false);
    setSavingUrl(true);
    try {
      await updateDoc(doc(db, "resorts", resortId), {
        promoRedeemUrl: typedUrl,
      });
      setData({ ...(data as object), promoRedeemUrl: typedUrl });
      setUrlDone(true);
    } catch (err) {
      setError(explainFirebaseError(err));
    } finally {
      setSavingUrl(false);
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
          {/*
           * One line answers "do I have enough?", and everything else —
           * the codes, adding and removing them — waits behind it. Laid
           * out flat, the same controls read as a pile with no order to
           * them.
           */}
          <div className="promo-box">
            <button
              type="button"
              className="promo-summary"
              aria-expanded={expanded}
              disabled={empty}
              onClick={() => setOpen((v) => !v)}
            >
              <span>
                <b className="ad-num">{codesLabel(stock.total)}</b>
                <span className="promo-split" data-testid="promo-counts">
                  <span className="ad-num">{stock.zsl}</span> so ZSL číslom ·{" "}
                  <span className="ad-num">{stock.ww}</span> bez
                </span>
              </span>
              {!empty && (
                <svg
                  className={open ? "promo-chev open" : "promo-chev"}
                  width="14"
                  height="14"
                  viewBox="0 0 320 512"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M143 352.3L7 216.3c-9.4-9.4-9.4-24.6 0-33.9l22.6-22.6c9.4-9.4 24.6-9.4 33.9 0l96.4 96.4 96.4-96.4c9.4-9.4 24.6-9.4 33.9 0l22.6 22.6c9.4 9.4 9.4 24.6 0 33.9l-136 136c-9.2 9.4-24.4 9.4-33.8 0z"
                  />
                </svg>
              )}
            </button>

            {expanded && (
              <div className="promo-detail">
                <div className="promo-toolbar">
                  {children}
                  {!empty &&
                    (confirmWipe ? (
                    <span className="promo-wipe" data-testid="promo-wipe-confirm">
                      <span>Zmazať všetkých {stock.total}? Vrátiť sa to nedá.</span>
                      <button
                        type="button"
                        className="ad-btn sm danger"
                        disabled={removing !== null}
                        onClick={() => void removeAll()}
                      >
                        {removing === -1 ? "Mažem…" : "Áno, zmazať"}
                      </button>
                      <button
                        type="button"
                        className="ad-btn sm ghost"
                        disabled={removing !== null}
                        onClick={() => setConfirmWipe(false)}
                      >
                        Zrušiť
                      </button>
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ad-btn sm ghost danger"
                        onClick={() => setConfirmWipe(true)}
                      >
                        Zmazať všetky
                      </button>
                      <span className="ad-hint promo-toolbar-note">
                        × pri kóde zmaže jeden
                      </span>
                    </>
                    ))}
                </div>

                {!empty && (
                  <ul className="promo-list" data-testid="promo-list">
                    {all.map((entry, i) => (
                      <li key={i}>
                        <code className="ad-num">
                          {String(entry?.Code ?? "")}
                        </code>
                        <span>
                          {KIND_LABEL[String(entry?.Promo_name ?? "")] ??
                            String(entry?.Promo_name ?? "")}
                        </span>
                        <button
                          type="button"
                          className="promo-del"
                          aria-label={`Zmazať kód ${String(entry?.Code ?? "")}`}
                          disabled={removing !== null}
                          onClick={() => void removeAt(i)}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {warning && (
            <p className="ad-msg-err" role="status" data-testid="promo-warning">
              {warning}
            </p>
          )}

          {/* Where the codes are spent. One URL used to be written into both
              mail templates; with a second resort live that sent Jasná's
              clubs to Bachledka's shop. */}
          <div className="ad-field">
            <label htmlFor="promo-redeem-url">Adresa na uplatnenie</label>
            <div className="promo-url-row">
              <input
                id="promo-redeem-url"
                className="ad-input"
                type="url"
                value={url}
                placeholder="https://..."
                disabled={savingUrl}
                aria-invalid={badUrl}
                aria-describedby="promo-redeem-url-hint"
                onChange={(e) => {
                  setUrl(e.target.value);
                  setUrlDone(false);
                }}
              />
              <button
                type="button"
                className="ad-btn sm"
                disabled={savingUrl || badUrl || !urlChanged}
                onClick={() => void saveUrl()}
              >
                {savingUrl ? "Ukladám…" : "Uložiť"}
              </button>
            </div>
            <p
              id="promo-redeem-url-hint"
              className={badUrl || redeemWarning ? "ad-msg-err" : "ad-hint"}
              data-testid="promo-url-hint"
            >
              {badUrl
                ? "Zadajte celú adresu aj s https://."
                : redeemWarning ??
                  "V e-maile s kódom sa ukáže ako odkaz „Link na stránku“."}
            </p>
            {urlDone && (
              <p className="ad-msg-ok" role="status">
                Adresa je uložená.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default PromoCodeStock;
