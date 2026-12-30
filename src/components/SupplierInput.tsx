import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCheck, Check } from 'lucide-react';
import { codeOf, isCalled, isTrusted, loadSuppliers, othersOf, type Supplier } from '../lib/suppliers';

// The supplier of a line: a press shows the saved companies, the chosen one is written under its nickname.
// Any other name can still be typed.

let kept: { owner: string; list: Supplier[] } | null = null;

export default function SupplierInput({ owner, value, onChange, className, disabled, label = 'Поставщик' }: { owner: string; value: string; onChange: (v: string) => void; className: string; disabled?: boolean; label?: string }) {
  const [list, setList] = useState<Supplier[]>(kept?.owner === owner ? kept.list : []);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false); // before typing all of them are shown, not only those like the present one
  const [at, setAt] = useState(-1);
  const [box, setBox] = useState<{ left: number; width: number; top?: number; bottom?: number; height: number } | null>(null);
  const input = useRef<HTMLInputElement>(null), menu = useRef<HTMLDivElement>(null);
  const q = typed ? value.trim().toLowerCase() : '';
  const shown = list.filter(s => !q || [s.company, s.nick, ...othersOf(s), ...s.brands].some(x => x.toLowerCase().includes(q))).sort((a, b) => Number(isTrusted(b)) - Number(isTrusted(a)) || codeOf(a).localeCompare(codeOf(b), 'ru'));
  const seen = open && !disabled && shown.length > 0;

  function show() {
    if (disabled) return;
    setTyped(false); setAt(-1); setOpen(true);
    if (kept?.owner === owner) setList(kept.list);
    loadSuppliers(owner).then(l => { kept = { owner, list: l }; setList(l); }, () => undefined); // without the list the name is typed as before
  }
  function choose(s: Supplier) { onChange(codeOf(s)); setOpen(false); }
  useLayoutEffect(() => {
    if (!seen) return;
    const place = () => {
      const r = input.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(Math.max(r.width, 260), window.innerWidth - 16), below = window.innerHeight - r.bottom - 12, up = below < 200 && r.top > below;
      setBox({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width, height: Math.min(300, up ? r.top - 12 : below), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
    };
    place();
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [seen]);
  useEffect(() => { if (at >= 0) menu.current?.querySelectorAll('button')[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);

  return (
    <>
      <input ref={input} type="text" value={value} disabled={disabled} placeholder="Поставщик" aria-label={label} role="combobox" aria-expanded={seen} autoComplete="off" className={className}
        onFocus={show} onClick={() => { if (!open) show(); }} onBlur={() => setOpen(false)}
        onChange={e => { setTyped(true); setAt(-1); setOpen(true); onChange(e.target.value); }}
        onKeyDown={e => {
          if (!seen) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt(i => (e.key === 'ArrowDown' ? (i + 1) % shown.length : (i <= 0 ? shown.length : i) - 1)); }
          else if (e.key === 'Enter' && shown[at]) { e.preventDefault(); choose(shown[at]); }
          else if (e.key === 'Escape') { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setOpen(false); }
        }} />
      {seen && box && createPortal(
        // The press must not take the focus from the field: it would close the list before the choice.
        <div ref={menu} role="listbox" aria-label="Сохранённые поставщики" onMouseDown={e => e.preventDefault()} style={{ position: 'fixed', left: box.left, width: box.width, top: box.top, bottom: box.bottom, maxHeight: box.height }}
          className="z-[10001] overflow-y-auto overscroll-contain rounded-2xl bg-white py-1.5 shadow-[0_12px_40px_rgb(0_0_0_/_0.18)] ring-1 ring-black/[0.06]">
          {shown.map((s, i) => (
            <button key={s.id} type="button" role="option" aria-selected={i === at} tabIndex={-1} onClick={() => choose(s)} onMouseMove={() => setAt(i)} className={`flex w-full items-center gap-2 px-4 py-2 text-left ${i === at ? 'bg-black/[0.05]' : ''}`}>
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium leading-snug text-zinc-900">{codeOf(s)}{isTrusted(s) && <BadgeCheck size={15} role="img" aria-label="Проверенный" className="ml-1 inline fill-accent-600 text-white" />}</span>{s.nick.trim() && <span className="block truncate text-[12.5px] text-zinc-500">{s.company}</span>}</span>
              {isCalled(s, value) && <Check size={16} strokeWidth={2.4} className="shrink-0 text-accent-600" />}
            </button>
          ))}
        </div>, document.body)}
    </>
  );
}
