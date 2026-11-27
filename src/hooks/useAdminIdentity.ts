import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../services/FirebaseService";
import { identityFrom, NOBODY, type AdminIdentity } from "../services/roles";

/**
 * The signed-in person's administrative role.
 *
 * Two sources, in this order, and the order is the point:
 *
 *   1. localStorage, which login already fills, so the screen can render the
 *      right shape immediately instead of flickering through "no resort" on
 *      every reload;
 *   2. the user's own document, read once the Auth token exists, which is the
 *      answer that counts.
 *
 * The first is a hint and nothing more — anybody can type into their own
 * localStorage. Nothing here is a security boundary: a resort administrator
 * who edits those keys gets a screen offering buttons that `firestore.rules`
 * then refuses. The rules are the enforcement; this hook decides what is
 * worth showing.
 *
 * It follows the Auth session rather than reading it once, because the admin
 * screen is gated on what it returns: signing out has to take that screen away
 * in the same moment, not at the next reload.
 */
export function useAdminIdentity(): { who: AdminIdentity; loading: boolean } {
  const [who, setWho] = useState<AdminIdentity>(() =>
    identityFrom({
      isAdmin: localStorage.getItem("userAdmin") === "true",
      isSuperAdmin: localStorage.getItem("userSuperAdmin") === "true",
      resortId: localStorage.getItem("userResortId") ?? undefined,
    })
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (!cancelled) {
          setWho(NOBODY);
          setLoading(false);
        }
        return;
      }
      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        const next = identityFrom(snap.data());
        if (cancelled) return;
        setWho(next);
        // Keep the hint honest, so the next reload starts from the truth.
        localStorage.setItem("userAdmin", String(next.isAdmin));
        localStorage.setItem("userSuperAdmin", String(next.isSuperAdmin));
        if (next.resortId) localStorage.setItem("userResortId", next.resortId);
        else localStorage.removeItem("userResortId");
      } catch (error) {
        // Leaving the localStorage hint in place is the safe failure: the
        // rules decide every write anyway, and a resort administrator whose
        // profile read times out should still see their own screen.
        console.error("Rolu používateľa sa nepodarilo načítať: ", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return { who, loading };
}
