import { useEffect, useState } from 'react';
import { toEn } from '../lib/dogEn';
import { Check, Copy, MessageCircle } from 'lucide-react';
import { watchRows } from '../lib/dogLocal';
import { isCalled, loadSuppliers } from '../lib/suppliers';
import { waHow, waNumbers, waTo, waWeb } from '../lib/whatsapp';
import { LETTER_NAME, letterText, type Letter } from '../lib/dogLetter';

/** A ready message for a client: the user may change it, opens it in WhatsApp or copies it, and sends it himself. */
export default function DogLetter({ owner, client, letter }: { owner: string; client: string; letter: Letter }) {
  const [lang, setLang] = useState<'ru' | 'en'>('ru');
  const [text, setText] = useState(() => letterText(letter, 'ru'));
  const [copied, setCopied] = useState('');
  const [numbers, setNumbers] = useState<{ n: string; who: string }[] | null>(null); // of the client or the sellers of the supplier; null: being read
  const [to, setTo] = useState(0);
  const [opened, setOpened] = useState(false); // WhatsApp was pressed: a way out when there is no app
  useEffect(() => {
    let on = true;
    const same = (a: string) => a.trim().toLowerCase() === client.trim().toLowerCase();
    (async () => {
      const c = client.trim() ? (await watchRows(owner)).clients.find(x => same(x.code ?? '')) : undefined;
      if (c) return waNumbers(c.phones, c.country).map(n => ({ n, who: '' }));
      const s = client.trim() ? (await loadSuppliers(owner)).find(x => isCalled(x, client)) : undefined;
      return (s?.sellers ?? []).flatMap(p => waNumbers(p.phone, 'AE').map(n => ({ n, who: p.name }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i);
    })().then(l => { if (on) setNumbers(l); }, () => { if (on) setNumbers([]); });
    return () => { on = false; };
  }, [owner, client]);
  const pick = (l: 'ru' | 'en') => { setLang(l); setText(letterText(letter, l)); setCopied(''); };
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(toEn('Скопировано')); } catch { setCopied(toEn('Не удалось скопировать')); }
  }
  return (
    <div className="mt-2 rounded-2xl bg-[#f5f5f7] p-3.5">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-zinc-900">{[client, LETTER_NAME[letter.kind]].filter(Boolean).join(', ')}</span>
        {letter.kind !== 'free' && (['ru', 'en'] as const).map(l => <button key={l} type="button" onClick={() => pick(l)} aria-pressed={lang === l} className={`h-7 rounded-full px-2.5 text-[12px] font-medium ${lang === l ? 'bg-accent-600 text-white' : 'bg-white text-zinc-600 hover:bg-zinc-50'}`}>{l === 'ru' ? 'Рус' : 'Eng'}</button>)}
      </div>
      <textarea value={text} onChange={e => { setText(e.target.value); setCopied(''); }} rows={5} aria-label="Сообщение клиенту" className="mt-2 w-full resize-y rounded-xl bg-white p-3 text-[16px] leading-snug text-zinc-800 outline-none focus:ring-2 focus:ring-accent-500 sm:text-[15px]" />
      {numbers && numbers.length > 1 && <div role="group" aria-label="Кому написать" className="mt-1.5 flex flex-wrap gap-1.5">{numbers.map(({ n, who }, i) => <button key={n} type="button" onClick={() => setTo(i)} aria-pressed={to === i} className={`h-8 rounded-full px-3 text-[13px] font-medium tabular-nums ${to === i ? 'bg-accent-600 text-white' : 'bg-white text-zinc-600 hover:bg-zinc-50'}`}>{who && `${who} `}+{n}</button>)}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {numbers && <a {...waTo(numbers[to]?.n ?? '', text, waHow())} onClick={() => setOpened(true)} className="flex h-9 items-center gap-1.5 rounded-full bg-accent-600 px-3.5 text-[13.5px] font-medium text-white transition hover:bg-accent-700 active:scale-[0.97]"><MessageCircle size={15} />WhatsApp</a>}
        <button type="button" onClick={() => void copy()} className="flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13.5px] font-medium text-accent-600 transition hover:bg-zinc-50 active:scale-[0.97]">{copied === 'Скопировано' ? <Check size={14} /> : <Copy size={14} />}Скопировать</button>
        <span className="text-[12px] tabular-nums text-zinc-500">{copied || (numbers?.length === 1 ? `${numbers[0].who} +${numbers[0].n}`.trim() : numbers && !numbers.length ? 'Номера нет, контакт выберете в WhatsApp' : '')}</span>
      </div>
      {opened && numbers && <p className="mt-2 text-[12px] text-zinc-500">Приложение не открылось? <a href={waWeb(numbers[to]?.n ?? '', text)} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-600">Открыть в браузере</a></p>}
    </div>
  );
}
