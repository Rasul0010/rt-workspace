/** One ring: what is done of the whole, and what is still ahead. */
export interface Ring { title: string; done: { label: string; sum: number }; ahead: { label: string; sum: number }; hint: string; onOpen: () => void }

const R = 28, LONG = 2 * Math.PI * R;
const fmt = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** «Бухгалтер»: how much is paid and how much is still to be paid, seen at a glance. */
export default function AccountantCharts({ rings }: { rings: Ring[] }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1 xl:gap-3">
      {rings.map(r => {
        const done = Math.max(0, r.done.sum), ahead = Math.max(0, r.ahead.sum), all = done + ahead, part = all > 0 ? done / all : 0;
        const percent = all > 0 ? `${Math.floor(part * 100 + 1e-9)}%` : '—'; // 100% only when nothing is left
        const line = (label: string, sum: number, dot: string) => (
          <span className="flex items-baseline gap-2 text-[13px] leading-snug"><span aria-hidden className={`h-2 w-2 shrink-0 self-center rounded-full ${dot}`} /><span className="min-w-0 flex-1 text-zinc-500">{label}</span><span className="shrink-0 font-semibold tabular-nums text-zinc-900">{fmt(sum)}</span></span>
        );
        return (
          <button key={r.title} type="button" onClick={r.onOpen} title={r.hint} aria-label={`${r.title}: ${percent}`}
            className="flex min-w-[300px] flex-1 basis-0 items-center gap-4 rounded-[18px] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] transition-shadow hover:shadow-[0_6px_20px_rgb(0_0_0_/_0.08)]">
            <span className="relative h-[68px] w-[68px] shrink-0">
              <svg viewBox="0 0 68 68" className="h-full w-full -rotate-90" fill="none" strokeWidth="9" aria-hidden>
                <circle cx="34" cy="34" r={R} className={ahead > 0 ? 'stroke-amber-400' : 'stroke-zinc-200'} />
                {part > 0 && <circle cx="34" cy="34" r={R} className="stroke-accent-600 transition-[stroke-dasharray] duration-500" strokeDasharray={`${part * LONG} ${LONG}`} />}
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-[14px] font-semibold tabular-nums tracking-tight text-zinc-900">{percent}</span>
            </span>
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block truncate text-[14px] font-semibold text-zinc-900">{r.title}</span>
              {line(r.done.label, done, 'bg-accent-600')}
              {line(r.ahead.label, ahead, 'bg-amber-400')}
            </span>
          </button>
        );
      })}
    </div>
  );
}
