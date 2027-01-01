import { useEffect, useState, type ReactNode } from 'react';
import { WalletCards } from 'lucide-react';
import { changeLogin } from '../lib/auth';
import { readPayer, switchPayer, usePayer } from '../lib/payerSwitch';
import { addPayer, otherAccounts, removePayer, type PayerAccount as Row } from '../lib/payouts';

const field = 'h-11 w-full rounded-[12px] bg-black/[0.05] px-3.5 text-[15px] text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600';

/** A new login for somebody else. His password stays the same; the owner confirms it with his own. */
function LoginForm({ a, done, cancel }: { a: Row; done: (login: string) => void; cancel: () => void }) {
  const [login, setLogin] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async () => { setBusy(true); setError(''); try { await changeLogin(password, login, a.user_id); done(login.trim()); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return (
    <form className="mt-2.5 space-y-2" onSubmit={e => { e.preventDefault(); void save(); }}>
      <input autoFocus value={login} onChange={e => setLogin(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Новый логин" aria-label="Новый логин" className={field} />
      <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" placeholder="Ваш пароль админа" aria-label="Ваш пароль админа" className={field} />
      <p className="text-[12.5px] text-zinc-500">Пароль этого аккаунта не изменится. Сообщите человеку новый логин</p>
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={cancel} className="h-10 flex-1 rounded-full bg-black/[0.05] text-[14px] font-medium text-zinc-900">Отмена</button><button type="submit" disabled={busy || login.trim().length < 2 || !password} className="h-10 flex-1 rounded-full bg-accent-600 text-[14px] font-medium text-white disabled:opacity-40">{busy ? 'Сохранение...' : 'Сохранить'}</button></div>
      {error && <p role="alert" className="text-[13px] text-red-600">{error}</p>}
    </form>
  );
}

/** «Настройки»: the account of the bookkeeper who gives out the money. He sees only the IDs and the sums. */
export default function PayerAccount() {
  const [all, setAll] = useState<Row[]>([]), [edit, setEdit] = useState(''), [saved, setSaved] = useState(''), list = all.filter(a => a.role === 'payer'), others = all.filter(a => a.role !== 'payer'), [open, setOpen] = useState(false), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sure, setSure] = useState('');
  const works = usePayer(), load = () => Promise.all([otherAccounts().then(setAll, () => undefined), readPayer()]);
  useEffect(() => { void load(); }, []);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); await load(); setOpen(false); setEmail(''); setPassword(''); setSure(''); } catch (e) { setError((e as Error).message); } setBusy(false); };
  const row = (a: Row, more: ReactNode = null) => (
    <div key={a.user_id} className="mt-3 border-t border-zinc-100 pt-3">
      <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm text-zinc-900">{a.email}</p>{a.role !== 'payer' && <p className="truncate text-[12.5px] text-zinc-500">{a.role === 'assistant' ? 'Ассистент' : a.supplier_name || 'Поставщик'}</p>}{saved === a.user_id && <p role="status" className="text-[12.5px] text-accent-700">Логин изменён</p>}</div>
        {edit !== a.user_id && <div className="flex shrink-0 items-center gap-4"><button type="button" onClick={() => { setEdit(a.user_id); setSaved(''); setSure(''); }} className="py-1.5 text-[13px] font-medium text-accent-700">Изменить логин</button>{more}</div>}</div>
      {edit === a.user_id && <LoginForm a={a} cancel={() => setEdit('')} done={login => { setAll(l => l.map(x => (x.user_id === a.user_id ? { ...x, email: login } : x))); setEdit(''); setSaved(a.user_id); void load(); }} />}
    </div>
  );
  const card = 'mt-6 overflow-hidden rounded-[18px] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]';
  return (<>
    <div className={card}>
      <div className="flex items-center gap-3.5"><span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white"><WalletCards size={16} /></span><div className="min-w-0 flex-1"><p className="text-[14.5px] font-medium text-zinc-900">Вход для бухгалтера</p><p className="text-[12.5px] text-zinc-500">Он видит только ID, номер и сумму. Поставщиков и заказов не видит</p></div>{!open && !list.length && <button type="button" onClick={() => setOpen(true)} className="h-9 shrink-0 rounded-full bg-accent-600 px-4 text-[13px] font-medium text-white">Создать</button>}</div>
      {list.length > 0 && works !== 'none' && <div className="mt-3 flex items-center gap-3 border-t border-zinc-100 pt-3">
        <div className="min-w-0 flex-1"><p className="text-sm text-zinc-900">{works === 'on' ? 'Аккаунт включён' : 'Аккаунт отключён'}</p><p className="text-[12.5px] text-zinc-500">{works === 'on' ? 'Если отключить, он не сможет войти, а «Выплаты» и «Касса бухгалтера» исчезнут' : 'Войти он не может. «Выплаты» и «Касса бухгалтера» скрыты, данные сохранены'}</p></div>
        <button type="button" role="switch" aria-checked={works === 'on'} aria-label="Аккаунт бухгалтера" disabled={busy} onClick={() => void run(() => switchPayer(works !== 'on'))} className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors ${works === 'on' ? 'bg-accent-600' : 'bg-zinc-300'}`}><span className={`absolute left-[2px] top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-transform ${works === 'on' ? 'translate-x-5' : ''}`} /></button>
      </div>}
      {list.map(a => row(a, sure === a.user_id ? <button type="button" disabled={busy} onClick={() => void run(() => removePayer(a.user_id))} className="h-8 shrink-0 rounded-full bg-red-50 px-3 text-[13px] font-medium text-red-600">Точно удалить?</button> : <button type="button" onClick={() => setSure(a.user_id)} className="shrink-0 py-1.5 text-[13px] text-zinc-500">Удалить</button>))}
      {open && <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault(); void run(() => addPayer(email, password)); }}>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="off" placeholder="Email бухгалтера" aria-label="Email бухгалтера" className={field} />
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" placeholder="Пароль, не короче 10 знаков" aria-label="Пароль бухгалтера" className={field} />
        <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(''); }} className="h-10 flex-1 rounded-full bg-black/[0.05] text-[14px] font-medium text-zinc-900">Отмена</button><button type="submit" disabled={busy || !email.trim() || password.length < 10} className="h-10 flex-1 rounded-full bg-accent-600 text-[14px] font-medium text-white disabled:opacity-40">{busy ? 'Создаю…' : 'Создать вход'}</button></div>
      </form>}
      {error && <p role="alert" className="mt-2 text-[13px] text-red-600">{error}</p>}
    </div>
    {others.length > 0 && <div className={card}><p className="text-[14.5px] font-medium text-zinc-900">Другие аккаунты</p>{others.map(a => row(a))}</div>}
  </>);
}
