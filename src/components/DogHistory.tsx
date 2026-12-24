import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { deleteTalk, listTalks, openTalk, type Talk, type TalkHead } from '../lib/dogTalks';

// «История чатов»: the talks with Джорджик by topics, the newest first.
const dayOf = (at: string) => {
  const d = new Date(at), now = new Date(), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  return days <= 0 ? 'Сегодня' : days === 1 ? 'Вчера' : days < 7 ? 'За неделю' : days < 31 ? 'За месяц' : 'Раньше';
};
export default function DogHistory({ owner, onPick }: { owner: string; onPick: (t: Talk) => void }) {
  const [list, setList] = useState<TalkHead[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [sure, setSure] = useState(''); // asked before deleting
  useEffect(() => {
    let on = true;
    listTalks(owner).then(l => { if (on) setList(l); }, e => { if (on) setError((e as Error).message); });
    return () => { on = false; };
  }, [owner]);
  const s = q.trim().toLowerCase(), shown = (list ?? []).filter(t => t.title.toLowerCase().includes(s));
  const pick = (id: string) => { setError(''); openTalk(owner, id).then(onPick, e => setError((e as Error).message)); };
  const remove = (id: string) => { setSure(''); deleteTalk(owner, id).then(() => setList(l => (l ?? []).filter(t => t.id !== id)), e => setError((e as Error).message)); };
  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-zinc-100">
      <div className="shrink-0 px-3 py-2.5"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Найти чат" aria-label="Найти чат по теме" className="h-8 w-full rounded-full bg-zinc-100 px-3 text-[16px] outline-none placeholder:text-zinc-400 sm:text-[12.5px]" /></div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {error && <p className="px-4 pb-2 text-[12.5px] text-red-500">{error}</p>}
        {shown.map((t, i) => (
          <div key={t.id}>
            {(!i || dayOf(shown[i - 1].at) !== dayOf(t.at)) && <p className="px-4 pb-0.5 pt-2 text-[11.5px] text-zinc-400">{dayOf(t.at)}</p>}
            <div className="flex items-center pr-2 hover:bg-zinc-50">
              <button type="button" onClick={() => pick(t.id)} className="min-w-0 flex-1 truncate py-1.5 pl-4 text-left text-[13px] text-zinc-800">{t.title}</button>
              {sure === t.id ? <button type="button" onClick={() => remove(t.id)} className="h-7 shrink-0 rounded-full bg-red-50 px-2.5 text-[12px] font-medium text-red-600">Удалить</button>
                : <button type="button" onClick={() => setSure(t.id)} title="Удалить чат" aria-label={`Удалить чат: ${t.title}`} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600"><X size={13} /></button>}
            </div>
          </div>
        ))}
        {!shown.length && !error && <p className="px-4 py-3 text-[13px] text-zinc-500">{!list ? 'Загружаю…' : s ? 'Такого чата нет' : 'Чатов пока нет. Нажмите «Новый чат» и спросите что угодно'}</p>}
      </div>
    </div>
  );
}
