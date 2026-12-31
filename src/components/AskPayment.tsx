import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, X } from 'lucide-react';
import type { Supplier } from '../lib/suppliers';
import { WA_CHANGED, WA_HOW, inClaude, keepWaHow, onPhone, openWa, waHow, waNumbers, waTo, type WaHow } from '../lib/whatsapp';

// The person who gives the money out. The supplier writes to him and comes for the payment.
const PAYER = '+971 50 874 5744', DAYS = 'Wednesday and Saturday';
export const amount = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

/** What was typed: «14 350», «14,350.50» or «14350,5». 0 = not a sum. */
export function readSum(t: string): number {
  const s = t.replace(/[\s\u00a0]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(s) ? Math.round(Number(s) * 100) / 100 : 0;
}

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

// What is said after the press. Kept apart from the button: a requested order goes to another place on the page, and its button with it.
type Note = { is: 'paste' } | { is: 'stuck'; text: string; copied: boolean; onCopy: () => void };
let note: Note | null = null, hide: ReturnType<typeof setTimeout> | undefined;
const heard = new Set<() => void>();
function tell(n: Note | null) { note = n; clearTimeout(hide); if (n?.is === 'paste') hide = setTimeout(() => tell(null), 20_000); heard.forEach(f => f()); }
/** WhatsApp has not opened: the text can be copied. */
export const tellStuck = (text: string) => tell({ is: 'stuck', text, copied: false, onCopy: () => undefined });
/** Once on every page with the button. */
export function AskNotes() {
  const now = useSyncExternalStore(f => { heard.add(f); return () => { heard.delete(f); }; }, () => note);
  useEffect(() => () => tell(null), []);
  if (!now) return null;
  if (now.is === 'paste') return createPortal(<div role="status" className="fixed inset-x-4 bottom-6 z-[170] mx-auto max-w-[420px] rounded-[22px] bg-white p-4 shadow-[0_16px_48px_rgb(0_0_0_/_0.22)] ring-1 ring-black/[0.06]"><p className="text-[17px] font-semibold tracking-tight text-zinc-900">Картинка скопирована</p><p className="mt-0.5 text-[14px] leading-snug text-zinc-500">{onPhone() ? 'В чате подержите палец на поле сообщения и нажмите «Вставить».' : 'В чате WhatsApp нажмите Cmd + V, и она добавится к сообщению.'}</p></div>, document.body);
  return createPortal(
    <div role="status" className="fixed inset-x-4 bottom-6 z-[170] mx-auto max-w-[420px] rounded-[22px] bg-white p-4 shadow-[0_16px_48px_rgb(0_0_0_/_0.22)] ring-1 ring-black/[0.06]">
      <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="text-[17px] font-semibold tracking-tight text-zinc-900">WhatsApp не открылся</p><p className="mt-0.5 text-[14px] leading-snug text-zinc-500">{inClaude() ? 'Внутри Claude сайт не может открывать программы. Откройте сайт в Safari, там кнопка работает.' : 'Если браузер спросит, разрешите открыть WhatsApp и нажмите ещё раз.'}</p></div><button type="button" onClick={() => tell(null)} aria-label="Закрыть подсказку" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
      <button type="button" onClick={() => void navigator.clipboard.writeText(now.text).then(() => { tell({ ...now, copied: true }); now.onCopy(); }, () => undefined)} className="mt-3 h-10 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white transition">{now.copied ? 'Скопировано' : 'Скопировать сообщение'}</button>
    </div>, document.body);
}

/** The buttons that open WhatsApp of the supplier with the message ready. For the way through the bookkeeper, where the sum is already chosen. */
export function AskWhatsapp({ supplier, asking, order, text: own, onAsked, onDone }: { supplier?: Supplier; asking: number; order: string; /** another message, without the picture */ text?: string; onAsked?: (sum: number) => void; onDone: () => void }) {
  const [how, setHow] = useState(waHow);
  useEffect(loadPicture, []);
  useEffect(() => { const f = () => setHow(waHow()); window.addEventListener(WA_CHANGED, f); return () => window.removeEventListener(WA_CHANGED, f); }, []);
  const to = (supplier?.sellers ?? []).flatMap(s => waNumbers(s.phone).map(n => ({ n, who: s.name.trim() }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i), text = own ?? paymentText(asking, order);
  const press = (n: string, h: WaHow) => (e: MouseEvent) => { e.preventDefault(); if (!asking) return; tell(null);
    if (!own) void copyPicture().then(ok => { if (ok && note?.is !== 'stuck') tell({ is: 'paste' }); });
    openWa(n, text, h, () => tell({ is: 'stuck', text, copied: false, onCopy: () => onAsked?.(asking) }));
    if (!how) keepWaHow(h);
    if (!inClaude()) onAsked?.(asking);
    onDone();
  };
  const line = 'block w-full rounded-[14px] px-4 py-2.5 text-left transition ' + (asking ? 'bg-black/[0.04] hover:bg-black/[0.07]' : 'pointer-events-none bg-black/[0.03] opacity-40');
  const two = (a: string, b: string) => <><span className="block break-words text-[16px] font-medium text-zinc-900">{a}</span>{b && <span className="block text-[13px] tabular-nums text-zinc-500">{b}</span>}</>;
  if (!how) return <><p className="px-1 text-[13px] text-zinc-500">Через какой WhatsApp писать? Спросим один раз</p>{WA_HOW.map(h => to.length < 2 ? <a key={h.id} {...waTo(to[0]?.n ?? '', text, h.id)} onClick={press(to[0]?.n ?? '', h.id)} className={line}>{two(h.label, h.about)}</a> : <button key={h.id} type="button" onClick={() => keepWaHow(h.id)} className={line}>{two(h.label, h.about)}</button>)}</>;
  if (to.length < 2) return <a {...waTo(to[0]?.n ?? '', text, how)} onClick={press(to[0]?.n ?? '', how)} className={'flex h-12 w-full items-center justify-center rounded-full bg-accent-600 text-[17px] font-medium text-white transition ' + (asking ? '' : 'pointer-events-none opacity-40')}>Открыть WhatsApp</a>;
  return <><p className="px-1 text-[13px] text-zinc-500">Кому написать</p>{to.map(({ n, who }) => <a key={n} {...waTo(n, text, how)} onClick={press(n, how)} className={line}>{two(who || `+${n}`, who && `+${n}`)}</a>)}</>;
}
/** The bookkeeper has the money ready: where and when to come. */
export const readyText = (sum: number, order: string, place: string) => `*Payment is ready for collection*
Amount: *AED ${amount(sum)}*
Order Code: *${order}*

*Place and time:*
${place}

The receiver must bring the original Emirates ID.`;

/** Shows how much will be asked for, the user may change it. Then opens WhatsApp of the supplier with the message ready; the user sends it there himself. Which WhatsApp, it asks only the first time. */
export default function AskPayment({ supplier, sum, order, asked = false, quiet = false, onAsked, small = false, look: own, onPress }: { /** the way through the bookkeeper: its own sheet opens instead */ onPress?: () => void;  supplier?: Supplier; sum: number; order: string; /** already sent once: the button steps back */ asked?: boolean; /** not the time for it yet: the button steps back too */ quiet?: boolean; onAsked?: (sum: number) => void; /** the round icon alone */ small?: boolean; /** another look of the button */ look?: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [how, setHow] = useState(waHow);
  useEffect(loadPicture, []);
  const go = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }; // the order under it stays open
    window.addEventListener('keydown', off, true);
    return () => window.removeEventListener('keydown', off, true);
  }, [open]);
  useEffect(() => { const f = () => setHow(waHow()); window.addEventListener(WA_CHANGED, f); return () => window.removeEventListener(WA_CHANGED, f); }, []);
  const to = (supplier?.sellers ?? []).flatMap(s => waNumbers(s.phone).map(n => ({ n, who: s.name.trim() }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i);
  const asking = readSum(typed), changed = Math.abs(asking - sum) > 0.004;
  const text = paymentText(asking, order), title = `Отправить в WhatsApp, как получить оплату за ${order}`;
  const look = own ?? 'flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-[14px] font-medium transition ' + (small ? 'w-9 ' : 'px-3.5 ') + (asked || quiet ? 'bg-black/[0.05] text-zinc-600 hover:bg-black/[0.08]' : small ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-accent-600 text-white hover:bg-accent-700');
  const inside = <><MessageCircle size={17} />{!small && <span>{onPress && own ? 'Отправить бухгалтеру' : asked ? own ? 'Запросить ещё раз' : 'Ещё раз' : 'Запросить'}</span>}</>;
  const press = (n: string, h: WaHow) => (e: MouseEvent) => { e.preventDefault(); if (!asking) return; setOpen(false); tell(null);
    // Both in the press itself: Safari opens a program only then, never after a wait.
    void copyPicture().then(ok => { if (ok && note?.is !== 'stuck') tell({ is: 'paste' }); });
    openWa(n, text, h, () => tell({ is: 'stuck', text, copied: false, onCopy: () => onAsked?.(asking) }));
    if (!how) keepWaHow(h);
    if (!inClaude()) onAsked?.(asking); // there nothing can open; copied by hand counts below
  };
  const line = 'block w-full rounded-[14px] px-4 py-2.5 text-left transition ' + (asking ? 'bg-black/[0.04] hover:bg-black/[0.07]' : 'pointer-events-none bg-black/[0.03] opacity-40');
  const main = 'flex h-12 w-full items-center justify-center rounded-full bg-accent-600 text-[17px] font-medium text-white transition ' + (asking ? '' : 'pointer-events-none opacity-40');
  const two = (a: string, b: string) => <><span className="block break-words text-[16px] font-medium text-zinc-900">{a}</span>{b && <span className="block text-[13px] tabular-nums text-zinc-500">{b}</span>}</>;
  const sheet = open && createPortal(
    <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-[14vh]" onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-modal="true" aria-label="Запросить оплату" className="w-full max-w-[340px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
        <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Сколько запросить</p>
        <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{[supplier?.nick.trim() || supplier?.company, order].filter(Boolean).join(' · ')}</p>
        <label className="mt-4 flex h-16 items-center gap-2 rounded-[16px] bg-black/[0.05] px-4 focus-within:ring-2 focus-within:ring-accent-600">
          <input value={typed} onChange={e => setTyped(e.target.value)} onFocus={e => e.target.select()} onBlur={() => { if (asking) setTyped(amount(asking)); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go.current?.click(); } }} autoFocus={!onPhone()} inputMode="decimal" autoComplete="off" aria-label="Сумма запроса" className="min-w-0 flex-1 bg-transparent text-[28px] font-bold tabular-nums tracking-tight text-zinc-900 !shadow-none !outline-none !ring-0" />
          <span className="shrink-0 text-[16px] font-medium text-zinc-500">AED</span>
        </label>
        <div className="mt-2 flex min-h-[24px] items-center justify-between gap-3 px-1 text-[14px] text-zinc-500"><span>Осталось оплатить: {amount(sum)}</span>{changed && <button type="button" onClick={() => setTyped(amount(sum))} className="shrink-0 text-accent-600">Вернуть сумму</button>}</div>
        <div className="mt-3 space-y-2">
          {!how ? <>
            <p className="px-1 text-[13px] text-zinc-500">Через какой WhatsApp писать? Спросим один раз</p>
            {WA_HOW.map(h => to.length < 2 ? <a key={h.id} {...waTo(to[0]?.n ?? '', text, h.id)} onClick={press(to[0]?.n ?? '', h.id)} className={line}>{two(h.label, h.about)}</a> : <button key={h.id} type="button" onClick={() => keepWaHow(h.id)} className={line}>{two(h.label, h.about)}</button>)}
          </> : to.length < 2 ? <a ref={go} {...waTo(to[0]?.n ?? '', text, how)} onClick={press(to[0]?.n ?? '', how)} className={main}>Открыть WhatsApp</a> : <>
            <p className="px-1 text-[13px] text-zinc-500">Кому написать</p>
            {to.map(({ n, who }) => <a key={n} {...waTo(n, text, how)} onClick={press(n, how)} className={line}>{two(who || `+${n}`, who && `+${n}`)}</a>)}
          </>}
          <button type="button" onClick={() => setOpen(false)} className="h-10 w-full text-[16px] text-accent-600">Отмена</button>
        </div>
      </div>
    </div>, document.body);
  return <><button type="button" aria-haspopup="dialog" onClick={() => { if (onPress) { onPress(); return; } setTyped(amount(sum)); setOpen(true); }} title={onPress ? undefined : to.length ? title : `${title}. Номера нет, контакт выберете в WhatsApp`} aria-label={onPress ? `Запросить оплату за ${order}` : title} className={look}>{inside}</button>{sheet}</>;
}
