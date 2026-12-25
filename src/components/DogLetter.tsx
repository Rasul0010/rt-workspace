import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { LETTER_NAME, letterText, type Letter } from '../lib/dogLetter';

/** A ready message for a client: the user may change it, copies it and sends it himself. */
export default function DogLetter({ client, letter }: { client: string; letter: Letter }) {
  const [lang, setLang] = useState<'ru' | 'en'>('ru');
  const [text, setText] = useState(() => letterText(letter, 'ru'));
  const [copied, setCopied] = useState('');
  const pick = (l: 'ru' | 'en') => { setLang(l); setText(letterText(letter, l)); setCopied(''); };
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied('Скопировано'); } catch { setCopied('Не удалось скопировать'); }
  }
  return (
    <div className="mt-2 rounded-2xl bg-[#f5f5f7] p-3.5">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-zinc-900">{client}, {LETTER_NAME[letter.kind]}</span>
        {(['ru', 'en'] as const).map(l => <button key={l} type="button" onClick={() => pick(l)} aria-pressed={lang === l} className={`h-7 rounded-full px-2.5 text-[12px] font-medium ${lang === l ? 'bg-accent-600 text-white' : 'bg-white text-zinc-600 hover:bg-zinc-50'}`}>{l === 'ru' ? 'Рус' : 'Eng'}</button>)}
      </div>
      <textarea value={text} onChange={e => { setText(e.target.value); setCopied(''); }} rows={5} aria-label="Сообщение клиенту" className="mt-2 w-full resize-y rounded-xl bg-white p-3 text-[16px] leading-snug text-zinc-800 outline-none focus:ring-2 focus:ring-accent-500 sm:text-[15px]" />
      <div className="mt-1.5 flex items-center gap-2">
        <button type="button" onClick={() => void copy()} className="flex h-8 items-center gap-1.5 rounded-full bg-accent-600 px-3 text-[12.5px] font-medium text-white hover:bg-accent-700">{copied === 'Скопировано' ? <Check size={14} /> : <Copy size={14} />}Скопировать</button>
        <span className="text-[12px] text-zinc-500">{copied}</span>
      </div>
    </div>
  );
}
