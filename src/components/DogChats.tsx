import { useEffect, useState } from 'react';
import { Archive, X } from 'lucide-react';
import { listChats, type ChatOrder } from '../lib/orderWork';
import { chatTitle } from '../lib/openOrder';
import { forget, loadMemory, type Memory } from '../lib/dogMemory';

// All chats of the orders, each under the client's code and the order number. The chat belongs to
// its order: an order in the archive has its chat in «Архив».
export default function DogChats({ owner, memory = false, onPick }: { owner: string; /** open on «Память» */ memory?: boolean; onPick: (o: ChatOrder) => void }) {
  const [list, setList] = useState<ChatOrder[] | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'work' | 'archive' | 'memory'>(memory ? 'memory' : 'work');
  const archive = view === 'archive';
  const [known, setKnown] = useState<Memory[] | null>(null);
  const [knownError, setKnownError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    let on = true;
    listChats(owner).then(l => { if (on) setList(l); }, e => { if (on) setError((e as Error).message); });
    loadMemory(owner).then(l => { if (on) setKnown(l); }, e => { if (on) setKnownError((e as Error).message); });
    return () => { on = false; };
  }, [owner]);
  const s = q.trim().toLowerCase(), kept = (list ?? []).filter(o => o.archived).length;
  const shown = (list ?? []).filter(o => (s ? chatTitle(o).toLowerCase().includes(s) : o.archived === archive)); // a search looks everywhere
  const tab = (on: boolean) => `flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium ${on ? 'bg-accent-600 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-zinc-100">
      <div className="flex shrink-0 items-center gap-1.5 px-3 py-2.5">
        <button type="button" onClick={() => setView('work')} className={tab(view === 'work')}>В работе {list ? list.length - kept : ''}</button>
        <button type="button" onClick={() => setView('archive')} className={tab(archive)}><Archive size={13} />Архив {list ? kept : ''}</button>
        <button type="button" onClick={() => setView('memory')} className={tab(view === 'memory')}>Память {known ? known.length : ''}</button>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Найти" aria-label="Найти чат по клиенту или номеру" className="h-8 min-w-0 flex-1 rounded-full bg-zinc-100 px-3 text-[16px] outline-none placeholder:text-zinc-400 sm:text-[12.5px]" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {view === 'memory' && (known ?? []).filter(m => `${m.client} ${m.text}`.toLowerCase().includes(s)).map(m => (
          <div key={m.id} className="flex items-start gap-2 py-2 pl-4 pr-2">
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[13.5px] text-zinc-900">{m.text}</span>
              {(m.client || m.remind_on) && <span className="block text-[12px] text-zinc-500">{[m.client, m.remind_on && `напомню ${m.remind_on.slice(8, 10)}.${m.remind_on.slice(5, 7)}`].filter(Boolean).join(' · ')}</span>}
            </span>
            <button type="button" onClick={() => { forget(m.id).then(() => setKnown(l => (l ?? []).filter(x => x.id !== m.id)), e => setKnownError((e as Error).message)); }} title="Забыть" aria-label={`Забыть: ${m.text}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100"><X size={14} /></button>
          </div>
        ))}
        {view === 'memory' && (knownError || !known?.length) && <p className="px-4 py-3 text-[13px] text-zinc-500">{knownError || (!known ? 'Загружаю…' : 'Скажите «запомни, что…», и это появится здесь')}</p>}
        {view !== 'memory' && shown.map(o => (
          <button key={o.id} type="button" onClick={() => onPick(o)} className="block w-full px-4 py-2.5 text-left hover:bg-zinc-50">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[13.5px] font-medium text-zinc-900">{chatTitle(o)}</span>
              <span className="shrink-0 text-[11.5px] text-zinc-400">{s && o.archived ? 'архив · ' : ''}{new Date(o.at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}</span>
            </span>
            <span className="block truncate text-[12.5px] text-zinc-500">{o.last}</span>
          </button>
        ))}
        {view !== 'memory' && !shown.length && <p className="px-4 py-3 text-[13px] text-zinc-500">{error || (!list ? 'Загружаю…' : s ? 'Такого чата нет' : archive ? 'В архиве чатов пока нет' : 'Чатов пока нет. Откройте заказ и нажмите «Чат»')}</p>}
      </div>
    </div>
  );
}
