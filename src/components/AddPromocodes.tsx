import React, { useRef, useState } from "react";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { strFromU8, unzipSync } from "fflate";
import { db } from "../services/FirebaseService";
import {
  csvRows,
  importCodes,
  sharedStrings,
  sheetRows,
  type ImportReport,
  type ImportRow,
  type StoredPromoCode,
} from "../services/promoCodes";

const NO_FILE = "Žiadny súbor";

interface AddPromocodesProps {
  selectedResort: string | null;
  onUpdate: () => void;
}

/**
 * Loading a resort's promo codes from a file.
 *
 * Takes the ticketing system's export as it comes — an `.xlsx` of fifteen
 * columns — as well as the `.csv` this screen used to insist on. The
 * administrator was converting every export by hand, and a conversion is a
 * step at which a column can quietly move.
 *
 * Only the Code column is kept, with the kind read off the code. What goes
 * into the resort document is the code exactly as the file spells it,
 * `ZSL_trening_HHZG6D`, because that is the string the club is e-mailed and
 * types into the shop. See `promoImport.ts`.
 */
const AddPromocodes: React.FC<AddPromocodesProps> = ({
  selectedResort,
  onUpdate,
}) => {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [fileName, setFileName] = useState<string>(NO_FILE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const clear = () => {
    setRows([]);
    setReport(null);
    setFileName(NO_FILE);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  /**
   * One sheet out of a workbook.
   *
   * By name where the workbook says which one it is, else the first that
   * exists: an export is one sheet, but "Sheet1" is not a name anything
   * guarantees.
   */
  const workbookRows = (buffer: ArrayBuffer): ImportRow[] => {
    const files = unzipSync(new Uint8Array(buffer));
    const names = Object.keys(files);
    const shared = files["xl/sharedStrings.xml"]
      ? sharedStrings(strFromU8(files["xl/sharedStrings.xml"]))
      : [];
    const sheet =
      names.find((n) => n === "xl/worksheets/sheet1.xml") ??
      names.find((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n));
    if (!sheet) return [];
    return sheetRows(strFromU8(files[sheet]), shared);
  };

  const handleFileUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setError(null);
    setDone(null);
    const file = event.target.files?.[0];
    if (!file) return;

    // By extension, not by `file.type`: Windows hands over an empty type for
    // a .csv often enough, and the old check on `text/csv` refused the very
    // files it was written for.
    const name = file.name.toLowerCase();
    const isCsv = name.endsWith(".csv");
    const isXlsx = name.endsWith(".xlsx");
    if (!isCsv && !isXlsx) {
      setError("Vyberte súbor .xlsx alebo .csv.");
      event.target.value = "";
      return;
    }

    setFileName(file.name);
    try {
      const parsed = isXlsx
        ? workbookRows(await file.arrayBuffer())
        : csvRows(await file.text());
      setRows(parsed);
      setReport(importCodes(parsed));
    } catch (err) {
      console.error("Súbor s promokódmi sa nepodarilo prečítať: ", err);
      setRows([]);
      setReport(null);
      setError("Súbor sa nepodarilo prečítať. Je to export zo systému?");
    }
  };

  const handleAddPromoCodes = async () => {
    setError(null);
    setDone(null);
    if (!selectedResort) {
      setError("Najprv vyberte stredisko.");
      return;
    }
    if (!report || report.codes.length === 0) {
      setError("Najprv vyberte súbor s kódmi.");
      return;
    }

    setLoading(true);
    try {
      const resortDocRef = doc(db, "resorts", selectedResort);
      const resortDoc = await getDoc(resortDocRef);
      if (!resortDoc.exists()) {
        setError("Stredisko neexistuje.");
        return;
      }

      // Read against the pile as it is now, not as it was when the file was
      // chosen: the same export uploaded twice would otherwise hand one code
      // to two clubs.
      const existing = (resortDoc.data().promocodes ?? []) as StoredPromoCode[];
      const fresh = importCodes(
        rows,
        existing.map((c) => String(c?.Code ?? ""))
      );
      if (fresh.codes.length === 0) {
        setDone("Nič nepribudlo — tieto kódy už stredisko má.");
        clear();
        return;
      }

      await updateDoc(resortDocRef, {
        promocodes: [...existing, ...fresh.codes],
      });
      setDone(
        `Pridané promokódy: ${fresh.codes.length}.` +
          (fresh.known > 0 ? ` Už uložených: ${fresh.known}.` : "")
      );
      clear();
      onUpdate();
    } catch (err) {
      console.error("Chyba pri pridávaní promo kódov: ", err);
      setError("Promokódy sa nepodarilo pridať.");
    } finally {
      setLoading(false);
    }
  };

  /** What the file turned out to hold, in one line. */
  const summary = (r: ImportReport): string => {
    const left: string[] = [];
    if (r.blank) left.push(`${r.blank} bez kódu`);
    if (r.unknownKind) left.push(`${r.unknownKind} s nerozpoznaným druhom`);
    if (r.duplicate) left.push(`${r.duplicate} duplicitných`);
    const kinds: string[] = [];
    if (r.zsl) kinds.push(`${r.zsl} so ZSL číslom`);
    if (r.ww) kinds.push(`${r.ww} bez`);
    return (
      (kinds.length ? kinds.join(", ") : "nič na pridanie") +
      (left.length ? ` · vynechané: ${left.join(", ")}` : "")
    );
  };

  return (
    <span className="promo-upload">
      {/* A button, not a box: it sits in the toolbar above the list, where
          a dashed drop-zone and a second button would be two more things
          to read. The chosen file and the confirm only appear once there
          is something to add. */}
      <label className="ad-btn sm ghost">
        {report ? "Iný súbor" : "Pridať zo súboru"}
        <input
          type="file"
          className="ad-file-input"
          accept=".xlsx,.csv"
          onChange={handleFileUpload}
          ref={fileInputRef}
        />
      </label>

      {/* Said before the file is chosen, not after it is refused: the export
          has fifteen columns and only one of them is read, so an admin who
          has trimmed or renamed it needs to know which one that is. */}
      {!report && !error && (
        <span className="ad-hint promo-upload-note">
          Export zo systému (.xlsx) alebo .csv. Musí mať stĺpec{" "}
          <b>Code</b> — kódy v tvare <code>ZSL_trening_HHZG6D</code>. Ostatné
          stĺpce sa neukladajú.
        </span>
      )}

      {report && (
        <>
          <span className="promo-upload-file" title={fileName}>
            {fileName}
          </span>
          <button
            type="button"
            className="ad-btn sm"
            onClick={handleAddPromoCodes}
            disabled={loading || report.codes.length === 0}
          >
            {loading ? "Pridávam…" : `Pridať ${report.codes.length}`}
          </button>
          <span className="ad-hint promo-upload-note" data-testid="promo-file-summary">
            {report.problem ?? summary(report)}
          </span>
        </>
      )}

      {error && (
        <span className="ad-msg-err" role="alert">
          {error}
        </span>
      )}
      {done && (
        <span className="ad-msg-ok" role="status">
          {done}
        </span>
      )}
    </span>
  );
};

export default AddPromocodes;
