import React, { useEffect, useMemo, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../../services/FirebaseService";
import type { Training } from "../../services/trainings";
import "./MonthlyReport.css";

interface MonthlyReportProps {
  /**
   * Optional: the report loads the resort list itself and defaults to the
   * first, so it does not depend on a selection made elsewhere on the page.
   */
  resortId?: string;
}

interface ClubRow {
  club: string;
  trainings: number;
  /** Days of the month (1-based) on which the club had a training. */
  days: Set<number>;
}

/** Slovak plural: one, two to four, five and up (and zero). */
const plural = (n: number, one: string, few: string, many: string) =>
  n === 1 ? one : n >= 2 && n <= 4 ? few : many;


/** The day numbers the axis always labels, a week apart. */
const AXIS_DAYS = [1, 8, 15, 22, 29];

const MONTHS = [
  "Január", "Február", "Marec", "Apríl", "Máj", "Jún",
  "Júl", "August", "September", "Október", "November", "December",
];

/**
 * How many clubs trained in a month, and how often.
 *
 * It used to carry racers and coaches per club as well. The resort does not
 * read those here — what it wants from this screen is who trained and how
 * much — and the numbers themselves are on every training document, so a
 * report that needs them again can count them in three lines.
 *
 * Drawn as one row of day squares per club: dark for a day already trained,
 * light for one still only booked, grey for a day without a training.
 *
 * One indexed query over (resortId, date) for the month — a few hundred
 * documents — and the rest is a reduce. It reads the same `trainings`
 * collection as the calendar, including everything migrated from the old
 * model, which is why the migration rewrote history into this shape rather
 * than leaving it in the old one.
 */
const MonthlyReport: React.FC<MonthlyReportProps> = ({ resortId }) => {
  const now = new Date();
  const [ownResortId, setOwnResortId] = useState<string | null>(
    resortId ?? null
  );
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (resortId) {
      setOwnResortId(resortId);
      return;
    }
    const loadResorts = async () => {
      try {
        const snap = await getDocs(collection(db, "resorts"));
        setOwnResortId((current) => current ?? snap.docs[0]?.id ?? null);
      } catch (err) {
        console.error("Error loading resorts for report: ", err);
      }
    };
    loadResorts();
  }, [resortId]);

  useEffect(() => {
    if (!ownResortId) return;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const from = `${year}-${String(month + 1).padStart(2, "0")}-01`;
        const lastDay = new Date(year, month + 1, 0).getDate();
        const to = `${year}-${String(month + 1).padStart(2, "0")}-${lastDay}`;

        const snap = await getDocs(
          query(
            collection(db, "trainings"),
            where("resortId", "==", ownResortId),
            where("date", ">=", from),
            where("date", "<=", to)
          )
        );
        setTrainings(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as Training))
        );
      } catch (err) {
        console.error("Error loading report: ", err);
        setError("Report sa nepodarilo načítať.");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [ownResortId, year, month]);

  const monthKey = year * 12 + month;
  const nowKey = now.getFullYear() * 12 + now.getMonth();
  const when: "past" | "current" | "future" =
    monthKey < nowKey ? "past" : monthKey > nowKey ? "future" : "current";
  const todayDay = when === "current" ? now.getDate() : null;
  const dayCount = new Date(year, month + 1, 0).getDate();

  const { rows, totals } = useMemo(() => {
    const byClub = new Map<string, ClubRow>();

    for (const t of trainings) {
      const day = Number(t.date?.slice(8, 10));
      for (const p of Object.values(t.participants ?? {})) {
        const club = p.sportClub || "(bez klubu)";
        const row: ClubRow = byClub.get(club) ?? {
          club,
          trainings: 0,
          days: new Set<number>(),
        };

        row.trainings += 1;
        if (day >= 1 && day <= 31) row.days.add(day);
        byClub.set(club, row);
      }
    }

    // Busiest club first, which is the only number on the row.
    const rows = [...byClub.values()].sort((a, b) => b.trainings - a.trainings);
    return {
      rows,
      totals: { sessions: trainings.length, clubs: rows.length },
    };
  }, [trainings]);

  // One year ahead, so next season's bookings can be read before it starts.
  const years = Array.from({ length: 6 }, (_, i) => now.getFullYear() + 1 - i);

  // Today's date is labelled too; a fixed label right next to it would
  // collide with it, so that one gives way.
  const axisDays = AXIS_DAYS.filter(
    (d) => d <= dayCount && (todayDay === null || Math.abs(d - todayDay) > 1)
  );
  if (todayDay !== null && !axisDays.includes(todayDay)) axisDays.push(todayDay);
  axisDays.sort((a, b) => a - b);

  const daysStyle = {
    gridTemplateColumns: `repeat(${dayCount}, minmax(0, 1fr))`,
  };
  const dayNumbers = Array.from({ length: dayCount }, (_, i) => i + 1);

  // Booked or free, whatever side of today a day is on.
  const suffix = " · každý štvorček je jeden deň";

  return (
    <div className="ad-panel">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Mesačný report</h2>
          <p className="ad-panel-sub">
            {MONTHS[month]} {year}
            {suffix}
          </p>
        </div>
        <div className="ad-row">
          <select
            className="ad-select"
            style={{ width: 140 }}
            aria-label="Mesiac"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {MONTHS.map((name, idx) => (
              <option key={name} value={idx}>
                {name}
              </option>
            ))}
          </select>
          <select
            className="ad-select"
            style={{ width: 96 }}
            aria-label="Rok"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="ad-panel-body">
          <p className="ad-msg-err" role="alert">
            {error}
          </p>
        </div>
      )}
      {loading && <p className="ad-empty rep-empty">Načítavam…</p>}

      {!loading && !error && (
        <>
          <div className="rep-head" data-testid="report-summary">
            <span>
              <b>{totals.sessions}</b>{" "}
              {plural(totals.sessions, "tréning", "tréningy", "tréningov")}
            </span>
            <span>
              <b>{totals.clubs}</b>{" "}
              {plural(
                totals.clubs,
                "klub zúčastnený",
                "kluby zúčastnené",
                "klubov zúčastnených"
              )}
            </span>
          </div>

          {rows.length === 0 ? (
            <p className="ad-empty rep-empty">
              {when === "future"
                ? "Na tento mesiac zatiaľ nie je žiadna rezervácia."
                : "V tomto mesiaci neprebehol žiadny tréning."}
            </p>
          ) : (
            <>
              <div className="rep-wrap">
                <div className="rep-grid">
                  {/* The day axis stays in view while the clubs scroll under it. */}
                  <span className="rep-sticky" />
                  <div className="rep-axis rep-sticky" style={daysStyle} aria-hidden="true">
                    {axisDays.map((d) => (
                      <span
                        key={d}
                        className={d === todayDay ? "today" : undefined}
                        style={{ gridColumn: d }}
                      >
                        {d}
                      </span>
                    ))}
                  </div>
                  <span className="rep-sticky" />

                  {rows.map((r) => (
                    <React.Fragment key={r.club}>
                      <div className="rep-club" title={r.club}>
                        {r.club}
                      </div>
                      <div
                        className="rep-days"
                        style={daysStyle}
                        role="img"
                        aria-label={`${r.club}: ${r.trainings} ${plural(
                          r.trainings,
                          "tréning",
                          "tréningy",
                          "tréningov"
                        )}`}
                      >
                        {dayNumbers.map((d) => (
                          <span
                            key={d}
                            className={
                              r.days.has(d) ? "rep-day plan" : "rep-day"
                            }
                          />
                        ))}
                      </div>
                      <div className="rep-n">{r.trainings}</div>
                    </React.Fragment>
                  ))}
                </div>
              </div>

              <div className="rep-legend">
                {/* Booked or free, nothing else: whether a day is behind
                    or ahead of today is not something the report is for. */}
                <span>
                  <i className="rep-day plan" />
                  rezervované
                </span>
                <span>
                  <i className="rep-day" />
                  voľno
                </span>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default MonthlyReport;

