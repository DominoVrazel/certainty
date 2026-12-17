import React, { useEffect, useRef, useState } from "react";
import {
  composePhone,
  examplePhone,
  PHONE_COUNTRIES,
  splitPhone,
  type CountryCode,
} from "../services/phone";
import "./PhoneField.css";

interface PhoneFieldProps {
  /** The stored number, E.164 ("+48501234567"), or "" for none. */
  value: string;
  /** Called with the number as it would be stored. */
  onChange: (value: string) => void;
  id?: string;
  name?: string;
  /** Red border, and `aria-invalid` on the number. */
  invalid?: boolean;
  /** The id of the message that says what is wrong. */
  describedBy?: string;
}

const byCode = new Map(PHONE_COUNTRIES.map((c) => [c.code, c]));

/**
 * The country from a picker, the number beside it.
 *
 * The picker is a native `<select>` — on a phone that is the system's own
 * wheel or list, searchable by typing on a desktop — laid invisibly over a
 * box that shows only "SK +421". A select shows its chosen option's whole
 * label, and "Slovensko (+421)" in a 110 px box would be cut in half.
 *
 * The parent keeps one string, as stored. This keeps the country apart
 * because +1 (and a few other codes) belongs to more than one, and a number
 * still being typed cannot say which.
 */
const PhoneField: React.FC<PhoneFieldProps> = ({
  value,
  onChange,
  id,
  name,
  invalid,
  describedBy,
}) => {
  const [country, setCountry] = useState<CountryCode>(() => splitPhone(value).country);
  const [national, setNational] = useState(() => splitPhone(value).national);
  const emitted = useRef(value);

  // A value that arrives from outside (Nastavenia účtu loads the account
  // after the first render) is taken apart again; our own echo is not.
  useEffect(() => {
    if (value === emitted.current) return;
    const parts = splitPhone(value);
    setCountry(parts.country);
    setNational(parts.national);
    emitted.current = value;
  }, [value]);

  const emit = (c: CountryCode, typed: string) => {
    const next = composePhone(c, typed);
    emitted.current = next;
    onChange(next);
  };

  const onNumber = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Digits and the marks people group them with; a letter never belongs
    // in a phone number, so it is not taken in at all.
    const typed = e.target.value.replace(/[^\d\s+()./-]/g, "");
    // A number pasted with its own country code moves the picker with it.
    if (/^\s*(\+|00)/.test(typed)) {
      const parts = splitPhone(typed);
      if (parts.national) {
        setCountry(parts.country);
        setNational(parts.national);
        emit(parts.country, parts.national);
        return;
      }
    }
    setNational(typed);
    emit(country, typed);
  };

  const onCountry = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value as CountryCode;
    setCountry(next);
    emit(next, national);
  };

  const current = byCode.get(country);

  return (
    <div className={invalid ? "ph-field field-invalid" : "ph-field"}>
      <div className="ph-prefix">
        <span className="ph-prefix-text" aria-hidden="true">
          <b>{country}</b> +{current?.dial}
        </span>
        <i className="fas fa-chevron-down ph-caret" aria-hidden="true"></i>
        <select
          className="ph-select"
          aria-label="Predvoľba krajiny"
          value={country}
          onChange={onCountry}
        >
          {PHONE_COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} (+{c.dial})
            </option>
          ))}
        </select>
      </div>
      <input
        className="ph-number"
        type="tel"
        id={id}
        name={name}
        autoComplete="tel-national"
        inputMode="tel"
        placeholder={examplePhone(country)}
        value={national}
        onChange={onNumber}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
    </div>
  );
};

export default PhoneField;
