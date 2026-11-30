import React, { useState, useRef } from "react";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { doc, updateDoc } from "firebase/firestore";
import { db, storage } from "../services/FirebaseService";

interface ImageUploadProps {
  selectedResort: string | null;
  onImageUpload: (file: File) => void;
}

const NO_FILE = "Žiadny súbor";

/**
 * The resort's logo, as one field of the "Logo a promokódy" panel: the parent
 * owns the panel, this renders the label, the upload box and its button.
 */
const ImageUpload: React.FC<ImageUploadProps> = ({
  selectedResort,
  onImageUpload,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string>(NO_FILE);

  const handleFileUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setError(null);
    setDone(null);
    const file = event.target.files?.[0];
    if (file) {
      if (!file.type.startsWith("image/")) {
        setError("Neplatný formát súboru. Vyberte obrázok.");
        event.target.value = "";
        return;
      }
      setSelectedFile(file);
      setFileName(file.name);
    }
  };

  const handleAddImages = async () => {
    setError(null);
    setDone(null);
    if (!selectedResort) {
      setError("Najprv vyberte stredisko.");
      return;
    }
    if (!selectedFile) {
      setError("Najprv vyberte obrázok.");
      return;
    }

    setLoading(true);
    try {
      const sanitizedResortName = selectedResort.replace(/[^a-zA-Z0-9]/g, "_");
      const storageRef = ref(
        storage,
        `resorts/${sanitizedResortName}/logo/${selectedFile.name}`
      );
      await uploadBytes(storageRef, selectedFile);

      // The address goes on the resort document, so loading the site needs
      // no Storage API call at all: the browser fetches the picture as an
      // ordinary <img>. Two SDK calls per resort used to run on every page
      // load — `listAll` then `getDownloadURL` — and those are the ones a
      // blocker or a filtering network stops.
      const logoUrl = await getDownloadURL(storageRef);
      await updateDoc(doc(db, "resorts", selectedResort), { logoUrl });

      setDone("Logo je nahraté.");
      onImageUpload(selectedFile);
      setSelectedFile(null);
      setFileName(NO_FILE);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      console.error("Chyba pri ukladaní obrázka: ", err);
      setError("Logo sa nepodarilo nahrať.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ad-field">
      <span>Logo strediska</span>
      <div className="ad-upload">
        <span className="file">{fileName}</span>
        <label className="ad-btn sm ghost">
          Vybrať obrázok
          <input
            type="file"
            className="ad-file-input"
            accept="image/*"
            onChange={handleFileUpload}
            ref={fileInputRef}
          />
        </label>
      </div>
      {error && (
        <p className="ad-msg-err" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="ad-msg-ok" role="status">
          {done}
        </p>
      )}
      <div className="ad-row">
        <button
          type="button"
          className="ad-btn sm"
          onClick={handleAddImages}
          disabled={loading}
        >
          {loading ? "Nahrávam…" : "Nahrať logo"}
        </button>
      </div>
    </div>
  );
};

export default ImageUpload;
