import { doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../services/FirebaseService";
import { promoSendingOn } from "../services/promoCodes";

interface PromoCode {
  id: string;
  code: string;
  Promo_name: string;
}

/**
 * The codes a booking is owed: one per training ticket ordered.
 *
 * `tickets` used to be missing entirely. The function took the filtered pile
 * and returned `[filteredPromoCodes[0]]` — one code, always — under a comment
 * that said "ensure the array size matches the tickets variable". A club
 * ordering three tickets was mailed one code and had to ask the resort for
 * the rest.
 *
 * Fewer codes than tickets means the resort has run out: what is left is
 * handed over rather than nothing, and the admin screen warns about a pile
 * running low before it gets there.
 */
export const fetchPromoCodes = async (
  selectedResort: string | null,
  ZSL_code: string,
  tickets: number
): Promise<PromoCode[]> => {
  if (!selectedResort) {
    console.error("Selected resort is null.");
    return [];
  }

  try {
    console.log("Fetching promo codes for resort:", selectedResort); // Debugging log
    const resortDoc = await getDoc(doc(db, "resorts", selectedResort));
    if (resortDoc.exists()) {
      const data = resortDoc.data();

      // The resort's own switch, checked here rather than at the two call
      // sites: this already reads the document, so the answer is current
      // even for a club that opened the calendar hours ago.
      if (!promoSendingOn(data)) return [];

      const promoCodesData = (data.promocodes ?? []).map(
        (promo: any, index: number) => ({
          id: index.toString(),
          code: promo.Code,
          Promo_name: promo.Promo_name,
        })
      );
      console.log("Fetched promo codes:", promoCodesData); // Debugging log
      console.log("ZSL code:", ZSL_code);

      const filteredPromoCodes = promoCodesData.filter((promo: PromoCode) =>
        ZSL_code
          ? promo.Promo_name === "trening_ZSL"
          : promo.Promo_name === "trening_WW"
      );

      const wanted = Math.max(0, Math.floor(tickets));
      if (filteredPromoCodes.length < wanted) {
        console.error(
          `Promokódov je menej, než si klub objednal lístkov: ` +
            `${filteredPromoCodes.length} z ${wanted}.`
        );
      }
      return filteredPromoCodes.slice(0, wanted);
    } else {
      console.log("No such document!");
      return [];
    }
  } catch (error) {
    console.error("Chyba napájania kolekcie promocodes: ", error);
    return [];
  }
};

export const deletePromoCodes = async (
  selectedResort: string | null,
  promoCodes: PromoCode[]
) => {
  if (!selectedResort) {
    console.error("Selected resort is null.");
    return;
  }

  try {
    const resortDocRef = doc(db, "resorts", selectedResort);
    const resortDoc = await getDoc(resortDocRef);
    if (resortDoc.exists()) {
      const data = resortDoc.data();
      const updatedPromoCodes = data.promocodes.filter(
        (promo: any) => !promoCodes.some((code) => code.code === promo.Code)
      );
      await updateDoc(resortDocRef, { promocodes: updatedPromoCodes });
      console.log("Deleted promo codes:", promoCodes);
    }
  } catch (error) {
    console.error("Error deleting promo codes: ", error);
  }
};
