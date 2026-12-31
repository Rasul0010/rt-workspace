import { useEffect, useState } from 'react';
import { WalletCards } from 'lucide-react';
import { addPayer, payerAccounts, removePayer, type PayerAccount as Row } from '../lib/payouts';

/** «Настройки»: the account of the bookkeeper who gives out the money. He sees only the IDs and the sums. */
export default function PayerAccount() {
  const [list, setList] = useState<Row[]>([]), [open, setOpen] = useState(false), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sure, setSure] = useState('');
  const load = () => payerAccounts().then(setList, () => undefined);
  useEffect(() => { void load(); }, []);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); await load(); setOpen(false); setEmail(''); setPassword(''); setSure(''); } catch (e) { setError((e as Error).message); } setBusy(false); };
  const field = 'h-11 w-full rounded-[12px] bg-black/[0.05] px-3.5 text-[15px] text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600';
  return (
    <div className="mt-6 overflow-hidden rounded-[18px] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
      <div className="flex items-center gap-3.5"><span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white"><WalletCards size={16} /></span><div className="min-w-0 flex-1"><p className="text-[14.5px] font-medium text-zinc-900">Вход для бухгалтера</p><p className="text-[12.5px] text-zinc-500">Он видит только ID, номер и сумму. Поставщиков и заказов не видит</p></div>{!open && !list.length && <button type="button" onClick={() => setOpen(true)} className="h-9 shrink-0 rounded-full bg-accent-600 px-4 text-[13px] font-medium text-white">Создать</button>}</div>
      {list.map(a => <div key={a.user_id} className="mt-3 flex items-center justify-between gap-3 border-t border-zinc-100 pt-3"><p className="min-w-0 truncate text-sm text-zinc-900">{a.email}</p>{sure === a.user_id ? <button type="button" disabled={busy} onClick={() => void run(() => removePayer(a.user_id))} className="h-8 shrink-0 rounded-full bg-red-50 px-3 text-[13px] font-medium text-red-600">Точно удалить?</button> : <button type="button" onClick={() => setSure(a.user_id)} className="shrink-0 text-[13px] text-zinc-500">Удалить</button>}</div>)}
      {open && <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault(); void run(() => addPayer(email, password)); }}>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="off" placeholder="Email бухгалтера" aria-label="Email бухгалтера" className={field} />
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" placeholder="Пароль, не короче 10 знаков" aria-label="Пароль бухгалтера" className={field} />
        <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(''); }} className="h-10 flex-1 rounded-full bg-black/[0.05] text-[14px] font-medium text-zinc-900">Отмена</button><button type="submit" disabled={busy || !email.trim() || password.length < 10} className="h-10 flex-1 rounded-full bg-accent-600 text-[14px] font-medium text-white disabled:opacity-40">{busy ? 'Создаю…' : 'Создать вход'}</button></div>
      </form>}
      {error && <p role="alert" className="mt-2 text-[13px] text-red-600">{error}</p>}
    </div>
  );
}
