import React, { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../services/FirebaseService";
import {
  contactFrom,
  notifyOnBooking,
  setContact,
  setNotificationEmail,
  setNotifyOnBooking,
  type ResortContact,
} from "../../services/resorts";
import { explainFirebaseError, readWithRetry } from "../../services/resilience";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Kontakt strediska" in Nastavenia strediska.
 *
 * Two addresses, and keeping them apart is the whole point of this panel.
 * `contact.email` is shown to clubs in the calendar's header; `email` is
 * where a new booking is announced. They look like one thing today, because
 * a resort that never set a contact falls back to the booking address in the
 * banner — so an administrator who changed the displayed one would
 * reasonably believe the post had moved with it. It had not: until now
 * nothing in the app could change `email` at all, it was written once when
 * the resort was created.
 *
 * The resort's own administrator may save both, and so may a
 * superadministrator — `firestore.rules` lets whoever administers the resort
 * update its document.
 */
const ResortContactPanel: React.FC<{ resortId: string }> = ({ resortId }) => {
  const [saved, setSaved] = useState<ResortContact>({ email: "", phone: "" });
  const [form, setForm] = useState<ResortContact>({ email: "", phone: "" });
  const [savedNotify, setSavedNotify] = useState("");
  const [notify, setNotify] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /**
   * Whether new bookings are announced at all, held here so the switch moves
   * under the finger rather than waiting for the write — the same as the
   * resort's other switches. A failed write puts it back.
   */
  const [notifyOn, setNotifyOn] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMsg(null);
    readWithRetry(() => getDoc(doc(db, "resorts", resortId)))
      .then((snap) => {
        if (cancelled) return;
        const data = snap.exists() ? snap.data() : null;
        const c = contactFrom(data);
        setSaved(c);
        setForm(c);
        const n = typeof data?.email === "string" ? data.email : "";
        setSavedNotify(n);
        setNotify(n);
        setNotifyOn(notifyOnBooking(data));
      })
      .catch((e) => !cancelled && setMsg({ ok: false, text: explainFirebaseError(e) }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [resortId]);

  const email = form.email.trim();
  const notifyEmail = notify.trim();
  const badEmail = email !== "" && !EMAIL.test(email);
  // The booking address has somewhere to be: an empty one means nobody is
  // told a training was booked.
  const badNotify = notifyEmail === "" || !EMAIL.test(notifyEmail);

  const contactChanged =
    email !== saved.email || form.phone.trim() !== saved.phone;
  const notifyChanged = notifyEmail !== savedNotify;
  const changed = contactChanged || notifyChanged;

  const toggleNotify = async (on: boolean) => {
    setMsg(null);
    setNotifyOn(on);
    setSaving(true);
    try {
      await setNotifyOnBooking(resortId, on);
    } catch (error) {
      setNotifyOn(!on);
      setMsg({ ok: false, text: explainFirebaseError(error) });
    } finally {
      setSaving(false);
    }
  };

  /**
   * Saved on leaving the field, like everything else on this screen.
   *
   * There used to be an "Uložiť kontakt" button, which made this the one
   * panel in the admin that had to be submitted — the switches and the
   * deadlines all save on the change. On leaving rather than on every
   * keystroke because these are addresses: typing one would otherwise write
   * `skola@bachl` on the way to `skola@bachledka.sk`, and each of those is a
   * real save that a club could be shown.
   *
   * Nothing is written while a field is invalid or unchanged; the hint under
   * it already says which.
   */
  const save = async () => {
    if (badEmail || badNotify || !changed) return;
    setSaving(true);
    setMsg(null);
    try {
      /*
       * Only what "changed" is measured against is updated, never the fields
       * themselves.
       *
       * Saving on leaving a field means a save can be in flight while the
       * next field is being typed into. Writing the saved value back into
       * the inputs then lands on top of those keystrokes — and disabling the
       * inputs for the moment of the write was worse: clicking into Telefón
       * saved the address, disabled the form, and the phone number being
       * typed went with it.
       */
      if (contactChanged) {
        const next = { email, phone: form.phone.trim() };
        await setContact(resortId, next);
        setSaved(next);
      }
      if (notifyChanged) {
        await setNotificationEmail(resortId, notifyEmail);
        setSavedNotify(notifyEmail);
      }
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
          <p className="ad-panel-sub">
            Pre kluby v hlavičke, a pre vás do schránky · ukladá sa hneď po zmene
          </p>
        </div>
      </div>
      <div className="ad-panel-body">
        {/* The hint is a description, not part of the field's name, so each
            label is explicit and the hint hangs off aria-describedby. Inside
            a wrapping <label> the hint's words join the accessible name —
            which is how "E-mail pre kluby" stopped being findable by it. */}
        <div className="ad-field">
          <label htmlFor="rc-club-email">E-mail pre kluby</label>
          <input
            id="rc-club-email"
            className="ad-input"
            type="email"
            value={form.email}
            placeholder="napr. skola@stredisko.sk"
            disabled={loading}
            aria-invalid={badEmail}
            aria-describedby="rc-club-email-hint"
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            onBlur={() => void save()}
          />
          <p id="rc-club-email-hint" className={badEmail ? "ad-msg-err" : "ad-hint"}>
            {badEmail
              ? "Toto nie je platná e-mailová adresa."
              : "Zobrazí sa klubom v hlavičke kalendára."}
          </p>
        </div>
        <div className="ad-field">
          <label htmlFor="rc-phone">Telefón</label>
          <input
            id="rc-phone"
            className="ad-input ad-num"
            type="tel"
            value={form.phone}
            placeholder="napr. +421 900 123 456"
            disabled={loading}
            aria-describedby="rc-phone-hint"
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            onBlur={() => void save()}
          />
          <p id="rc-phone-hint" className="ad-hint">
            Nevyplnené pole sa v hlavičke nezobrazí.
          </p>
        </div>
        <div className="ad-field">
          <label htmlFor="rc-booking-email">E-mail administrátora</label>
          <input
            id="rc-booking-email"
            className="ad-input"
            type="email"
            value={notify}
            placeholder="napr. rezervacie@stredisko.sk"
            disabled={loading}
            aria-invalid={badNotify}
            aria-describedby="rc-booking-email-hint"
            onChange={(e) => setNotify(e.target.value)}
            onBlur={() => void save()}
          />
          <p
            id="rc-booking-email-hint"
            className={badNotify ? "ad-msg-err" : "ad-hint"}
          >
            {badNotify
              ? notifyEmail === ""
                ? "Bez adresy sa o novej rezervácii nedozviete."
                : "Toto nie je platná e-mailová adresa."
              : "Sem budú chodiť upozornenia na nové rezervácie. Klubom sa nezobrazuje."}
          </p>
        </div>
        {/* Under the address it governs, and saved on the click rather than
            with the form: it is a setting, not a field being edited. */}
        <label className="ad-switch" htmlFor="rc-notify-on">
          <input
            id="rc-notify-on"
            type="checkbox"
            checked={notifyOn}
            disabled={loading || saving}
            onChange={(e) => void toggleNotify(e.target.checked)}
          />
          <span>
            <b>Posielať upozornenia na nové rezervácie</b>
            <span className="ad-hint" style={{ display: "block", marginTop: 4 }}>
              {notifyOn
                ? "O každej novej rezervácii príde e-mail na adresu vyššie."
                : "Upozornenia sa neposielajú. Rezervácie uvidíte v kalendári a v prehľade."}
            </span>
          </span>
        </label>
        {msg && (
          <p className={msg.ok ? "ad-msg-ok" : "ad-msg-err"} role={msg.ok ? "status" : "alert"}>
            {msg.text}
          </p>
        )}
      </div>
    </section>
  );
};

export default ResortContactPanel;
