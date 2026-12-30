import { useEffect, useState } from 'react';
import { Archive, ChevronDown, X } from 'lucide-react';
import { listChats, type ChatOrder } from '../lib/orderWork';
import { chatTitle } from '../lib/openOrder';
import { toEn } from '../lib/dogEn';
import DogTeach, { type TeachVoice } from './DogTeach';
import { forget, loadMemory, titled, type Memory } from '../lib/dogMemory';

// «Чаты заказов»: all chats of the orders, each under the client's code and the order number. The chat belongs to
// its order: an order in the archive has its chat in «Архив».
// «Память» is another list: what he was asked to remember.
export default function DogChats({ owner, memory = false, voice, onPick }: { owner: string; /** «Память» instead of the chats */ memory?: boolean; /** «Память»: he listens and speaks */ voice?: TeachVoice; onPick: (o: ChatOrder) => void }) {
  const [list, setList] = useState<ChatOrder[] | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'work' | 'archive'>('work');
  const archive = view === 'archive';
  const [known, setKnown] = useState<Memory[] | null>(null);
  const [knownError, setKnownError] = useState('');
  const [q, setQ] = useState('');
  const [full, setFull] = useState<number | null>(null); // the record shown with its details
  const again = () => loadMemory(owner).then(setKnown, e => setKnownError((e as Error).message));
  useEffect(() => {
    let on = true;
    if (!memory) listChats(owner).then(l => { if (on) setList(l); }, e => { if (on) setError((e as Error).message); });
    else loadMemory(owner).then(l => { if (on) setKnown(l); }, e => { if (on) setKnownError((e as Error).message); });
    return () => { on = false; };
  }, [owner, memory]);
  const s = q.trim().toLowerCase(), kept = (list ?? []).filter(o => o.archived).length;
  const shown = (list ?? []).filter(o => (s ? chatTitle(o).toLowerCase().includes(s) : o.archived === archive)); // a search looks everywhere
  const tab = (on: boolean) => `flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-medium ${on ? 'bg-accent-600 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 px-3 py-2.5">
        {memory ? null : <>
        <button type="button" onClick={() => setView('work')} className={tab(view === 'work')}>В работе {list ? list.length - kept : ''}</button>
        <button type="button" onClick={() => setView('archive')} className={tab(archive)}><Archive size={13} />Архив {list ? kept : ''}</button>
        </>}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Поиск" aria-label={memory ? 'Найти в памяти' : 'Найти чат по клиенту или номеру'} className="h-9 min-w-0 flex-1 rounded-[10px] bg-[#f0f0f2] px-3 text-[16px] outline-none placeholder:text-zinc-400 sm:text-[14px]" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {memory && (known ?? []).filter(m => `${m.client} ${m.text}`.toLowerCase().includes(s)).map(m => { const { title, more } = titled(m.text), on = full === m.id; return (
          <div key={m.id} className="mx-3 mb-2 flex items-start gap-2 rounded-2xl bg-[#f5f5f7] py-3 pl-4 pr-2">
            <button type="button" disabled={!more} style={{ opacity: 1 }} aria-expanded={more ? on : undefined} onClick={() => setFull(on ? null : m.id)} className="min-w-0 flex-1 text-left">
              <span className="flex items-start gap-1 text-[15px] font-medium leading-snug text-zinc-900"><span className="min-w-0 break-words">{title}</span>{more && <ChevronDown size={14} className={`mt-[3px] shrink-0 text-zinc-400 transition-transform ${on ? 'rotate-180' : ''}`} />}</span>
              {on && more && <span className="mt-1 block whitespace-pre-line break-words text-[14px] leading-[1.45] text-zinc-600">{more}</span>}
              {(m.client || m.remind_on) && <span className="block text-[12px] text-zinc-500">{[m.client, m.remind_on && `напомню ${m.remind_on.slice(8, 10)}.${m.remind_on.slice(5, 7)}`].filter(Boolean).join(' · ')}</span>}
            </button>
            <button type="button" onClick={() => { forget(m.id).then(() => setKnown(l => (l ?? []).filter(x => x.id !== m.id)), e => setKnownError((e as Error).message)); }} title="Забыть" aria-label={`Забыть: ${title}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100"><X size={14} /></button>
          </div>
        ); })}
        {memory && (knownError || !known?.length) && <p className="px-4 py-3 text-[13px] text-zinc-500">{toEn(knownError) || (!known ? 'Загружаю…' : 'Здесь будет то, что вы попросите запомнить.')}</p>}
        {!memory && shown.map(o => (
          <button key={o.id} type="button" onClick={() => onPick(o)} className="block w-full px-4 py-2.5 text-left hover:bg-zinc-50">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[15px] font-medium leading-snug text-zinc-900">{toEn(chatTitle(o))}</span>
              <span className="shrink-0 text-[11.5px] text-zinc-400">{s && o.archived ? 'архив · ' : ''}{new Date(o.at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}</span>
            </span>
            <span className="block truncate text-[12.5px] text-zinc-500">{toEn(o.last)}</span>
          </button>
        ))}
        {!memory && !shown.length && <p className="px-4 py-3 text-[13px] text-zinc-500">{toEn(error) || (!list ? 'Загружаю…' : s ? 'Ничего не найдено' : archive ? 'В архиве пусто' : 'Нет чатов. Откройте заказ и нажмите «Чат».')}</p>}
      </div>
      {memory && voice && <DogTeach owner={owner} voice={voice} onSaved={() => void again()} />}
    </div>
  );
}
