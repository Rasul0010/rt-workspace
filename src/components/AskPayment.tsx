import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, X } from 'lucide-react';
import type { Supplier } from '../lib/suppliers';
import { WA_CHANGED, WA_HOW, inClaude, keepWaHow, onPhone, openWa, waHow, waNumbers, waTo, type WaHow } from '../lib/whatsapp';

// The person who gives the money out. The supplier writes to him and comes for the payment.
const PAYER = '+971 50 874 5744', DAYS = 'Wednesday and Saturday';
const amount = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

/** What the supplier has to do to receive the money for one order. */
export const paymentText = (sum: number, order: string) => `*Instructions to Receive Payment*
Amount: *AED ${amount(sum)}*
Order Code: *${order}*

1. The receiver must send a copy of their Emirates ID and the payment amount via WhatsApp message to:

${PAYER}

2. Wait for confirmation of the payment collection location and time.

*Important:*

* WhatsApp messages only. No calls.
* Payments are available only on ${DAYS}.`;

// The same picture goes with every message. A link to WhatsApp can carry text only, so the picture is put on the clipboard and pasted in the chat.
let picture: Blob | null = null, asked = false;
function loadPicture() {
  if (picture || asked) return;
  asked = true;
  fetch(`${import.meta.env.BASE_URL}payment-whatsapp-only.png`).then(async r => { if (!r.ok) throw new Error(String(r.status)); picture = await r.blob(); }).catch(() => { asked = false; });
}
/** true = it is on the clipboard. Nobody waits for it. */
async function copyPicture(): Promise<boolean> {
  if (!picture || typeof ClipboardItem === 'undefined') return false;
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]).then(() => true, () => false);
}

/** Opens WhatsApp of the supplier with the message ready; the user sends it there himself. With several sellers it first asks which one; which WhatsApp, only the first time. */
export default function AskPayment({ supplier, sum, order, asked = false, onAsked, small = false }: { supplier?: Supplier; sum: number; order: string; /** already sent once: the button steps back */ asked?: boolean; onAsked?: () => void; /** the round icon alone */ small?: boolean }) {
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState(waHow);
  const [stuck, setStuck] = useState<string | null>(null); // the number: WhatsApp has not opened
  const [copied, setCopied] = useState(false);
  const [paste, setPaste] = useState(false); // the picture waits on the clipboard
  useEffect(loadPicture, []);
  useEffect(() => { if (!paste) return; const t = setTimeout(() => setPaste(false), 20_000); return () => clearTimeout(t); }, [paste]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', off); document.addEventListener('keydown', off);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', off); };
  }, [open]);
  useEffect(() => { const f = () => setHow(waHow()); window.addEventListener(WA_CHANGED, f); return () => window.removeEventListener(WA_CHANGED, f); }, []);
  const to = (supplier?.sellers ?? []).flatMap(s => waNumbers(s.phone).map(n => ({ n, who: s.name.trim() }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i);
  const text = paymentText(sum, order), title = `Отправить в WhatsApp, как получить оплату за ${order}`;
  const look = 'flex h-9 w-9 items-center justify-center gap-1.5 rounded-full text-[14px] font-medium transition active:scale-[0.96] ' + (small ? '' : 'sm:w-auto sm:px-3.5 ') + (asked ? 'bg-black/[0.05] text-zinc-500 hover:bg-black/[0.08]' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100');
  const inside = <><MessageCircle size={17} />{!small && <span className="hidden sm:inline">WhatsApp</span>}</>;
  const press = (n: string, h: WaHow) => (e: MouseEvent) => { e.preventDefault(); setOpen(false); setStuck(null); setCopied(false); setPaste(false); 
    // Both in the press itself: Safari opens a program only then, never after a wait.
    void copyPicture().then(setPaste);
    openWa(n, text, h, () => { setPaste(false); setStuck(n); });
    if (!how) keepWaHow(h);
    if (!inClaude()) onAsked?.(); // there nothing can open; copied by hand counts below
  };
  const tip = paste && createPortal(<div role="status" className="fixed inset-x-4 bottom-6 z-[170] mx-auto max-w-[420px] rounded-[22px] bg-white p-4 shadow-[0_16px_48px_rgb(0_0_0_/_0.22)] ring-1 ring-black/[0.06]"><p className="text-[17px] font-semibold tracking-tight text-zinc-900">Картинка скопирована</p><p className="mt-0.5 text-[14px] leading-snug text-zinc-500">{onPhone() ? 'В чате подержите палец на поле сообщения и нажмите «Вставить».' : 'В чате WhatsApp нажмите Cmd + V, и она добавится к сообщению.'}</p></div>, document.body);
  const help = stuck !== null && createPortal(
    <div role="status" className="fixed inset-x-4 bottom-6 z-[170] mx-auto max-w-[420px] rounded-[22px] bg-white p-4 shadow-[0_16px_48px_rgb(0_0_0_/_0.22)] ring-1 ring-black/[0.06]">
      <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="text-[17px] font-semibold tracking-tight text-zinc-900">WhatsApp не открылся</p><p className="mt-0.5 text-[14px] leading-snug text-zinc-500">{inClaude() ? 'Внутри Claude сайт не может открывать программы. Откройте сайт в Safari, там кнопка работает.' : 'Если браузер спросит, разрешите открыть WhatsApp и нажмите ещё раз.'}</p></div><button type="button" onClick={() => setStuck(null)} aria-label="Закрыть подсказку" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
      <button type="button" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); onAsked?.(); }, () => undefined)} className="mt-3 h-10 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white transition active:scale-[0.98]">{copied ? 'Скопировано' : 'Скопировать сообщение'}</button>
    </div>, document.body);
  if (to.length < 2 && how) return <><a {...waTo(to[0]?.n ?? '', text, how)} onClick={press(to[0]?.n ?? '', how)} title={to.length ? title : `${title}. Номера нет, контакт выберете в WhatsApp`} aria-label={title} className={look}>{inside}</a>{help}{tip}</>;
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} title={title} aria-label={title} className={look}>{inside}</button>
      {open && <div role="menu" aria-label={how ? 'Кому написать' : 'Через какой WhatsApp'} className="absolute right-0 top-11 z-20 w-[250px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_40px_rgb(0_0_0_/_0.18)] ring-1 ring-black/[0.06]">
        {!how ? <>
          <p className="px-4 pb-1 pt-1.5 text-[13px] text-zinc-500">Через какой WhatsApp писать? Спросим один раз</p>
          {WA_HOW.map(h => { const c = 'block w-full px-4 py-2 text-left hover:bg-black/[0.04] active:bg-black/[0.06]', name = <><span className="block text-[15px] font-medium text-zinc-900">{h.label}</span><span className="block text-[13px] text-zinc-500">{h.about}</span></>;
            return to.length < 2 ? <a key={h.id} role="menuitem" {...waTo(to[0]?.n ?? '', text, h.id)} onClick={press(to[0]?.n ?? '', h.id)} className={c}>{name}</a> : <button key={h.id} type="button" role="menuitem" onClick={() => { keepWaHow(h.id); }} className={c}>{name}</button>; })}
        </> : to.map(({ n, who }) => <a key={n} role="menuitem" {...waTo(n, text, how)} onClick={press(n, how)} className="block px-4 py-2 hover:bg-black/[0.04] active:bg-black/[0.06]"><span className="block break-words text-[15px] font-medium text-zinc-900">{who || `+${n}`}</span>{who && <span className="block text-[13px] tabular-nums text-zinc-500">+{n}</span>}</a>)}
      </div>}
      {help}{tip}
    </div>
  );
}
