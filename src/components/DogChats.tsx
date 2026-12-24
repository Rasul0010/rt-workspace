import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { listChats, type ChatOrder } from '../lib/orderWork';
import { chatTitle } from '../lib/openOrder';

// All chats of the orders, each under the client's code and the order number. The chat belongs to
// its order: an order in the archive has its chat in «Архив».
export default function DogChats({ owner, onPick }: { owner: string; onPick: (o: ChatOrder) => void }) {
  const [list, setList] = useState<ChatOrder[] | null>(null);
  const [error, setError] = useState('');
  const [archive, setArchive] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => {
    let on = true;
    listChats(owner).then(l => { if (on) setList(l); }, e => { if (on) setError((e as Error).message); });
    return () => { on = false; };
  }, [owner]);
  const s = q.trim().toLowerCase(), kept = (list ?? []).filter(o => o.archived).length;
  const shown = (list ?? []).filter(o => (s ? chatTitle(o).toLowerCase().includes(s) : o.archived === archive)); // a search looks everywhere
  const tab = (on: boolean) => `flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium ${on ? 'bg-accent-600 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-zinc-100">
      <div className="flex shrink-0 items-center gap-1.5 px-3 py-2.5">
        <button type="button" onClick={() => setArchive(false)} className={tab(!archive)}>В работе {list ? list.length - kept : ''}</button>
        <button type="button" onClick={() => setArchive(true)} className={tab(archive)}><Archive size={13} />Архив {list ? kept : ''}</button>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Клиент или номер" aria-label="Найти чат" className="h-8 min-w-0 flex-1 rounded-full bg-zinc-100 px-3 text-[16px] outline-none placeholder:text-zinc-400 sm:text-[12.5px]" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {shown.map(o => (
          <button key={o.id} type="button" onClick={() => onPick(o)} className="block w-full px-4 py-2.5 text-left hover:bg-zinc-50">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[13.5px] font-medium text-zinc-900">{chatTitle(o)}</span>
              <span className="shrink-0 text-[11.5px] text-zinc-400">{s && o.archived ? 'архив · ' : ''}{new Date(o.at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}</span>
            </span>
            <span className="block truncate text-[12.5px] text-zinc-500">{o.last}</span>
          </button>
        ))}
        {!shown.length && <p className="px-4 py-3 text-[13px] text-zinc-500">{error || (!list ? 'Загружаю…' : s ? 'Такого чата нет' : archive ? 'В архиве чатов пока нет' : 'Чатов пока нет. Откройте заказ и нажмите «Чат»')}</p>}
      </div>
    </div>
  );
}
