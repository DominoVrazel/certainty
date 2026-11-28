import React, { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../services/FirebaseService";
import { contactFrom, setContact, type ResortContact } from "../../services/resorts";
import { explainFirebaseError, readWithRetry } from "../../services/resilience";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Kontakt strediska" in Nastavenia strediska: the e-mail and phone the
 * resort's banner shows clubs. The resort's own administrator sets it, and so
 * can a superadministrator — `firestore.rules` lets whoever administers the
 * resort update its document.
 */
const ResortContactPanel: React.FC<{ resortId: string }> = ({ resortId }) => {
  const [saved, setSaved] = useState<ResortContact>({ email: "", phone: "" });
  const [form, setForm] = useState<ResortContact>({ email: "", phone: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMsg(null);
    readWithRetry(() => getDoc(doc(db, "resorts", resortId)))
      .then((snap) => {
        if (cancelled) return;
        const c = contactFrom(snap.exists() ? snap.data() : null);
        setSaved(c);
        setForm(c);
      })
      .catch((e) => !cancelled && setMsg({ ok: false, text: explainFirebaseError(e) }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [resortId]);

  const email = form.email.trim();
  const badEmail = email !== "" && !EMAIL.test(email);
  const changed = email !== saved.email || form.phone.trim() !== saved.phone;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (badEmail || !changed) return;
    setSaving(true);
    setMsg(null);
    try {
      const next = { email, phone: form.phone.trim() };
      await setContact(resortId, next);
      setSaved(next);
      setForm(next);
      setMsg({ ok: true, text: "Kontakt je uložený." });
    } catch (error) {
      setMsg({ ok: false, text: explainFirebaseError(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ad-panel" data-testid="resort-contact">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Kontakt strediska</h2>
          <p className="ad-panel-sub">Zobrazí sa klubom v hlavičke kalendára</p>
        </div>
      </div>
      <form className="ad-panel-body" onSubmit={save} noValidate>
        <label className="ad-field">
          <span>E-mail</span>
          <input
            className="ad-input"
            type="email"
            value={form.email}
            placeholder="napr. skola@stredisko.sk"
            disabled={loading || saving}
            aria-invalid={badEmail}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          {badEmail && <p className="ad-msg-err">Toto nie je platná e-mailová adresa.</p>}
        </label>
        <label className="ad-field">
          <span>Telefón</span>
          <input
            className="ad-input ad-num"
            type="tel"
            value={form.phone}
            placeholder="napr. +421 900 123 456"
            disabled={loading || saving}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <p className="ad-hint">Nevyplnené pole sa v hlavičke nezobrazí.</p>
        </label>
        {msg && (
          <p className={msg.ok ? "ad-msg-ok" : "ad-msg-err"} role={msg.ok ? "status" : "alert"}>
            {msg.text}
          </p>
        )}
        <div>
          <button
            type="submit"
            className="ad-btn"
            disabled={loading || saving || badEmail || !changed}
          >
            {saving ? "Ukladám…" : "Uložiť kontakt"}
          </button>
        </div>
      </form>
    </section>
  );
};

export default ResortContactPanel;
