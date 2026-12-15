import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// The year shown in «Клиенты» and «Бухгалтерия». Every year starts from zero there;
// earlier years stay in the database and open with the arrows. The choice is shared
// by both sections and remembered in this browser (default: the current year).

const KEY = 'view_year';
// The calendar year in which the choice was made. When a new year begins the choice
// is dropped, so on 1 January both sections start from zero by themselves.
const KEY_SAVED_IN = 'view_year_saved_in';
const EVENT = 'view-year-change';
export const currentYear = () => new Date().getFullYear();

function readYear(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    const savedIn = Number(localStorage.getItem(KEY_SAVED_IN));
    if (savedIn !== currentYear()) return currentYear();
    return v >= 2000 && v <= currentYear() ? v : currentYear();
  } catch {
    return currentYear();
  }
}

export function useViewYear(): [number, (y: number) => void] {
  const [year, setYearState] = useState(readYear);
  useEffect(() => {
    const sync = () => setYearState(readYear());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const setYear = (y: number) => {
    try { localStorage.setItem(KEY, String(y)); localStorage.setItem(KEY_SAVED_IN, String(currentYear())); } catch { /* storage unavailable */ }
    setYearState(y);
    window.dispatchEvent(new Event(EVENT));
  };
  return [year, setYear];
}

/** Year of a date string (ISO). */
export const yearOf = (d: string | null | undefined) => (d ? Number(d.slice(0, 4)) : NaN);

/** «‹ 2026 ›» — from the earliest year with data up to the current year. */
export function YearPicker({ year, onChange, firstYear }: { year: number; onChange: (y: number) => void; firstYear?: number }) {
  const last = currentYear();
  const first = Math.min(firstYear && firstYear > 1999 ? firstYear : last, last, year);
  const isCurrent = year === last;
  return (
    <div className="inline-flex items-center gap-0.5 rounded-xl border border-zinc-200 bg-white px-1 py-0.5" title="Год: каждый год считается с нуля, прошлые годы — стрелкой влево">
      <button onClick={() => onChange(year - 1)} disabled={year <= first}
        className="p-1 rounded-lg text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"><ChevronLeft size={15} /></button>
      <span className="min-w-[44px] text-center text-sm font-bold tabular-nums text-zinc-900">{year}</span>
      <button onClick={() => onChange(year + 1)} disabled={year >= last}
        className="p-1 rounded-lg text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"><ChevronRight size={15} /></button>
      {!isCurrent && (
        <button onClick={() => onChange(last)} className="ml-1 px-2 py-0.5 rounded-lg bg-zinc-900 text-white text-[11px] font-semibold">Текущий</button>
      )}
    </div>
  );
}
