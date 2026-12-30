import { useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { Supplier } from '../lib/suppliers';
import { waLink, waNumbers } from '../lib/whatsapp';

// The person who gives the money out. The supplier writes to him and comes for the payment.
const PAYER = '+971 50 874 5744', DAYS = 'Wednesday and Saturday';
const amount = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

/** What the supplier has to do to receive the money for one order. */
export const paymentText = (sum: number, order: string) => `*Instructions to Receive Payment*

To collect the *AED ${amount(sum)}* payment for order *${order}*, please follow these steps:

1. Send a copy of the receiver's ID card together with the payment amount via WhatsApp to:
${PAYER}

2. You will then receive the payment collection location and time.

*Important:* payments are available only on ${DAYS}.`;

/** Opens WhatsApp of the supplier with the message ready; the user sends it there himself. With several sellers it first asks which one. */
export default function AskPayment({ supplier, sum, order }: { supplier?: Supplier; sum: number; order: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', off); document.addEventListener('keydown', off);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', off); };
  }, [open]);
  const to = (supplier?.sellers ?? []).flatMap(s => waNumbers(s.phone).map(n => ({ n, who: s.name.trim() }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i);
  const text = paymentText(sum, order), title = `Отправить в WhatsApp, как получить оплату за ${order}`;
  const look = 'flex h-9 w-9 items-center justify-center gap-1.5 rounded-full bg-emerald-50 text-[14px] font-medium text-emerald-700 transition hover:bg-emerald-100 active:scale-[0.96] sm:w-auto sm:px-3.5';
  const inside = <><MessageCircle size={17} /><span className="hidden sm:inline">WhatsApp</span></>;
  if (to.length < 2) return <a href={waLink(to[0]?.n ?? '', text)} title={to.length ? title : `${title}. Номера нет, контакт выберете в WhatsApp`} aria-label={title} className={look}>{inside}</a>;
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} title={title} aria-label={title} className={look}>{inside}</button>
      {open && <div role="menu" aria-label="Кому написать" className="absolute right-0 top-11 z-20 w-[250px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_40px_rgb(0_0_0_/_0.18)] ring-1 ring-black/[0.06]">
        {to.map(({ n, who }) => <a key={n} role="menuitem" href={waLink(n, text)} onClick={() => setOpen(false)} className="block px-4 py-2 hover:bg-black/[0.04] active:bg-black/[0.06]"><span className="block break-words text-[15px] font-medium text-zinc-900">{who || `+${n}`}</span>{who && <span className="block text-[13px] tabular-nums text-zinc-500">+{n}</span>}</a>)}
      </div>}
    </div>
  );
}
