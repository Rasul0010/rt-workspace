import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Mail, Phone, Plus, Search, Trash2, X } from 'lucide-react';
import { takeFocus } from '../lib/focus';
import SupplierFiles from './SupplierFiles';
import { removeAllFiles } from '../lib/supplierFiles';
import PriceLists from './PriceLists';
import { KINDS, PLACES, addBrands, addSupplier, deleteSupplier, isCalled, loadSuppliers, namesInOrders, sameName, saveSupplier, type Seller, type Supplier, type SupplierEdit } from '../lib/suppliers';

const INPUT = 'w-full rounded-[10px] border border-transparent bg-black/[0.05] px-3 py-2 text-[16px] outline-none transition-all placeholder:text-zinc-400 focus:border-accent-500 focus:bg-white focus:ring-4 focus:ring-accent-500/15 sm:text-[13px]';
const COLS = 'lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_110px_minmax(0,1.2fr)_16px]';
const kindsOf = (s: Supplier) => KINDS.filter(k => s.kinds.includes(k.id)).map(k => k.label).join(', ');
const chip = (on: boolean) => `h-8 rounded-full px-3.5 text-[13px] font-medium transition-colors ${on ? 'bg-accent-600 text-white' : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.08]'}`;
const dash = <span className="text-zinc-300">—</span>;

/** Section «Поставщики»: first the company is saved, then its card takes sellers, contacts, place, brands and service. */
export default function SuppliersPage({ owner }: { owner: string }) {
  const [list, setList] = useState<Supplier[] | null>(null);
  const [error, setError] = useState('');
  const [names, setNames] = useState<string[]>([]);
  const [q, setQ] = useState(() => takeFocus('supplier') ?? '');
  const [only, setOnly] = useState<string[]>([]); // chosen places and kinds
  const [brandOnly, setBrandOnly] = useState(''); // «Все бренды»
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Supplier | null>(null);
  useEffect(() => {
    let on = true;
    // A failed load is tried again by itself, so the section comes back without a reload.
    let again: ReturnType<typeof setTimeout> | undefined;
    const load = () => { loadSuppliers(owner).then(l => { if (on) { setList(l); setError(''); } }, e => { if (on) { setError((e as Error).message); again = setTimeout(load, 5000); } }); };
    load();
    namesInOrders(owner).then(l => { if (on) setNames(l); }, () => undefined);
    return () => { on = false; clearTimeout(again); };
  }, [owner]);
  const s = q.trim().toLowerCase();
  const shown = useMemo(() => (list ?? []).filter(x => (!s || [x.company, x.nick, x.address, x.service, x.note, ...x.brands, ...x.places, ...x.sellers.flatMap(p => [p.name, p.phone, p.email])].join(' ').toLowerCase().includes(s))
    && (!brandOnly || x.brands.some(b => sameName(b, brandOnly)))
    && only.every(o => x.places.includes(o) || x.kinds.includes(o))), [list, s, only, brandOnly]);
  const brands = useMemo(() => { const by = new Map<string, { name: string; n: number }>(); for (const x of list ?? []) for (const b of x.brands) { const k = b.trim().toLowerCase(), v = by.get(k); if (v) v.n++; else by.set(k, { name: b.trim(), n: 1 }); } return [...by.values()].sort((a, b) => a.name.localeCompare(b.name)); }, [list]);
  const put = (x: Supplier) => setList(l => [...(l ?? []).filter(y => y.id !== x.id), x].sort((a, b) => a.company.localeCompare(b.company, 'ru')));
  const missing = names.filter(n => !(list ?? []).some(x => isCalled(x, n)));
  const toggle = (id: string) => setOnly(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]));
  return (
    <div className="mx-auto w-full max-w-[1500px] px-3 pb-10 pt-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-zinc-900">Поставщики</h1>
          <p className="text-[13px] text-zinc-500">{list ? `Сохранено: ${list.length}` : 'Компании, продавцы, бренды и сервис'}</p>
        </div>
        <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-full bg-accent-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-accent-700 disabled:opacity-40"><Plus size={15} />Новый поставщик</button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Компания, никнейм, бренд, телефон" aria-label="Найти поставщика" className={`${INPUT} pl-9 pr-8`} />
          {q && <button type="button" onClick={() => setQ('')} title="Очистить поиск" aria-label="Очистить поиск" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"><X size={14} /></button>}
        </div>
        {brands.length > 0 && <select value={brands.some(b => sameName(b.name, brandOnly)) ? brandOnly : ''} onChange={e => setBrandOnly(e.target.value)} aria-label="Бренд" className={`h-9 max-w-[200px] rounded-[10px] border px-2.5 text-[13px] outline-none focus:border-accent-500 ${brandOnly ? 'border-accent-500 bg-white font-medium text-zinc-900' : 'border-transparent bg-black/[0.05] text-zinc-600'}`}><option value="">Все бренды</option>{brands.map(b => <option key={b.name} value={b.name}>{b.name} ({b.n})</option>)}</select>}
        {[...PLACES.map(p => ({ id: p, label: p })), ...KINDS].map(o => <button key={o.id} type="button" aria-pressed={only.includes(o.id)} onClick={() => toggle(o.id)} className={chip(only.includes(o.id))}>{o.label}</button>)}
      </div>

      {error ? <p className="py-16 text-center text-sm text-zinc-500">{error}</p> : !list ? (
        <div className="flex h-40 items-center justify-center"><div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-700" /></div>
      ) : !shown.length ? <p className="py-16 text-center text-sm text-zinc-400">{list.length ? 'Ничего не найдено' : 'Пока никого нет. Нажмите «Новый поставщик»'}</p> : (
        <div className="mt-4 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
          <div className={`hidden items-center gap-x-4 border-b border-zinc-100 px-5 py-3 text-[12px] font-medium text-zinc-400 lg:grid ${COLS}`}><span>Компания</span><span>Продавец</span><span>Где находится</span><span>Бренды</span><span>Тип</span><span>Сервис</span><span /></div>
          {shown.map(x => (
            <button key={x.id} type="button" onClick={() => setOpen(x)} className={`group grid w-full grid-cols-1 items-center gap-x-4 gap-y-1 border-t border-zinc-100 px-5 py-3.5 text-left text-[13px] text-zinc-600 first:border-t-0 hover:bg-zinc-50 ${COLS}`}>
              <span className="min-w-0"><span className="block truncate text-[15px] font-semibold text-zinc-900">{x.company}</span>{x.nick && <span className="block truncate text-[12.5px] text-zinc-500">{x.nick}</span>}</span>
              <span className="min-w-0">{x.sellers.length ? <><span className="block truncate text-zinc-800">{x.sellers[0].name || x.sellers[0].phone || x.sellers[0].email}{x.sellers.length > 1 && <span className="text-zinc-400"> и ещё {x.sellers.length - 1}</span>}</span><span className="block truncate text-[12px] text-zinc-400">{[x.sellers[0].name && x.sellers[0].phone, x.sellers[0].email].filter(Boolean).join(' · ')}</span></> : dash}</span>
              <span className={`min-w-0 truncate ${x.places.length || x.address ? '' : 'hidden lg:block'}`} title={x.address || undefined}>{x.places.join(', ') || x.address || dash}</span>
              <span className={`min-w-0 truncate ${x.brands.length ? '' : 'hidden lg:block'}`} title={x.brands.join(', ')}>{x.brands.join(', ') || dash}</span>
              <span className={x.kinds.length ? '' : 'hidden lg:block'}>{kindsOf(x) || dash}</span>
              <span className={`min-w-0 truncate ${x.service ? '' : 'hidden lg:block'}`} title={x.service}>{x.service || dash}</span>
              <ChevronRight size={15} className="hidden text-zinc-300 group-hover:text-zinc-600 lg:block" />
            </button>
          ))}
        </div>
      )}
      {list && missing.length > 0 && (
        <div className="mt-5">
          <p className="px-1 text-[12.5px] text-zinc-500">Есть в заказах, но ещё не сохранены. Нажмите, чтобы сохранить:</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{missing.slice(0, 30).map(n => <Quick key={n} name={n} owner={owner} onSaved={x => { put(x); setOpen(x); }} />)}</div>
        </div>
      )}
      {adding && <NewSupplier owner={owner} list={list ?? []} onClose={() => setAdding(false)} onOpen={x => { setAdding(false); setOpen(x); }} onSaved={x => { put(x); setAdding(false); setOpen(x); }} />}
      {open && <Card key={open.id} owner={owner} supplier={open} onClose={() => setOpen(null)} onChanged={put} onSaved={x => { put(x); setOpen(null); }} onDeleted={() => { setList(l => (l ?? []).filter(y => y.id !== open.id)); setOpen(null); }} />}
    </div>
  );
}

function Quick({ name, owner, onSaved }: { name: string; owner: string; onSaved: (s: Supplier) => void }) {
  const [state, setState] = useState<'' | 'busy' | 'error'>('');
  return <button type="button" disabled={state === 'busy'} onClick={() => { setState('busy'); addSupplier(owner, name).then(onSaved, () => setState('error')); }} className="flex h-8 items-center gap-1 rounded-full bg-white px-3 text-[13px] text-zinc-700 shadow-[0_1px_2px_rgb(0_0_0_/_0.06)] hover:bg-zinc-50 disabled:opacity-50"><Plus size={13} className="text-zinc-400" />{name}{state === 'error' && <span className="text-red-500">не сохранился</span>}</button>;
}

function Window({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', f); return () => document.removeEventListener('keydown', f); });
  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-end justify-center bg-zinc-900/30 sm:items-center sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={title} className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex shrink-0 items-start gap-3 border-b border-zinc-100 px-5 pb-3.5 pt-4">
          <div className="min-w-0 flex-1"><h2 className="truncate text-base font-semibold text-zinc-900">{title}</h2>{sub && <p className="text-[12.5px] text-zinc-500">{sub}</p>}</div>
          <button type="button" onClick={onClose} aria-label="Закрыть" className="rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>, document.body);
}

function NewSupplier({ owner, list, onClose, onOpen, onSaved }: { owner: string; list: Supplier[]; onClose: () => void; onOpen: (s: Supplier) => void; onSaved: (s: Supplier) => void }) {
  const [name, setName] = useState('');
  const [nick, setNick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const have = list.find(x => isCalled(x, name));
  async function save() {
    if (!name.trim() || busy || have) return;
    setBusy(true); setError('');
    try { onSaved(await addSupplier(owner, name, nick)); } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <Window title="Новый поставщик" sub="Сначала сохраните компанию, остальное добавите в её карточке" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <div className="px-5 py-4">
          <label className="block text-[12.5px] text-zinc-500">Название компании<input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={200} className={`${INPUT} mt-1 text-zinc-900`} /></label>
          <label className="mt-3 block text-[12.5px] text-zinc-500">Никнейм<input value={nick} onChange={e => setNick(e.target.value)} maxLength={60} placeholder="Как называете между собой" className={`${INPUT} mt-1 text-zinc-900`} /></label>
          {have && <p className="mt-2 text-[12.5px] text-zinc-600">Уже сохранена. <button type="button" onClick={() => onOpen(have)} className="font-medium text-accent-600 hover:underline">Открыть</button></p>}
          {error && <p className="mt-2 text-[12.5px] text-red-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-zinc-100 px-5 py-3.5">
          <button type="button" onClick={onClose} className="rounded-full bg-black/[0.05] px-4 py-2 text-[13px] font-medium text-zinc-700 hover:bg-black/[0.08]">Отмена</button>
          <button type="submit" disabled={!name.trim() || busy || !!have} className="rounded-full bg-accent-600 px-5 py-2 text-[13px] font-medium text-white hover:bg-accent-700 disabled:opacity-40">{busy ? 'Сохраняю…' : 'Сохранить'}</button>
        </div>
      </form>
    </Window>
  );
}

const EMPTY: Seller = { name: '', phone: '', email: '' };
function Card({ owner, supplier, onClose, onChanged, onSaved, onDeleted }: { owner: string; supplier: Supplier; onClose: () => void; onChanged: (s: Supplier) => void; onSaved: (s: Supplier) => void; onDeleted: () => void }) {
  const [first, setFirst] = useState<SupplierEdit>(() => { const { id, updated_at, ...e } = supplier; void id; void updated_at; return { ...e, sellers: e.sellers.length ? e.sellers : [EMPTY] }; });
  const [v, setV] = useState(first);
  const [brand, setBrand] = useState('');
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState({ prices: false, files: false }); // a price list or files are being written
  const loading = writing.prices || writing.files;
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<'' | 'close' | 'delete'>('');
  const set = (p: Partial<SupplierEdit>) => { setAsk(''); setV(x => ({ ...x, ...p })); };
  const flip = (l: string[], x: string) => (l.includes(x) ? l.filter(y => y !== x) : [...l, x]);
  const withBrand = (text: string) => { const add = text.split(/[,;\n]/).map(b => b.trim()).filter(Boolean); return add.reduce((l, b) => (l.some(y => sameName(y, b)) ? l : [...l, b]), v.brands); };
  const seller = (i: number, p: Partial<Seller>) => set({ sellers: v.sellers.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const dirty = JSON.stringify(v) !== JSON.stringify(first) || !!brand.trim();
  const close = () => { if (busy || loading) return; if (dirty) setAsk('close'); else onClose(); };
  async function run(f: () => Promise<void>) { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); setAsk(''); setBusy(false); } }
  const save = () => { if (v.company.trim() && !busy) void run(async () => onSaved(await saveSupplier(owner, supplier.id, { ...v, brands: withBrand(brand) }))); };
  // Brands of a loaded price list are kept at once, so the supplier is found by them.
  const fromList = (found: string[]) => { addBrands(owner, supplier.id, found).then(s => { if (!s) return; onChanged(s); setFirst(f => ({ ...f, brands: s.brands })); setV(x => ({ ...x, brands: [...x.brands, ...s.brands.filter(b => !first.brands.some(y => sameName(y, b)) && !x.brands.some(y => sameName(y, b)))] })); }, e => setError((e as Error).message)); };
  const label = 'mb-1 block text-[12.5px] text-zinc-500';
  return (
    <Window title={v.company || 'Поставщик'} sub={v.nick || undefined} onClose={close}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <label className="block"><span className={label}>Название компании</span><input value={v.company} onChange={e => set({ company: e.target.value })} maxLength={200} className={INPUT} /></label>
          <label className="block"><span className={label}>Никнейм</span><input value={v.nick} onChange={e => set({ nick: e.target.value })} maxLength={60} placeholder="Как называете между собой" className={INPUT} /></label>
          <div>
            <span className={label}>Продавцы и контакты</span>
            <div className="space-y-2">
              {v.sellers.map((s, i) => (
                <div key={i} className="rounded-xl bg-zinc-50 p-2.5">
                  <div className="flex gap-2">
                    <input value={s.name} onChange={e => seller(i, { name: e.target.value })} placeholder="Имя продавца" aria-label={`Имя продавца ${i + 1}`} className={INPUT} />
                    {(v.sellers.length > 1 || s.name || s.phone || s.email) && <button type="button" onClick={() => set({ sellers: v.sellers.length > 1 ? v.sellers.filter((_, j) => j !== i) : [EMPTY] })} title="Убрать продавца" aria-label={`Убрать продавца ${i + 1}`} className="shrink-0 rounded-full px-2 text-zinc-400 hover:text-zinc-700"><X size={15} /></button>}
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <span className="flex items-center gap-1"><input type="tel" value={s.phone} onChange={e => seller(i, { phone: e.target.value })} placeholder="Телефон" aria-label={`Телефон ${i + 1}`} className={INPUT} />{s.phone.trim() && <a href={`tel:${s.phone.replace(/[^+\d]/g, '')}`} title="Позвонить" aria-label="Позвонить" className="shrink-0 rounded-full p-2 text-accent-600 hover:bg-zinc-100"><Phone size={15} /></a>}</span>
                    <span className="flex items-center gap-1"><input type="email" value={s.email} onChange={e => seller(i, { email: e.target.value })} placeholder="Почта" aria-label={`Почта ${i + 1}`} className={INPUT} />{/@/.test(s.email) && <a href={`mailto:${s.email.trim()}`} title="Написать" aria-label="Написать на почту" className="shrink-0 rounded-full p-2 text-accent-600 hover:bg-zinc-100"><Mail size={15} /></a>}</span>
                  </div>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => set({ sellers: [...v.sellers, EMPTY] })} className="mt-2 flex items-center gap-1 text-[13px] font-medium text-accent-600 hover:underline"><Plus size={14} />Добавить продавца</button>
          </div>
          <div>
            <span className={label}>Где находится (можно оба)</span>
            <div className="flex flex-wrap gap-1.5">{PLACES.map(p => <button key={p} type="button" aria-pressed={v.places.includes(p)} onClick={() => set({ places: flip(v.places, p) })} className={chip(v.places.includes(p))}>{p}</button>)}</div>
            <input value={v.address} onChange={e => set({ address: e.target.value })} placeholder="Адрес" aria-label="Адрес" className={`${INPUT} mt-2`} />
          </div>
          <div>
            <span className={label}>Бренды</span>
            {v.brands.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5">{v.brands.map(b => <span key={b} className="flex h-7 items-center gap-1 rounded-full bg-accent-50 pl-3 pr-1.5 text-[12.5px] font-medium text-accent-600">{b}<button type="button" onClick={() => set({ brands: v.brands.filter(x => x !== b) })} aria-label={`Убрать бренд ${b}`} className="rounded-full p-0.5 hover:bg-white"><X size={12} /></button></span>)}</div>}
            <input value={brand} onChange={e => { const t = e.target.value; setAsk(''); if (/[,;]/.test(t)) { set({ brands: withBrand(t) }); setBrand(''); } else setBrand(t); }} onKeyDown={e => { if (e.key === 'Enter' && brand.trim()) { e.preventDefault(); set({ brands: withBrand(brand) }); setBrand(''); } }} placeholder="Напишите бренд и нажмите Enter" aria-label="Добавить бренд" className={INPUT} />
          </div>
          <div>
            <span className={label}>Кто они</span>
            <div className="flex flex-wrap gap-1.5">{KINDS.map(k => <button key={k.id} type="button" aria-pressed={v.kinds.includes(k.id)} onClick={() => set({ kinds: flip(v.kinds, k.id) })} className={chip(v.kinds.includes(k.id))}>{k.label}</button>)}</div>
          </div>
          <PriceLists owner={owner} supplier={supplier.id} onBusy={prices => setWriting(w => ({ ...w, prices }))} onBrands={fromList} />
          <SupplierFiles owner={owner} supplier={supplier.id} onBusy={files => setWriting(w => ({ ...w, files }))} />
          <label className="block"><span className={label}>Какой сервис дают</span><textarea value={v.service} onChange={e => set({ service: e.target.value })} rows={2} placeholder="Доставка, отсрочка, возврат…" className={`${INPUT} resize-none`} /></label>
          <label className="block"><span className={label}>Заметка</span><textarea value={v.note} onChange={e => set({ note: e.target.value })} rows={2} className={`${INPUT} resize-none`} /></label>
        </div>
        {error && <p className="shrink-0 px-5 pb-2 text-[12.5px] text-red-600">{error}</p>}
        <div className="flex shrink-0 items-center gap-2 border-t border-zinc-100 px-5 py-3.5">
          {ask ? <>
            <span className="min-w-0 flex-1 text-[13px] text-zinc-700">{ask === 'delete' ? 'Удалить поставщика, его прайс-листы и файлы навсегда?' : 'Изменения не сохранены'}</span>
            <button type="button" onClick={() => setAsk('')} className="rounded-full bg-black/[0.05] px-4 py-2 text-[13px] font-medium text-zinc-700 hover:bg-black/[0.08]">Остаться</button>
            <button type="button" disabled={busy} onClick={() => { if (ask === 'delete') void run(async () => { await removeAllFiles(owner, supplier.id); await deleteSupplier(owner, supplier.id); onDeleted(); }); else onClose(); }} className="rounded-full bg-red-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-red-700 disabled:opacity-40">{ask === 'delete' ? 'Удалить' : 'Не сохранять'}</button>
          </> : <>
            <button type="button" onClick={() => setAsk('delete')} disabled={loading} title="Удалить поставщика" aria-label="Удалить поставщика" className="rounded-full p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={16} /></button>
            <button type="button" onClick={close} className="ml-auto rounded-full bg-black/[0.05] px-4 py-2 text-[13px] font-medium text-zinc-700 hover:bg-black/[0.08]">Закрыть</button>
            <button type="submit" disabled={busy || loading || !v.company.trim()} className="rounded-full bg-accent-600 px-5 py-2 text-[13px] font-medium text-white hover:bg-accent-700 disabled:opacity-40">{busy ? 'Сохраняю…' : 'Сохранить'}</button>
          </>}
        </div>
      </form>
    </Window>
  );
}
