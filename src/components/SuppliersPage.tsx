import { keeper, keptOf } from '../lib/keep';
import Bones from './Bones';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCheck, Check, ChevronRight, SlidersHorizontal, MinusCircle, PlusCircle, Mail, Phone, Plus, Search, X } from 'lucide-react';
import { CARS, PARTS, partsOf, allCars, carWords, carsOf, flipCar, hasCars, setAllCars } from '../lib/carMakes';
import { plural } from '../lib/watchdog';
import { sitesOf, typedSites, withSites, withoutSites } from '../lib/sites';
import { takeFocus } from '../lib/focus';
import { GROUP, GROUP_TITLE } from '../lib/sheet';
import SupplierFiles from './SupplierFiles';
import { removeAllFiles } from '../lib/supplierFiles';
import PriceLists from './PriceLists';
import AllStatements from './AllStatements';
import WriteTo from './WriteTo';
import { PlaceCard } from './DeliveryView';
import { ReceiverCard } from './PayoutSheet';
import { PayoutsView } from './PayoutCards';
import { usePayer } from '../lib/payerSwitch';
import SupplierFace from './SupplierFace';
import Segments from './Segments';
import SupplierStatement, { type OpenOrder } from './SupplierStatement';
import { KINDS, PLACES, TRUSTED, addBrands, addSupplier, deleteSupplier, isCalled, isTrusted, loadSuppliers, namesInOrders, newFor, othersOf, sameName, saveSupplier, withoutOther, type Seller, type Supplier, type SupplierEdit } from '../lib/suppliers';

/** The blue mark of a trusted supplier. */
const Mark = ({ size = 17 }: { size?: number }) => <BadgeCheck size={size} role="img" aria-label="Проверенный" className="ml-1 inline shrink-0 fill-accent-600 text-white" />;
/** One minute after the supplier was saved, then it goes away by itself. */
function New({ of }: { of: Supplier }) {
  const [on, setOn] = useState(() => newFor(of) > 0);
  useEffect(() => {
    const left = newFor(of);
    setOn(left > 0);
    if (!(left > 0)) return;
    const t = setTimeout(() => setOn(false), left);
    return () => clearTimeout(t);
  }, [of.created_at]); // eslint-disable-line react-hooks/exhaustive-deps
  return on ? <span className="ml-1.5 inline-block rounded-full bg-emerald-50 px-2 py-0.5 align-middle text-[12px] font-medium leading-4 tracking-normal text-emerald-700">Новый</span> : null;
}
const NO_PLACE = 'no-place';
const kindsOf = (s: Supplier) => KINDS.filter(k => s.kinds.includes(k.id)).map(k => k.label).join(', ');
/** Under the place in the list. */
const tagsOf = (s: Supplier) => [...partsOf(s.kinds), kindsOf(s)].filter(Boolean).join(', ');
const pill = (on: boolean) => `h-9 rounded-full px-3.5 text-[14px] font-medium transition ${on ? 'bg-accent-600 text-white' : 'bg-[#f2f2f7] text-zinc-900 hover:bg-[#e9e9ee]'}`;

/** Section «Поставщики»: first the company is saved, then its card takes sellers, contacts, place, brands and service. */
export default function SuppliersPage({ owner, onOpenOrder }: { owner: string; onOpenOrder?: OpenOrder }) {
  const [list, setList] = useState<Supplier[] | null>(() => keptOf<Supplier[]>(`suppliers|${owner}`) ?? null);
  const [error, setError] = useState('');
  const noPayer = usePayer() === 'off', [opened, setTab] = useState<'list' | 'pay' | 'payouts' | 'delivery' | 'statement'>('pay'), tab = noPayer && opened === 'payouts' ? 'pay' : opened;
  useEffect(() => { const to = takeFocus('pay'); if (to === 'delivery' || to === 'payouts') setTab(to); }, []); // from a notification
  const [counts, setCounts] = useState<{ pay: number; delivery: number }>({ pay: 0, delivery: 0 }); // what waits on the tabs
  const onCounts = useCallback((pay: number, delivery: number) => setCounts(c => ({ pay: pay < 0 ? c.pay : pay, delivery: delivery < 0 ? c.delivery : delivery })), []);
  const [names, setNames] = useState<string[]>(() => keptOf<string[]>(`suppliers|${owner}|names`) ?? []);
  const [q, setQ] = useState(() => takeFocus('supplier') ?? '');
  useEffect(() => { if (q) setTab('list'); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- opened for one supplier: he is in the list
  const [only, setOnly] = useState<string[]>([]); // chosen places and kinds
  const [brandOnly, setBrandOnly] = useState(''); // «Все бренды»
  const [carOnly, setCarOnly] = useState(''); // «Все автомобили»
  const [filter, setFilter] = useState(false); // the panel is open
  useEffect(() => {
    if (!filter) return;
    const off = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest?.('[data-filter]')) setFilter(false); };
    document.addEventListener('pointerdown', off); document.addEventListener('keydown', off);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', off); };
  }, [filter]);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Supplier | null>(null);
  const [fresh, setFresh] = useState(false); // the open one has just been made
  useEffect(() => {
    let on = true;
    // A failed load is tried again by itself, so the section comes back without a reload.
    let again: ReturnType<typeof setTimeout> | undefined;
    const load = () => { const k = keeper(`suppliers|${owner}`, ['suppliers']); loadSuppliers(owner).then(l => { if (on && !k.fresh()) { load(); return; } if (on) { k.put(l); setList(l); setError(''); } }, e => { if (on) { setError((e as Error).message); again = setTimeout(load, 5000); } }); };
    load();
    const kn = keeper(`suppliers|${owner}|names`, ['proforma_items']);
    namesInOrders(owner).then(l => { if (on) { setNames(l); if (l.length) kn.put(l); } }, () => undefined);
    return () => { on = false; clearTimeout(again); };
  }, [owner]);
  const s = q.trim().toLowerCase();
  const shown = useMemo(() => (list ?? []).filter(x => (!s || [x.company, x.nick, ...othersOf(x), x.address, x.service, x.note, ...sitesOf(x), carWords(x.kinds), ...partsOf(x.kinds), ...x.brands, ...x.places, ...x.sellers.flatMap(p => [p.name, p.phone, p.email])].join(' ').toLowerCase().includes(s))
    && (!brandOnly || x.brands.some(b => sameName(b, brandOnly)))
    && (!carOnly || hasCars(x.kinds, carOnly))
    && only.every(o => (o === NO_PLACE && !x.places.length) || x.places.includes(o) || x.kinds.includes(o))), [list, s, only, brandOnly, carOnly]);
  const brands = useMemo(() => { const by = new Map<string, { name: string; n: number }>(); for (const x of list ?? []) for (const b of x.brands) { const k = b.trim().toLowerCase(), v = by.get(k); if (v) v.n++; else by.set(k, { name: b.trim(), n: 1 }); } return [...by.values()].sort((a, b) => a.name.localeCompare(b.name)); }, [list]);
  const put = (x: Supplier) => setList(l => [...(l ?? []).filter(y => y.id !== x.id), x].sort((a, b) => a.company.localeCompare(b.company, 'ru')));
  const missing = names.filter(n => !(list ?? []).some(x => isCalled(x, n)));
  const toggle = (id: string) => setOnly(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]));
  const groups: [string, { id: string; label: string }[]][] = [
    ['Статус', [{ id: TRUSTED, label: 'Проверенные' }]],
    ['Где находится', [...PLACES.map(p => ({ id: p, label: p })), ...((list ?? []).some(x => !x.places.length) || only.includes(NO_PLACE) ? [{ id: NO_PLACE, label: 'Без места' }] : [])]],
    ['Запчасти', PARTS], ['Тип', KINDS],
  ];
  // What is chosen is seen without opening the filter.
  const chosen = [
    ...groups.flatMap(([, l]) => l).filter(o => only.includes(o.id)).map(o => ({ label: o.label, off: () => toggle(o.id) })),
    ...(carOnly ? [{ label: CARS.find(c => c.id === carOnly)?.label ?? '', off: () => setCarOnly('') }] : []),
    ...(brandOnly ? [{ label: brandOnly, off: () => setBrandOnly('') }] : []),
  ];
  const reset = () => { setOnly([]); setCarOnly(''); setBrandOnly(''); };
  const select = 'h-11 min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-right text-[15px] text-accent-600 outline-none [text-align-last:right]';
  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 pb-28 pt-6 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <h1 className="text-[32px] font-bold leading-tight tracking-tight text-zinc-900">Поставщики</h1>
        <Segments label="Раздел" className="w-full max-sm:[&_button]:px-0 max-sm:[&_button]:text-[13px] max-sm:[&_button]:tracking-tight sm:ml-auto sm:w-[560px]" value={tab} onChange={id => { setTab(id); setFilter(false); }} options={([['pay', 'Оплата'], ['payouts', 'Выплаты'], ['delivery', 'Доставка'], ['statement', 'SSOA'], ['list', 'Компании']] as const).filter(([id]) => !(noPayer && id === 'payouts')).map(([id, name]) => ({ id, name, more: (id === 'pay' || id === 'delivery') && counts[id] > 0 && <span className={`ml-1 tabular-nums transition-colors ${tab === id ? 'text-accent-600' : 'text-zinc-400'}`}>{counts[id]}</span> }))} />
      </div>
      {tab === 'payouts' ? <PayoutsView owner={owner} suppliers={list} onOpenOrder={onOpenOrder} /> : tab !== 'list' ? <AllStatements view={tab} owner={owner} suppliers={list} onSupplier={put} onOpenOrder={onOpenOrder} onCounts={onCounts} /> : <>
      <div className="relative mt-5 flex gap-2" data-filter>
        <div className="relative min-w-0 flex-1">
        <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={list?.length ? `Поиск: ${plural(list.length, 'компания', 'компании', 'компаний')}` : 'Поиск'} aria-label="Найти поставщика" className="h-10 w-full rounded-xl bg-black/[0.06] pl-10 pr-9 text-[16px] text-zinc-900 outline-none placeholder:text-zinc-500" />
        {q && <button type="button" onClick={() => setQ('')} title="Очистить поиск" aria-label="Очистить поиск" className="absolute right-2.5 top-1/2 flex h-[18px] w-[18px] -translate-y-1/2 items-center justify-center rounded-full bg-zinc-400 text-white"><X size={11} strokeWidth={3} /></button>}
        </div>
        <button type="button" onClick={() => setFilter(x => !x)} aria-expanded={filter} aria-label="Фильтр" className={`flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-[15px] font-medium transition ${filter || chosen.length ? 'bg-accent-600 text-white' : 'bg-black/[0.06] text-zinc-900 hover:bg-black/[0.09]'}`}><SlidersHorizontal size={17} /><span className="hidden sm:inline">Фильтр</span>{chosen.length > 0 && <span>{chosen.length}</span>}</button>
        <button type="button" onClick={() => setAdding(true)} title="Новый поставщик" aria-label="Новый поставщик" className="flex h-10 shrink-0 items-center gap-1 rounded-xl bg-accent-600 px-3 text-[15px] font-medium text-white transition hover:bg-accent-700 sm:pr-4"><Plus size={19} /><span aria-hidden className="hidden sm:inline">Добавить</span></button>
        {filter && (
          <div role="dialog" aria-label="Фильтр поставщиков" className="dog-menu absolute right-0 top-12 z-30 max-h-[70vh] w-full overflow-y-auto rounded-[20px] bg-white p-4 shadow-[0_0_0_0.5px_rgb(0_0_0_/_0.12),0_16px_48px_rgb(0_0_0_/_0.18)] sm:w-[380px]">
            <div className="flex h-7 items-center justify-between"><p className="text-[17px] font-semibold tracking-tight text-zinc-900">Фильтр</p>{chosen.length > 0 && <button type="button" onClick={reset} className="text-[15px] text-accent-600">Сбросить</button>}</div>
            {groups.map(([title, l]) => <div key={title} className="mt-3.5"><p className="mb-1.5 text-[13px] text-zinc-500">{title}</p><div className="flex flex-wrap gap-2">{l.map(o => <button key={o.id} type="button" aria-pressed={only.includes(o.id)} onClick={() => toggle(o.id)} className={pill(only.includes(o.id))}>{o.label}</button>)}</div></div>)}
            <div className="mt-4 divide-y divide-black/[0.07] border-t border-black/[0.07]">
              <label className="flex items-center gap-3 text-[15px] text-zinc-900">Автомобили<select value={carOnly} onChange={e => setCarOnly(e.target.value)} aria-label="Автомобили" className={select}><option value="">Все</option>{CARS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
              {brands.length > 0 && <label className="flex items-center gap-3 text-[15px] text-zinc-900">Бренд<select value={brands.some(b => sameName(b.name, brandOnly)) ? brandOnly : ''} onChange={e => setBrandOnly(e.target.value)} aria-label="Бренд" className={select}><option value="">Все</option>{brands.map(b => <option key={b.name} value={b.name}>{b.name} ({b.n})</option>)}</select></label>}
            </div>
            <button type="button" onClick={() => setFilter(false)} className="mt-3 h-11 w-full rounded-full bg-accent-600 text-[16px] font-medium text-white transition">Показать: {shown.length}</button>
          </div>
        )}
      </div>
      {chosen.length > 0 && <div data-filter className="mt-3 flex flex-wrap gap-2">{chosen.map(c => <button key={c.label} type="button" onClick={c.off} aria-label={`Убрать фильтр ${c.label}`} className="flex h-8 items-center gap-1.5 rounded-full bg-accent-50 pl-3 pr-2.5 text-[13px] font-medium text-accent-600 transition">{c.label}<X size={13} /></button>)}</div>}

      {error ? <p className="py-16 text-center text-sm text-zinc-500">{error}</p> : !list ? (
        <Bones rows={8} />
      ) : !shown.length ? <div className="py-20 text-center"><p className="text-[20px] font-semibold tracking-tight text-zinc-900">{list.length ? 'Ничего не найдено' : 'Нет поставщиков'}</p><p className="mt-1 text-[15px] text-zinc-500">{list.length ? 'Проверьте слово или уберите фильтры.' : 'Нажмите «+», чтобы добавить первого.'}</p></div> : (
        <div className="mt-5 divide-y divide-black/[0.07] overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]">
          {shown.map(x => { const s0 = x.sellers[0], about = tagsOf(x); return (
            <button key={x.id} type="button" onClick={() => { setFresh(false); setOpen(x); }} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-black/[0.02] sm:px-5">
              <SupplierFace name={x.company} />
              <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-6">
                <span className="block min-w-0 sm:flex-1"><span className="line-clamp-2 break-words text-[16px] font-semibold leading-snug tracking-tight text-zinc-900">{x.company}{isTrusted(x) && <Mark />}<New of={x} /></span>{x.nick && <span className="block truncate text-[14px] text-zinc-500">{x.nick}</span>}</span>
                <span className="block min-w-0 text-[14px] leading-snug sm:w-[42%] sm:shrink-0">
                  <span className={`block truncate ${s0 ? 'text-zinc-700' : 'text-zinc-400'}`}>{s0 ? <>{[s0.name, s0.phone || s0.email].filter(Boolean).join(' · ')}{x.sellers.length > 1 && <span className="text-zinc-400"> +{x.sellers.length - 1}</span>}</> : 'Контакта нет'}</span>
                  <span className={`block truncate ${x.places.length || about ? 'text-zinc-500' : 'text-zinc-400'}`}>{[x.places.join(', '), about].filter(Boolean).join(' · ') || 'Место не указано'}</span>
                </span>
              </span>
              <ChevronRight size={17} className="shrink-0 text-zinc-300" />
            </button>
          ); })}
        </div>
      )}
      {list && missing.length > 0 && (
        <div className="mt-7">
          <h2 className="px-4 text-[13px] font-semibold text-zinc-500">Из ваших заказов</h2>
          <div className="mt-2 flex flex-wrap gap-1.5">{missing.slice(0, 30).map(n => <Quick key={n} name={n} owner={owner} onSaved={x => { put(x); setFresh(true); setOpen(x); }} />)}</div>
        </div>
      )}
      </>}
      {adding && <NewSupplier owner={owner} list={list ?? []} onClose={() => setAdding(false)} onOpen={x => { setAdding(false); setFresh(false); setOpen(x); }} onSaved={x => { put(x); setAdding(false); setFresh(true); setOpen(x); }} />}
      {open && <Card key={open.id} owner={owner} all={list ?? []} onOpenOrder={onOpenOrder} supplier={open} fresh={fresh} onClose={() => setOpen(null)} onChanged={x => { put(x); setOpen(o => (o?.id === x.id ? x : o)); }} onDeleted={() => { setList(l => (l ?? []).filter(y => y.id !== open.id)); setOpen(null); }} />}
    </div>
  );
}

function Quick({ name, owner, onSaved }: { name: string; owner: string; onSaved: (s: Supplier) => void }) {
  const [state, setState] = useState<'' | 'busy' | 'error'>('');
  return <button type="button" disabled={state === 'busy'} onClick={() => { setState('busy'); addSupplier(owner, name).then(onSaved, () => setState('error')); }} className="flex h-9 items-center gap-1.5 rounded-full bg-white pl-3 pr-4 text-[14px] font-medium text-zinc-900 transition hover:bg-white/70 disabled:opacity-50"><Plus size={15} className="text-accent-600" />{name}{state === 'error' && <span className="text-red-500">не сохранился</span>}</button>;
}

const FILL = 'fixed inset-0 z-[150] flex items-end justify-center bg-black/25 sm:items-center sm:p-6';
/** A sheet as on the iPhone: buttons above, grey ground, white groups. */
function Sheet({ title, left, right, onClose, children }: { title: string; left?: ReactNode; right?: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', f); return () => document.removeEventListener('keydown', f); });
  return createPortal(
    <div className={FILL} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={title} className="flex max-h-[94vh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[28px] bg-[#f2f2f7] shadow-[0_24px_64px_rgb(0_0_0_/_0.25)] sm:max-h-[88vh] sm:rounded-[28px]">
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 px-4">{left ?? <span />}{right}</div>
        {children}
      </div>
    </div>, document.body);
}
const TEXT_BUTTON = 'text-[16px] text-accent-600 transition disabled:text-zinc-400';
const Group = ({ title, children }: { title?: string; children: ReactNode }) => <section>{title && <h3 className={GROUP_TITLE}>{title}</h3>}<div className={GROUP}>{children}</div></section>;
/** The name of the field on the left, the field itself without a frame. */
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="flex min-h-[46px] items-center gap-3 px-4"><span className="w-[92px] shrink-0 text-[15px] text-zinc-900">{label}</span>{children}</label>;
const BARE = 'min-w-0 flex-1 bg-transparent py-2.5 text-[16px] text-zinc-900 outline-none placeholder:text-zinc-400 sm:text-[15px]';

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
    <Sheet title="Новый поставщик" onClose={onClose}
      left={<button type="button" onClick={onClose} className={TEXT_BUTTON}>Отмена</button>}
      right={<button type="submit" form="new-supplier" disabled={!name.trim() || busy || !!have} className={`${TEXT_BUTTON} font-semibold`}>{busy ? 'Сохраняю…' : 'Готово'}</button>}>
      <form id="new-supplier" onSubmit={e => { e.preventDefault(); void save(); }} className="px-4 pb-8">
        <div className="flex flex-col items-center pb-6"><SupplierFace name={name} size="lg" /><h2 className="mt-3 text-[22px] font-bold tracking-tight text-zinc-900">Новый поставщик</h2></div>
        <Group>
          <Field label="Компания"><input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={200} placeholder="Название" aria-label="Название компании" className={BARE} /></Field>
          <Field label="Никнейм"><input value={nick} onChange={e => setNick(e.target.value)} maxLength={60} placeholder="Как называете между собой" className={BARE} /></Field>
        </Group>
        {have && <p className="px-4 pt-2.5 text-[13px] text-zinc-500">Уже сохранена. <button type="button" onClick={() => onOpen(have)} className="font-medium text-accent-600">Открыть</button></p>}
        {error && <p className="px-4 pt-2.5 text-[13px] text-red-600">{error}</p>}
      </form>
    </Sheet>
  );
}

const EMPTY: Seller = { name: '', phone: '', email: '' };
const telOf = (s: string) => `tel:${s.replace(/[^+\d]/g, '')}`;
/** The card is read first, like a contact; «Изменить» turns it into a form. */
function Card({ owner, all, onOpenOrder, supplier, fresh, onClose, onChanged, onDeleted }: { owner: string; all: Supplier[]; onOpenOrder?: OpenOrder; supplier: Supplier; /** just made: the form is open at once */ fresh: boolean; onClose: () => void; onChanged: (s: Supplier) => void; onDeleted: () => void }) {
  const [editing, setEditing] = useState(fresh);
  const [marking, setMarking] = useState(false);
  const [allBrands, setAllBrands] = useState(false);
  const [loading, setLoading] = useState(false); // a price list is being written
  const [error, setError] = useState('');
  if (editing) return <Edit owner={owner} supplier={supplier} onDone={s => { if (s) onChanged(s); setEditing(false); }} onDeleted={onDeleted} />;
  // Brands of a loaded price list are kept at once, so the supplier is found by them.
  const fromList = (found: string[]) => { addBrands(owner, supplier.id, found).then(s => { if (s) onChanged(s); }, e => setError((e as Error).message)); };
  /** One thing is changed right in the card, without «Изменить». */
  const change = async (p: Partial<SupplierEdit>) => {
    const { id, updated_at, created_at, ...now } = supplier; void updated_at; void created_at;
    setMarking(true); setError('');
    try { onChanged(await saveSupplier(owner, id, { ...now, ...p })); } catch (e) { setError((e as Error).message); }
    setMarking(false);
  };
  const close = () => { if (!loading) onClose(); };
  const phone = supplier.sellers.find(s => s.phone)?.phone, mail = supplier.sellers.find(s => /@/.test(s.email))?.email;
  const c = 'flex h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl bg-white text-[12px] max-[400px]:text-[11px] max-[350px]:text-[10px] font-medium';
  const action = (name: string, Icon: typeof Phone, href?: string) => { return href ? <a href={href} className={`${c} text-accent-600 transition`}><Icon size={20} />{name}</a> : <span aria-disabled className={`${c} text-zinc-300`}><Icon size={20} />{name}</span>; };
  const row = (name: string, value: ReactNode) => <div className="px-4 py-2.5"><p className="text-[13px] text-zinc-500">{name}</p><div className="whitespace-pre-line break-words text-[16px] leading-snug text-zinc-900">{value}</div></div>;
  const kinds = kindsOf(supplier), note = withoutSites(supplier.note), others = othersOf(supplier).join(', '), about = !!(kinds || supplier.service || note || others), sites = sitesOf(supplier);
  return (
    <Sheet title={supplier.company} onClose={close}
      left={<button type="button" onClick={() => setEditing(true)} disabled={loading} className={TEXT_BUTTON}>Изменить</button>}
      right={<button type="button" onClick={close} disabled={loading} title="Закрыть" aria-label="Закрыть" className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-black/[0.06] text-zinc-600 transition hover:bg-black/[0.1] disabled:opacity-40"><X size={16} /></button>}>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-8">
        <div>
          <div className="flex flex-col items-center text-center"><SupplierFace name={supplier.company} size="lg" /><h2 className="mt-3 max-w-full break-words text-[24px] font-bold leading-tight tracking-tight text-zinc-900">{supplier.company}{isTrusted(supplier) && <Mark size={24} />}<New of={supplier} /></h2>{supplier.nick && <p className="mt-0.5 text-[16px] text-zinc-500">{supplier.nick}</p>}</div>
          <div className="mt-4 flex gap-2 max-[350px]:gap-1">{action('Позвонить', Phone, phone && telOf(phone))}<WriteTo supplier={supplier} className={c} />{action('Почта', Mail, mail && `mailto:${mail.trim()}`)}
            <button type="button" aria-pressed={isTrusted(supplier)} disabled={marking} onClick={() => void change({ kinds: isTrusted(supplier) ? supplier.kinds.filter(k => k !== TRUSTED) : [...supplier.kinds, TRUSTED] })} title={isTrusted(supplier) ? 'Снять отметку' : 'Отметить как проверенного'} className={`flex h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[12px] max-[400px]:text-[11px] max-[350px]:text-[10px] font-medium transition ${isTrusted(supplier) ? 'bg-accent-600 text-white' : 'bg-white text-accent-600'}`}><BadgeCheck size={20} />Проверенный</button></div>
        </div>
        <SupplierStatement owner={owner} supplier={supplier} onOpenOrder={onOpenOrder} />
        <ReceiverCard owner={owner} supplier={supplier} />
        <PlaceCard owner={owner} supplier={supplier} suppliers={all} />
        {supplier.sellers.length > 0 && <Group title="Продавцы">{supplier.sellers.map((s, i) => (
          <div key={i} className="px-4 py-3">
            {s.name && <p className="text-[16px] font-medium leading-snug text-zinc-900">{s.name}</p>}
            {s.phone && <a href={telOf(s.phone)} className="block text-[15px] leading-6 text-accent-600">{s.phone}</a>}
            {s.email && <a href={`mailto:${s.email.trim()}`} className="block break-all text-[15px] leading-6 text-accent-600">{s.email}</a>}
          </div>
        ))}</Group>}
        {sites.length > 0 && <Group title="Сайт">{sites.map(x => <a key={x} href={`https://${x}`} target="_blank" rel="noopener noreferrer" className="block break-all px-4 py-3 text-[16px] leading-snug text-accent-600">{x}</a>)}</Group>}
        <Group title="Где находится"><div role="group" aria-label="Где находится" className="flex gap-2 p-3">{PLACES.map(p => { const on = supplier.places.includes(p); return <button key={p} type="button" aria-pressed={on} disabled={marking} onClick={() => void change({ places: on ? supplier.places.filter(x => x !== p) : [...supplier.places, p] })} className={`min-h-[40px] flex-1 rounded-full px-3 text-[14px] font-medium transition ${on ? 'bg-accent-600 text-white' : 'bg-[#f2f2f7] text-zinc-900'}`}>{p}</button>; })}</div>{supplier.address && row('Адрес', supplier.address)}</Group>
        <Group title="Запчасти"><div role="group" aria-label="Запчасти" className="flex gap-2 p-3">{PARTS.map(p => <button key={p.id} type="button" aria-pressed={supplier.kinds.includes(p.id)} disabled={marking} onClick={() => void change({ kinds: supplier.kinds.includes(p.id) ? supplier.kinds.filter(k => k !== p.id) : [...supplier.kinds, p.id] })} className={`min-h-[40px] flex-1 rounded-full px-3 text-[14px] font-medium transition ${supplier.kinds.includes(p.id) ? 'bg-accent-600 text-white' : 'bg-[#f2f2f7] text-zinc-900'}`}>{p.label}</button>)}</div></Group>
        {supplier.brands.length > 0 && <Group title="Бренды"><div className="flex flex-wrap gap-1.5 p-3.5">{(allBrands ? supplier.brands : supplier.brands.slice(0, 12)).map(b => <span key={b} className="rounded-full bg-[#f2f2f7] px-3 py-1 text-[14px] font-medium text-zinc-900">{b}</span>)}{!allBrands && supplier.brands.length > 12 && <button type="button" onClick={() => setAllBrands(true)} className="rounded-full px-2 py-1 text-[14px] font-medium text-accent-600">Ещё {supplier.brands.length - 12}</button>}</div></Group>}
        {carsOf(supplier.kinds).length > 0 && <Group title="Автомобили"><div className="flex flex-wrap gap-1.5 p-3.5">{(allCars(supplier.kinds) ? [{ id: 'all', label: 'Все марки', makes: '' }] : carsOf(supplier.kinds)).map(c => <span key={c.id} title={c.makes} className="rounded-full bg-[#f2f2f7] px-3 py-1 text-[14px] font-medium text-zinc-900">{c.label}</span>)}</div></Group>}
        {about && <Group>{others && row('Другие названия в заказах', others)}{kinds && row('Тип', kinds)}{supplier.service && row('Сервис', supplier.service)}{note && row('Заметка', note)}</Group>}
        <PriceLists owner={owner} supplier={supplier.id} onBusy={setLoading} onBrands={fromList} />
        <SupplierFiles owner={owner} supplier={supplier.id} />
        {error && <p className="px-4 text-[13px] text-red-600">{error}</p>}
      </div>
    </Sheet>
  );
}

function Edit({ owner, supplier, onDone, onDeleted }: { owner: string; supplier: Supplier; /** null: nothing is changed */ onDone: (s: Supplier | null) => void; onDeleted: () => void }) {
  const [first] = useState<SupplierEdit>(() => { const { id, updated_at, created_at, ...e } = supplier; void id; void updated_at; void created_at; return { ...e, note: withoutSites(e.note), sellers: e.sellers.length ? e.sellers : [EMPTY] }; });
  const [had] = useState(() => sitesOf(supplier).join(', '));
  const [site, setSite] = useState(had);
  const [v, setV] = useState(first);
  const [brand, setBrand] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<'' | 'close' | 'delete'>('');
  const set = (p: Partial<SupplierEdit>) => { setAsk(''); setV(x => ({ ...x, ...p })); };
  const flip = (l: string[], x: string) => (l.includes(x) ? l.filter(y => y !== x) : [...l, x]);
  const withBrand = (text: string) => { const add = text.split(/[,;\n]/).map(b => b.trim()).filter(Boolean); return add.reduce((l, b) => (l.some(y => sameName(y, b)) ? l : [...l, b]), v.brands); };
  const seller = (i: number, p: Partial<Seller>) => set({ sellers: v.sellers.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const dirty = JSON.stringify(v) !== JSON.stringify(first) || !!brand.trim() || site !== had;
  const close = () => { if (busy) return; if (dirty) setAsk('close'); else onDone(null); };
  async function run(f: () => Promise<void>) { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); setAsk(''); setBusy(false); } }
  const save = () => {
    if (!v.company.trim() || busy) return;
    const sites = typedSites(site);
    if (!sites) { setAsk(''); setError('Проверьте сайт. Например: company.com'); return; }
    void run(async () => onDone(await saveSupplier(owner, supplier.id, { ...v, kinds: withSites(v.kinds, sites), brands: withBrand(brand) })));
  };
  const tick = (label: string, on: boolean, go: () => void) => <button key={label} type="button" aria-pressed={on} onClick={go} className="flex min-h-[46px] w-full items-center justify-between px-4 text-left text-[15px] text-zinc-900">{label}{on && <Check size={19} strokeWidth={2.4} className="text-accent-600" />}</button>;
  return (
    <Sheet title={v.company || 'Поставщик'} onClose={close}
      left={<button type="button" onClick={close} disabled={busy} className={TEXT_BUTTON}>Отмена</button>}
      right={<button type="submit" form="supplier-form" disabled={busy || !v.company.trim()} className={`${TEXT_BUTTON} font-semibold`}>{busy ? 'Сохраняю…' : 'Готово'}</button>}>
      <form id="supplier-form" onSubmit={e => { e.preventDefault(); save(); }} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-8 pt-1">
        <Group>
          <Field label="Компания"><input value={v.company} onChange={e => set({ company: e.target.value })} maxLength={200} placeholder="Название" aria-label="Название компании" className={BARE} /></Field>
          <Field label="Никнейм"><input value={v.nick} onChange={e => set({ nick: e.target.value })} maxLength={60} placeholder="Как называете между собой" className={BARE} /></Field>
          <Field label="Сайт"><input inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={site} onChange={e => { setAsk(''); setError(''); setSite(e.target.value); }} maxLength={300} placeholder="company.com" aria-label="Сайт" className={BARE} /></Field>
        </Group>
        {othersOf(v).length > 0 && <Group title="Другие названия в заказах"><div className="flex flex-wrap gap-1.5 p-3.5">{othersOf(v).map(n => <span key={n} className="flex h-8 items-center gap-1 rounded-full bg-[#f2f2f7] pl-3 pr-1.5 text-[14px] font-medium text-zinc-900">{n}<button type="button" onClick={() => set({ kinds: withoutOther(v.kinds, n) })} aria-label={`Убрать название ${n}`} className="rounded-full p-1 text-zinc-400 hover:text-zinc-700"><X size={13} /></button></span>)}</div></Group>}
        <section>
          <h3 className={GROUP_TITLE}>Продавцы</h3>
          <div className="space-y-2.5">
            {v.sellers.map((s, i) => (
              <div key={i} className={GROUP}>
                <div className="flex items-center pr-2"><div className="min-w-0 flex-1"><Field label="Имя"><input value={s.name} onChange={e => seller(i, { name: e.target.value })} placeholder="Продавец" aria-label={`Имя продавца ${i + 1}`} className={BARE} /></Field></div>
                  {(v.sellers.length > 1 || s.name || s.phone || s.email) && <button type="button" onClick={() => set({ sellers: v.sellers.length > 1 ? v.sellers.filter((_, j) => j !== i) : [EMPTY] })} title="Убрать продавца" aria-label={`Убрать продавца ${i + 1}`} className="shrink-0 rounded-full p-1.5 text-red-500"><MinusCircle size={20} /></button>}</div>
                <Field label="Телефон"><input type="tel" value={s.phone} onChange={e => seller(i, { phone: e.target.value })} placeholder="+971" aria-label={`Телефон ${i + 1}`} className={BARE} /></Field>
                <Field label="Почта"><input type="email" value={s.email} onChange={e => seller(i, { email: e.target.value })} placeholder="name@company.com" aria-label={`Почта ${i + 1}`} className={BARE} /></Field>
              </div>
            ))}
            <button type="button" onClick={() => set({ sellers: [...v.sellers, EMPTY] })} className={`${GROUP} flex min-h-[46px] w-full items-center gap-2.5 px-4 text-[15px] text-accent-600`}><PlusCircle size={20} />Добавить продавца</button>
          </div>
        </section>
        <Group title="Где находится"><div className="flex gap-2 p-3">{PLACES.map(p => <button key={p} type="button" aria-pressed={v.places.includes(p)} onClick={() => set({ places: flip(v.places, p) })} className={`min-h-[40px] flex-1 rounded-full px-3 text-[14px] font-medium transition ${v.places.includes(p) ? 'bg-accent-600 text-white' : 'bg-[#f2f2f7] text-zinc-900'}`}>{p}</button>)}</div><Field label="Адрес"><input value={v.address} onChange={e => set({ address: e.target.value })} placeholder="Улица, склад" aria-label="Адрес" className={BARE} /></Field></Group>
        <Group title="Запчасти"><div className="flex gap-2 p-3">{PARTS.map(p => <button key={p.id} type="button" aria-pressed={v.kinds.includes(p.id)} onClick={() => set({ kinds: flip(v.kinds, p.id) })} className={`min-h-[40px] flex-1 rounded-full px-3 text-[14px] font-medium transition ${v.kinds.includes(p.id) ? 'bg-accent-600 text-white' : 'bg-[#f2f2f7] text-zinc-900'}`}>{p.label}</button>)}</div></Group>
        <Group title="Бренды">
          {v.brands.length > 0 && <div className="flex flex-wrap gap-1.5 p-3.5">{v.brands.map(b => <span key={b} className="flex h-8 items-center gap-1 rounded-full bg-[#f2f2f7] pl-3 pr-1.5 text-[14px] font-medium text-zinc-900">{b}<button type="button" onClick={() => set({ brands: v.brands.filter(x => x !== b) })} aria-label={`Убрать бренд ${b}`} className="rounded-full p-1 text-zinc-400 hover:text-zinc-700"><X size={13} /></button></span>)}</div>}
          <div className="flex px-4"><input value={brand} onChange={e => { const t = e.target.value; setAsk(''); if (/[,;]/.test(t)) { set({ brands: withBrand(t) }); setBrand(''); } else setBrand(t); }} onKeyDown={e => { if (e.key === 'Enter' && brand.trim()) { e.preventDefault(); set({ brands: withBrand(brand) }); setBrand(''); } }} placeholder="Добавить бренд" aria-label="Добавить бренд" className={BARE} /></div>
        </Group>
        <Group title="С какими автомобилями работает"><div className="flex flex-wrap gap-2 p-3.5">{[{ id: 'all', label: 'Все марки', makes: '' }, ...CARS].map(c => { const on = c.id === 'all' ? allCars(v.kinds) : hasCars(v.kinds, c.id); return <button key={c.id} type="button" aria-pressed={on} title={c.makes} onClick={() => set({ kinds: c.id === 'all' ? setAllCars(v.kinds, !on) : flipCar(v.kinds, c.id) })} className={`h-9 rounded-full px-3.5 text-[14px] font-medium transition ${on ? 'bg-accent-600 text-white' : 'bg-[#f2f2f7] text-zinc-900'}`}>{c.label}</button>; })}</div></Group>
        <Group title="Тип">{KINDS.map(k => tick(k.label, v.kinds.includes(k.id), () => set({ kinds: flip(v.kinds, k.id) })))}</Group>
        <Group title="Сервис"><textarea value={v.service} onChange={e => set({ service: e.target.value })} rows={2} placeholder="Доставка, отсрочка, возврат" aria-label="Какой сервис дают" className={`${BARE} block w-full resize-none px-4`} /></Group>
        <Group title="Заметка"><textarea value={v.note} onChange={e => set({ note: e.target.value })} rows={3} aria-label="Заметка" className={`${BARE} block w-full resize-none px-4`} /></Group>
        <Group><button type="button" onClick={() => setAsk('delete')} disabled={busy} className="min-h-[46px] w-full text-center text-[16px] text-red-600">Удалить поставщика</button></Group>
      </form>
      {(error || ask) && <div className="shrink-0 border-t border-black/[0.08] bg-white px-4 py-3.5">
        {error && !ask && <p className="text-[14px] text-red-600">{error}</p>}
        {ask && <><p className="text-center text-[14px] text-zinc-600">{ask === 'delete' ? 'Поставщик, его прайс-листы и файлы будут удалены навсегда.' : 'Изменения не сохранены.'}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setAsk('')} className="h-11 flex-1 rounded-full bg-black/[0.05] text-[16px] font-medium text-zinc-900 transition">Остаться</button>
            <button type="button" disabled={busy} onClick={() => { if (ask === 'delete') void run(async () => { await removeAllFiles(owner, supplier.id); await deleteSupplier(owner, supplier.id); onDeleted(); }); else onDone(null); }} className="h-11 flex-1 rounded-full bg-red-600 text-[16px] font-medium text-white transition disabled:opacity-40">{ask === 'delete' ? 'Удалить' : 'Не сохранять'}</button>
          </div></>}
      </div>}
    </Sheet>
  );
}
