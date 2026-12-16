import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

// Small month calendar (Monday first) used for «Напомнить» in Запросы and «Срок» in «Кто даст».
// Dates are plain local days in YYYY-MM-DD.

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
function todayIso() { const t = new Date(); return iso(t.getFullYear(), t.getMonth(), t.getDate()); }
/** «15.12» */
export const shortDay = (v?: string | null) => (v ? `${v.slice(8, 10)}.${v.slice(5, 7)}` : '');

export function MiniCalendar({ value, onPick }: { value?: string | null; onPick: (day: string) => void }) {
  const start = value ? new Date(`${value}T00:00:00`) : new Date();
  const [ym, setYm] = useState({ y: start.getFullYear(), m: start.getMonth() });
  const today = todayIso();
  const first = new Date(ym.y, ym.m, 1);
  const lead = (first.getDay() + 6) % 7; // Monday = 0
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const shift = (n: number) => setYm(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });

  return (
    <div className="w-[224px] select-none rounded-xl border border-black/[0.08] bg-white p-2 shadow-[0_4px_16px_rgb(0_0_0_/_0.08)]" onClick={e => e.stopPropagation()}>
      <div className="mb-1 flex items-center justify-between px-1">
        <button type="button" onClick={() => shift(-1)} className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100" title="Предыдущий месяц"><ChevronLeft size={14} /></button>
        <span className="text-[12.5px] font-semibold text-zinc-800">{MONTHS[ym.m]} {ym.y}</span>
        <button type="button" onClick={() => shift(1)} className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100" title="Следующий месяц"><ChevronRight size={14} /></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map(w => <span key={w} className="py-0.5 text-[10px] font-medium text-zinc-400">{w}</span>)}
        {cells.map((d, i) => {
          if (d === null) return <span key={`e${i}`} />;
          const v = iso(ym.y, ym.m, d);
          const sel = v === value;
          const isToday = v === today;
          return (
            <button key={v} type="button" onClick={() => onPick(v)}
              className={`h-7 rounded-md text-[12px] tabular-nums transition-colors ${
                sel ? 'bg-zinc-900 font-semibold text-white'
                : isToday ? 'font-semibold text-accent-600 ring-1 ring-inset ring-zinc-300 hover:bg-zinc-100'
                : v < today ? 'text-zinc-300 hover:bg-zinc-100'
                : 'text-zinc-700 hover:bg-zinc-100'}`}>{d}</button>
          );
        })}
      </div>
    </div>
  );
}

/** A «Срок» button; a click opens the month calendar right under it. */
export function DateButton({ value, onPick, placeholder = 'Выбрать дату', className = '' }: {
  value?: string | null; onPick: (day: string) => void; placeholder?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <button type="button" onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
        className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium tabular-nums transition-colors ${
          open ? 'border-zinc-800 text-zinc-900' : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'}`}>
        <CalendarDays size={13} className="text-zinc-400" />{value ? shortDay(value) : placeholder}
      </button>
      {open && <div className="mt-1.5"><MiniCalendar value={value} onPick={d => { onPick(d); setOpen(false); }} /></div>}
    </div>
  );
}
