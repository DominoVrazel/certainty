import React, { useRef, useState } from "react";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../services/FirebaseService";

interface AddPromoCodesProps {
  selectedResort: string | null;
  onUpdate: () => void;
}

const NO_FILE = "Žiadny súbor";

function csvToJson(csvString: string): any[] {
  try {
    const rows = csvString.trim().split("\n");
    const headers = rows[0].split(",").map((header) => header.trim());

    const jsonData = rows.slice(1).map((row) => {
      const values = row.split(",").map((value) => value.trim());
      let obj: { [key: string]: string | null } = {};
      headers.forEach((header, index) => {
        obj[header] = values[index] || null;
      });
      return obj;
    });

    return jsonData;
  } catch (error) {
    console.error("Error converting CSV to JSON:", error);
    return [];
  }
}

/**
 * Ticket promo codes from a CSV, as one field of the "Logo a promokódy"
 * panel: the parent owns the panel, this renders the label, the upload box
 * and its button. The codes are appended to the resort's `promocodes` array.
 */
const AddPromocodes: React.FC<AddPromoCodesProps> = ({
  selectedResort,
  onUpdate,
}) => {
  const [csvData, setCsvData] = useState<any[]>([]);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState<string>(NO_FILE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setError(null);
    setDone(null);
    const file = event.target.files?.[0];
    if (file) {
      if (file.type !== "text/csv") {
        setError("Neplatný formát súboru. Vyberte CSV súbor.");
        event.target.value = "";
        return;
      }
      setCsvFile(file);
      setFileName(file.name);

      const reader = new FileReader();
      reader.onload = (e) => {
        const csvString = e.target?.result as string;
        const jsonData = csvToJson(csvString);
        setCsvData(jsonData);
      };
      reader.readAsText(file);
    }
  };

  const handleAddPromoCodes = async () => {
    setError(null);
    setDone(null);
    if (!selectedResort) {
      setError("Najprv vyberte stredisko.");
      return;
    }
    if (!csvFile) {
      setError("Najprv vyberte CSV súbor.");
      return;
    }

    setLoading(true);
    try {
      const resortDocRef = doc(db, "resorts", selectedResort);
      const resortDoc = await getDoc(resortDocRef);
      if (resortDoc.exists()) {
        const data = resortDoc.data();
        const existingPromoCodes = data.promocodes || [];
        const updatedPromoCodes = [...existingPromoCodes, ...csvData];
        await updateDoc(resortDocRef, { promocodes: updatedPromoCodes });
        setDone(`Pridané promokódy: ${csvData.length}.`);
        setCsvFile(null);
        setCsvData([]);
        setFileName(NO_FILE);
        if (fileInputRef.current) fileInputRef.current.value = "";
        onUpdate();
      } else {
        setError("Stredisko neexistuje.");
      }
    } catch (err) {
      console.error("Chyba pri pridávaní promo kódov: ", err);
      setError("Promokódy sa nepodarilo pridať.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <span className="promo-upload">
      {/* A button, not a box: it sits in the toolbar above the list, where
          a dashed drop-zone and a second button would be two more things
          to read. The chosen file and the confirm only appear once there
          is something to add. */}
      <label className="ad-btn sm ghost">
        {csvFile ? "Iný súbor" : "Pridať z CSV"}
        <input
          type="file"
          className="ad-file-input"
          accept=".csv"
          onChange={handleFileUpload}
          ref={fileInputRef}
        />
      </label>

      {csvFile && (
        <>
          <span className="promo-upload-file" title={fileName}>
            {fileName}
          </span>
          <button
            type="button"
            className="ad-btn sm"
            onClick={handleAddPromoCodes}
            disabled={loading}
          >
            {loading ? "Pridávam…" : `Pridať ${csvData.length}`}
          </button>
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
