import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** The switch of the iPhone: the white plate slides to the pressed part. */
export default function Segments<T extends string>({ label, value, options, onChange, high = false, className = '' }: { label: string; value: T; options: readonly { id: T; name: string; more?: ReactNode }[]; onChange: (id: T) => void; high?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null), [at, setAt] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const f = () => { const b = el.querySelector<HTMLElement>('[aria-pressed="true"]'); if (b) setAt(p => (p && p.x === b.offsetLeft && p.w === b.offsetWidth ? p : { x: b.offsetLeft, w: b.offsetWidth })); };
    f();
    const o = new ResizeObserver(f); o.observe(el); el.querySelectorAll('button').forEach(b => o.observe(b)); // a number on a tab changes its width
    return () => o.disconnect();
  }, [value]);
  return (
    <div ref={box} role="group" aria-label={label} className={`relative flex rounded-[12px] bg-black/[0.06] p-[3px] ${className}`}>
      {at && <span aria-hidden className="absolute inset-y-[3px] left-0 rounded-[9px] bg-white shadow-sm transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ width: at.w, transform: `translateX(${at.x}px)` }} />}
      {options.map(o => <button key={o.id} type="button" aria-pressed={value === o.id} aria-label={o.name} onClick={() => onChange(o.id)} className={`relative flex-auto rounded-[9px] px-1 text-[14px] font-medium ${high ? 'h-9' : 'h-8'} ${value === o.id ? 'text-zinc-900' : 'text-zinc-500'}`}>{o.name}{o.more}</button>)}
    </div>
  );
}
