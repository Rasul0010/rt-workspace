import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, LogOut, RefreshCw } from 'lucide-react';
import { payerCancelled, payerList, type Cancelled, type PayerRow } from '../lib/payouts';
import { enablePush, pushState, type PushState } from '../lib/push';
import LangSwitch from './LangSwitch';
import PayoutCards, { CancelledList } from './PayoutCards';

// The page of the bookkeeper: whom to pay and how much. No supplier and no order: they are not sent to him at all.

export default function PayerPage({ onLogout }: { onLogout: () => void }) {
  const [list, setList] = useState<PayerRow[] | null>(null), [off, setOff] = useState<Cancelled[]>([]), [error, setError] = useState(''), [push, setPush] = useState<PushState | null>(null), [bell, setBell] = useState<'' | 'wait' | 'done'>('');
  const ring = async () => { setBell('wait'); setError(''); try { await enablePush(); setPush('on'); setBell('done'); } catch (e) { setBell(''); setError((e as Error).message); void pushState().then(setPush, () => undefined); } };
  const load = useCallback(async () => { try { const [l, gone] = await Promise.all([payerList(), payerCancelled()]); setList(l); setOff(gone); setError(''); return true; } catch (e) { setError((e as Error).message); return false; } }, []);
  // The button turns while it loads, then says that it is fresh. At least half a second, or the turn is not seen.
  const [fresh, setFresh] = useState<'' | 'wait' | 'done'>(''), hide = useRef(0);
  useEffect(() => () => clearTimeout(hide.current), []);
  const refresh = async () => { clearTimeout(hide.current); setFresh('wait'); const [ok] = await Promise.all([load(), new Promise(r => setTimeout(r, 500))]); setFresh(ok ? 'done' : ''); if (ok) hide.current = window.setTimeout(() => setFresh(''), 2500); };
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') void load(); };
    f(); const t = setInterval(f, 60000); document.addEventListener('visibilitychange', f); void pushState().then(setPush, () => undefined);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [load]);
  const act = async (f: () => Promise<void>) => { setError(''); try { await f(); await load(); return true; } catch (e) { await load(); setError((e as Error).message); return false; } };
  const icon = 'flex h-10 w-10 max-[400px]:w-8 items-center justify-center rounded-full text-zinc-500 transition hover:bg-black/[0.05] hover:text-zinc-900';
  return (
    <div className="min-h-screen bg-[#f2f2f7] font-pro">
      <main className="mx-auto max-w-[960px] px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))]">
        <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><h1 className="text-[24px] max-[400px]:text-[20px] sm:text-[28px] font-bold tracking-tight text-zinc-900">Выплаты</h1><div className="flex items-center gap-1"><LangSwitch className="max-sm:[&_button]:px-2 max-[400px]:[&_button]:px-1 max-[400px]:[&_button]:text-[12px]" /><button type="button" disabled={fresh === 'wait'} onClick={() => void refresh()} title="Обновить" aria-label="Обновить" className={icon}>{fresh === 'done' ? <Check size={21} className="text-accent-600" /> : <RefreshCw size={19} className={fresh === 'wait' ? 'animate-spin' : ''} />}</button><button type="button" onClick={onLogout} title="Выйти" aria-label="Выйти" className={icon}><LogOut size={19} /></button></div></header>
        <div role="status" className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex justify-center">{fresh === 'done' && <span className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-4 py-2 text-[15px] font-medium text-white shadow-lg"><Check size={17} />Обновлено</span>}</div>
        <CancelledList list={off} />
        <PayoutCards list={list} act={act} notes={<>
        {push === 'off' && <button type="button" disabled={bell === 'wait'} onClick={() => void ring()} className="mt-3 flex min-h-[48px] w-full items-center gap-2.5 rounded-[18px] bg-white px-4 text-left text-[15px] font-medium text-accent-700"><Bell size={18} />{bell === 'wait' ? 'Включаю уведомления…' : 'Включить уведомления о новых выплатах'}</button>}
        {push === 'on' && bell === 'done' && <p role="status" className="mt-3 flex min-h-[48px] items-center gap-2.5 rounded-[18px] bg-white px-4 text-[15px] font-medium text-accent-700"><Check size={18} />Уведомления включены</p>}
        {push === 'blocked' && <p className="mt-3 rounded-[18px] bg-white px-4 py-3 text-[14px] leading-snug text-zinc-500">Уведомления запрещены. Разрешите их для этого сайта в настройках телефона или браузера</p>}
        {push === 'need-install' && <p className="mt-3 rounded-[18px] bg-white px-4 py-3 text-[14px] leading-snug text-zinc-500">Чтобы приходили уведомления, добавьте сайт на экран «Домой» и откройте его оттуда</p>}
          {error && <p role="alert" className="mt-3 text-[14px] text-red-600">{error}</p>}
        </>} />
      </main>
    </div>
  );
}
