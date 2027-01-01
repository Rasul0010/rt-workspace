import { forget } from '../lib/keep';
import Bones from './Bones';
import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Contact, Package, FileText, Settings, Users, ArrowLeft, Monitor, Smartphone, LogOut, Lock, X, Calculator, RefreshCw, Eye, Wallet, ClipboardList, ScrollText, UsersRound, Boxes, PieChart } from 'lucide-react';
import { checkSection } from '../lib/sectionCode';
import { supabase } from '../lib/supabase';
import { requestOpenArchive, requestOpenProforma, requestNewSmeta } from '../lib/openProforma';
import { openOrder } from '../lib/openOrder';
import type { DeviceMode } from '../App';
import NotificationBell from './NotificationBell';
import type { Target } from '../lib/watchdog';
import type { Place } from '../lib/dogActions';
import { requestFocus, takeOpenFromUrl, parseOpen, type FocusKind } from '../lib/focus';
import type { Role } from './LoginPage';

// Pages load on first open: the site starts faster. The rest come one by one while the site is idle, so a section opens at once.
const pages = {
  ProductsPage: () => import('./ProductsPage'),
  RequestsPage: () => import('./RequestsPage'),
  SmetaPage: () => import('./SmetaPage'),
  OrdersPage: () => import('./OrdersPage'),
  InvoicePage: () => import('./InvoicePage'),
  DeliveryPage: () => import('./DeliveryPage'),
  AccountantPage: () => import('./AccountantPage'),
  SettingsPage: () => import('./SettingsPage'),
  ClientsPage: () => import('./ClientsPage'),
  SuppliersPage: () => import('./SuppliersPage'),
  WatchDog: () => import('./WatchDog'),
};
const idle = () => new Promise<void>(r => { if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: 4000 }); else setTimeout(r, 400); });
async function fetchPages() {
  for (const p of [pages.OrdersPage, pages.SuppliersPage, pages.ClientsPage, pages.InvoicePage, pages.SmetaPage, pages.ProductsPage, pages.RequestsPage]) {
    await idle();
    try { await p(); } catch { return; } // no connection: it loads when it is opened
  }
}
const ProductsPage = lazy(pages.ProductsPage);
const RequestsPage = lazy(pages.RequestsPage);
const SmetaPage = lazy(pages.SmetaPage);
const OrdersPage = lazy(pages.OrdersPage);
const InvoicePage = lazy(pages.InvoicePage);
const DeliveryPage = lazy(pages.DeliveryPage);
const AccountantPage = lazy(pages.AccountantPage);
const SettingsPage = lazy(pages.SettingsPage);
const ClientsPage = lazy(pages.ClientsPage);
const SuppliersPage = lazy(pages.SuppliersPage);
const WatchDog = lazy(pages.WatchDog);
type StaffRole = Exclude<Role, 'supplier'>;

type Tab = 'accountant' | 'clients' | 'products' | 'orders' | 'smeta' | 'invoice' | 'delivery' | 'requests' | 'suppliers';

const PROTECTED_TABS: Tab[] = ['accountant', 'delivery'];

interface Props {
  onLogout: () => void;
  deviceMode: DeviceMode;
  onChangeDevice: (m: DeviceMode) => void;
  role: StaffRole;
}

function buildTabs(role: StaffRole): { id: Tab; label: string; icon: (size: number) => React.ReactNode }[] {
  if (role === 'assistant') {
    return [
      { id: 'orders',     label: 'Заказы',        icon: (s) => <ScrollText size={s} /> },
      { id: 'requests',   label: 'Запросы',       icon: (s) => <ClipboardList size={s} /> },
      { id: 'clients',    label: 'Клиенты',      icon: (s) => <UsersRound size={s} /> },
      { id: 'products',   label: 'Товары',        icon: (s) => <Boxes size={s} /> },
    ];
  }
  return [
    { id: 'accountant', label: 'Бухгалтер',   icon: (s) => <Wallet size={s} /> },
    { id: 'requests',   label: 'Запросы',     icon: (s) => <ClipboardList size={s} /> },
    { id: 'orders',     label: 'Заказы',      icon: (s) => <ScrollText size={s} /> },
    { id: 'clients',    label: 'Клиенты',     icon: (s) => <UsersRound size={s} /> },
    { id: 'suppliers',  label: 'Поставщики',  icon: (s) => <Contact size={s} /> },
    { id: 'products',   label: 'Товары',      icon: (s) => <Boxes size={s} /> },
    { id: 'delivery',   label: 'Бухгалтерия', icon: (s) => <PieChart size={s} /> },
  ];
}

// Calm colour per section for the header icons: a neutral tile with a muted
// coloured icon at rest, a soft tinted tile when the section is open.
// (Full class strings so Tailwind generates them.)
const TAB_TONE: Record<Tab, { idle: string; active: string }> = {
  accountant: {
    idle: 'bg-zinc-50 text-emerald-600/70 ring-zinc-200 group-hover:text-emerald-600 group-hover:ring-zinc-300',
    active: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  },
  requests: {
    idle: 'bg-zinc-50 text-amber-600/70 ring-zinc-200 group-hover:text-amber-600 group-hover:ring-zinc-300',
    active: 'bg-amber-50 text-amber-700 ring-amber-200',
  },
  smeta: {
    idle: 'bg-zinc-50 text-violet-600/70 ring-zinc-200 group-hover:text-violet-600 group-hover:ring-zinc-300',
    active: 'bg-violet-50 text-violet-700 ring-violet-200',
  },
  orders: {
    idle: 'bg-zinc-50 text-cyan-700/70 ring-zinc-200 group-hover:text-cyan-700 group-hover:ring-zinc-300',
    active: 'bg-cyan-50 text-cyan-800 ring-cyan-200',
  },
  invoice: {
    idle: 'bg-zinc-50 text-cyan-700/70 ring-zinc-200 group-hover:text-cyan-700 group-hover:ring-zinc-300',
    active: 'bg-cyan-50 text-cyan-800 ring-cyan-200',
  },
  clients: {
    idle: 'bg-zinc-50 text-rose-600/70 ring-zinc-200 group-hover:text-rose-600 group-hover:ring-zinc-300',
    active: 'bg-rose-50 text-rose-700 ring-rose-200',
  },
  suppliers: {
    idle: 'bg-zinc-50 text-sky-600/70 ring-zinc-200 group-hover:text-sky-600 group-hover:ring-zinc-300',
    active: 'bg-sky-50 text-sky-700 ring-sky-200',
  },
  products: {
    idle: 'bg-zinc-50 text-orange-600/70 ring-zinc-200 group-hover:text-orange-600 group-hover:ring-zinc-300',
    active: 'bg-orange-50 text-orange-700 ring-orange-200',
  },
  delivery: {
    idle: 'bg-zinc-50 text-teal-600/70 ring-zinc-200 group-hover:text-teal-600 group-hover:ring-zinc-300',
    active: 'bg-teal-50 text-teal-700 ring-teal-200',
  },
};

// «Заказы» = Смета (not confirmed yet) + Счёт (confirmed) in one menu item,
// with a «Сметы | Счета» switch on top.
const isTabActive = (id: Tab, tab: Tab) => id === tab || (id === 'orders' && (tab === 'smeta' || tab === 'invoice'));
const menuTarget = (id: Tab, _tab: Tab): Tab => id; // «Заказы» always opens the combined list

/** The old smeta / invoice lists (archive, trash) inside «Заказы», with a way back to the combined list. */
function OrdersFrame({ tab, onSwitch, children }: { tab: 'smeta' | 'invoice'; onSwitch: (t: Tab) => void; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 flex items-center gap-3 px-4 sm:px-6 pt-3">
        <button onClick={() => onSwitch('orders')}
          className="flex items-center gap-1.5 rounded-xl bg-zinc-100 px-3 py-1.5 text-[13px] font-medium text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900">
          <ArrowLeft size={14} />Все заказы
        </button>
        <span className="text-xs text-zinc-400">{tab === 'smeta' ? 'Заказы в процессе' : 'Подтверждённые заказы'}</span>
      </div>
      <div className="flex-1 min-h-0 flex flex-col">{children}</div>
    </div>
  );
}

interface Stats {
  products: number;
  clients: number;
  activeSmeters: number;
}



export default function Dashboard({ onLogout, deviceMode, onChangeDevice, role }: Props) {
  const [tab, setTab] = useState<Tab>('requests');
  const [history, setHistory] = useState<Tab[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [stats, setStats] = useState<Stats>({ products: 0, clients: 0, activeSmeters: 0 });
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  const [pendingTab, setPendingTab] = useState<Tab | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const passwordRef = useRef<HTMLInputElement>(null);

  const tabs = buildTabs(role);
  const owner = role;

  useEffect(() => {
    Promise.all([
      supabase.from('products').select('*', { count: 'exact', head: true }),
      supabase.from('clients').select('*', { count: 'exact', head: true }).eq('owner', owner),
      supabase.from('proformas').select('*', { count: 'exact', head: true }).eq('confirmed', false).eq('archived', false).eq('owner', owner),
    ]).then(([p, c, s]) => {
      setStats({
        products: p.count ?? 0,
        clients: c.count ?? 0,
        activeSmeters: s.count ?? 0,
      });
    });
  }, [owner, refreshKey]);

  useEffect(() => { const t = setTimeout(() => void fetchPages(), 2500); return () => clearTimeout(t); }, []);

  function navigate(next: Tab) {
    if (next === tab) return;
    if (PROTECTED_TABS.includes(next) && role === 'admin') {
      setPendingTab(next);
      setPasswordInput('');
      setPasswordError(false);
      setShowPasswordModal(true);
      setTimeout(() => passwordRef.current?.focus(), 50);
      return;
    }
    setHistory(h => [...h, tab]);
    setTab(next);
    setShowSettings(false);
  }

  // Notification tap / bell item → that section, opened on the exact item.
  const [dogCall, setDogCall] = useState({ n: 0, what: '' });
  // «Бухгалтер» and «Бухгалтерия» are closed for Джорджик: there he is not on the page at all, so he neither sees nor hears.
  const noDog = PROTECTED_TABS.includes(tab) && !showSettings;
  useEffect(() => { if (noDog) setDogCall({ n: 0, what: '' }); }, [noDog]);
  function openTarget(kind: FocusKind, target: string) {
    if (kind === 'dog') { if (noDog) navigate('requests'); setDogCall(c => ({ n: c.n + 1, what: target })); return; }
    if (kind !== 'pay' || target === 'delivery' || target === 'payouts') requestFocus(kind, target);
    const t: Tab = kind === 'pay' ? 'suppliers' : kind === 'request' ? 'requests' : 'accountant';
    setShowSettings(false);
    if (t === tab) setRefreshKey(k => k + 1); // remount → the page reads the target
    else navigate(t);
  }
  // A finding of the watch dog → that order / request.
  function openFinding(t: NonNullable<Target>) {
    if (t.type === 'request') { openTarget('request', t.id); return; }
    requestOpenProforma(t.id);
    setShowSettings(false);
    const next: Tab = t.confirmed ? 'invoice' : 'smeta';
    if (next === tab) setRefreshKey(k => k + 1);
    else navigate(next);
  }
  // Джорджик goes to a section by himself, but never away from something being typed there.
  const typed = useRef(false);
  useEffect(() => { typed.current = false; }, [tab, refreshKey, showSettings]);
  useEffect(() => {
    const f = (e: Event) => { if (!(e.target as HTMLElement).closest?.('[role=dialog][aria-label="Джорджик"]')) typed.current = true; };
    document.addEventListener('input', f, true);
    return () => document.removeEventListener('input', f, true);
  }, []);
  function dogGo(p: Place, force = false): boolean {
    if ((typed.current || openOrder()?.dirty) && !force) return false;
    if (p.section === 'order') { openFinding({ type: 'order', id: p.focus, confirmed: p.confirmed }); return true; }
    if (p.section === 'back') { if (showSettings) setShowSettings(false); else goBack(true); return true; }
    if (p.section === 'refresh') { refreshPage(); return true; }
    if (p.section === 'settings') { setShowSettings(true); return true; }
    if (p.section === 'archive') { requestOpenArchive(); setShowSettings(false); if (tab === 'invoice') setRefreshKey(k => k + 1); else navigate('invoice'); return true; }
    if (p.section === 'new-order') { requestNewSmeta({ number: '', clientHint: p.focus ?? '' }); setShowSettings(false); if (tab === 'smeta') setRefreshKey(k => k + 1); else navigate('smeta'); return true; }
    if (p.focus) requestFocus(p.section === 'products' ? 'product' : p.section === 'clients' ? 'client' : p.section === 'orders' ? 'orders' : p.section === 'suppliers' ? 'supplier' : 'request', p.focus);
    setShowSettings(false);
    if (p.section === tab) setRefreshKey(k => k + 1);
    else navigate(p.section);
    return true;
  }
  const dogShow = (t: NonNullable<Target>) => { if (typed.current || openOrder()?.dirty) return false; openFinding(t); return true; };
  const dog = role === 'admin' && !noDog && <Suspense fallback={null}><WatchDog owner={owner} aside={tab === 'suppliers'} onOpen={openFinding} onGo={dogGo} onShow={dogShow} call={dogCall} /></Suspense>;
  const openRef = useRef(openTarget);
  openRef.current = openTarget;
  useEffect(() => {
    const first = takeOpenFromUrl();
    if (first) openRef.current(first.kind, first.target);
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      const o = e.data?.type === 'rt-open' ? parseOpen(e.data.url) : null;
      if (o) openRef.current(o.kind, o.target);
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);

  function refreshPage() {
    forget(); // «Обновить» reads everything anew
    setRefreshKey(k => k + 1);
  }

  const checking = useRef(false);
  async function submitPassword() {
    if (checking.current) return;
    checking.current = true;
    let right = false;
    try { right = await checkSection(pendingTab === 'accountant' ? 'accountant' : 'delivery', passwordInput); }
    catch { alert('Не получилось. Проверьте интернет и попробуйте ещё раз'); return; }
    finally { checking.current = false; }
    if (right) {
      setShowPasswordModal(false);
      if (pendingTab) {
        setHistory(h => [...h, tab]);
        setTab(pendingTab);
        setShowSettings(false);
        setPendingTab(null);
      }
    } else {
      setPasswordError(true);
      setPasswordInput('');
      setTimeout(() => passwordRef.current?.focus(), 50);
    }
  }

  function closePasswordModal() {
    setShowPasswordModal(false);
    setPasswordInput('');
    setPasswordError(false);
    setPendingTab(null);
  }

  /** byDog: past «Бухгалтер» and «Бухгалтерия», where he may not go. */
  function goBack(byDog: unknown = false) { // also gets the click event of the button
    const back = byDog === true ? history.filter(t => !PROTECTED_TABS.includes(t)) : history;
    if (back.length === 0) return;
    setHistory(back.slice(0, -1));
    setTab(back[back.length - 1]);
  }

  function renderPage() {
    return <Suspense fallback={<PageLoading />}>{renderTab()}</Suspense>;
  }

  function renderTab() {
    switch (tab) {
      case 'accountant': return <AccountantPage key={`acc-${refreshKey}`} onBack={goBack} owner={owner} onPayouts={() => openTarget('pay', 'payouts')} />;
      case 'clients':    return <ClientsPage key={`cli-${refreshKey}`} owner={owner} />;
      case 'suppliers':  return <SuppliersPage key={`sup-${refreshKey}`} owner={owner}
        onOpenOrder={o => { requestOpenProforma(o.id); navigate(o.confirmed ? 'invoice' : 'smeta'); }} />;
      case 'products':   return <ProductsPage key={`prod-${refreshKey}`} owner={owner} />;
      case 'orders':     return <OrdersPage key={`orders-${refreshKey}`} owner={owner}
        onOpen={p => { requestOpenProforma(p.id); navigate(p.confirmed ? 'invoice' : 'smeta'); }}
        onCreate={() => { requestNewSmeta({ number: '', clientHint: '' }); navigate('smeta'); }}
        onOpenList={w => { if (w === 'invoice') requestOpenArchive(); navigate(w); }} />;
      case 'smeta':      return <OrdersFrame tab="smeta" onSwitch={navigate}><SmetaPage key={`smeta-${refreshKey}`} onConfirmed={() => navigate('orders')} owner={owner} onReturn={goBack} /></OrdersFrame>;
      case 'invoice':    return <OrdersFrame tab="invoice" onSwitch={navigate}><InvoicePage key={`inv-${refreshKey}`} owner={owner} role={role} onReturn={goBack} /></OrdersFrame>;
      case 'requests':   return <RequestsPage key={`req-${refreshKey}`} owner={owner}
        onOpenProforma={p => { requestOpenProforma(p.id); navigate(p.confirmed ? 'invoice' : 'smeta'); }}
        onCreateSmeta={p => { requestNewSmeta(p); navigate('smeta'); }} />;
      case 'delivery':   return <DeliveryPage key={`del-${refreshKey}`} owner={owner}
        onOpenProforma={p => { requestOpenProforma(p.id); navigate('invoice'); }} />;
    }
  }

  if (deviceMode === 'desktop') {
    return <>
      <DesktopLayout
        role={role} tab={tab} history={history} showSettings={showSettings} stats={stats}
        navigate={navigate} goBack={goBack} renderPage={renderPage} refreshPage={refreshPage} openTarget={openTarget}
        onLogout={onLogout} onChangeDevice={onChangeDevice}
        setShowSettings={setShowSettings}
        tabs={tabs}
      />
      {dog}
      {showPasswordModal && <PasswordModal
        value={passwordInput} error={passwordError} inputRef={passwordRef}
        onChange={v => { setPasswordInput(v); setPasswordError(false); }}
        onSubmit={submitPassword} onClose={closePasswordModal}
        title={pendingTab === 'accountant' ? 'Бухгалтер' : 'Бухгалтерия'}
      />}
    </>;
  }

  return <>
    <MobileLayout
      role={role} tab={tab} history={history} showSettings={showSettings} stats={stats}
      navigate={navigate} goBack={goBack} renderPage={renderPage} refreshPage={refreshPage} openTarget={openTarget}
      onLogout={onLogout} onChangeDevice={onChangeDevice}
      setShowSettings={setShowSettings}
      tabs={tabs}
    />
    {dog}
    {showPasswordModal && <PasswordModal
      value={passwordInput} error={passwordError} inputRef={passwordRef}
      onChange={v => { setPasswordInput(v); setPasswordError(false); }}
      onSubmit={submitPassword} onClose={closePasswordModal}
      title={pendingTab === 'accountant' ? 'Бухгалтер' : 'Бухгалтерия'}
    />}
  </>;
}

// ─── Shared types ───────────────────────────────────────────────────────────

interface LayoutProps {
  role: StaffRole;
  tab: Tab;
  history: Tab[];
  showSettings: boolean;
  stats: Stats;
  navigate: (t: Tab) => void;
  goBack: () => void;
  renderPage: () => React.ReactNode;
  refreshPage: () => void;
  onLogout: () => void;
  onChangeDevice: (m: DeviceMode) => void;
  setShowSettings: (v: boolean) => void;
  openTarget: (kind: FocusKind, target: string) => void;
  tabs: { id: Tab; label: string; icon: (size: number) => React.ReactNode }[];
}

const HEADER_ICON = 'flex h-9 w-9 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white';

// ─── Desktop Layout ──────────────────────────────────────────────────────────

function DesktopLayout({ role, tab, showSettings, navigate, renderPage, refreshPage, onLogout, onChangeDevice, setShowSettings, tabs, openTarget }: LayoutProps) {
  return (
    <div className="rt-wall min-h-screen bg-zinc-100 flex flex-col">
      {/* Top bar: minimal, horizontal sections */}
      <header className="sticky top-0 z-40 flex-shrink-0 bg-accent-600 text-white">
        <div className="flex h-14 items-center gap-4 px-5 lg:px-8">
          {/* Logo */}
          <div className="flex flex-shrink-0 items-center gap-2.5">
            <img src={`${import.meta.env.BASE_URL}WhatsApp_Image_2026-10-25_at_21.22.15 copy 2.jpeg`} alt="RT" className="h-8 w-12 object-cover object-center mix-blend-screen invert contrast-125" />
            {role === 'assistant' && (
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white">Ассистент</span>
            )}
          </div>

          {/* Sections: one calm row of pills, the open one is softly filled */}
          <nav className="flex min-w-0 flex-1 items-center justify-center gap-0.5 overflow-x-auto scrollbar-hide">
            {tabs.map(t => {
              const active = isTabActive(t.id, tab) && !showSettings;
              return (
                <button key={t.id} onClick={() => { navigate(menuTarget(t.id, tab)); setShowSettings(false); }}
                  aria-current={active ? 'page' : undefined}
                  className={`flex h-9 flex-shrink-0 items-center gap-2 rounded-full px-3.5 text-[13.5px] tracking-[-0.01em] transition-colors duration-200 ${
                    active ? 'bg-white font-semibold text-accent-700' : 'font-medium text-white/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className={`flex [&_svg]:stroke-[1.7] ${active ? 'text-accent-600' : 'text-white/60'}`}>{t.icon(16)}</span>
                  <span className="whitespace-nowrap">{t.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Actions */}
          <div className="flex flex-shrink-0 items-center gap-0.5">
            <span className="mr-2 hidden text-[12px] tabular-nums text-white/60 xl:inline">
              {new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}
            </span>
            <NotificationBell onOpen={openTarget} />
            {!showSettings && (
              <button onClick={refreshPage} title="Обновить страницу" className={HEADER_ICON}>
                <RefreshCw size={16} strokeWidth={1.7} />
              </button>
            )}
            <button onClick={() => setShowSettings(!showSettings)} title="Настройки"
              className={`${HEADER_ICON} ${showSettings ? '!bg-white !text-accent-700' : ''}`}>
              <Settings size={16} strokeWidth={1.7} />
            </button>
            <button onClick={() => onChangeDevice('phone')} title="Версия для телефона" className={HEADER_ICON}>
              <Smartphone size={16} strokeWidth={1.7} />
            </button>
            <button onClick={onLogout} title="Выйти" className={`${HEADER_ICON} hover:!bg-red-600 hover:!text-white`}>
              <LogOut size={16} strokeWidth={1.7} />
            </button>
          </div>
        </div>
      </header>

      {/* Page */}
      <main className="flex-1 overflow-auto min-w-0">
        {showSettings
          ? <Suspense fallback={<PageLoading />}><SettingsPage onLogout={onLogout} onChangeDevice={onChangeDevice} role={role} /></Suspense>
          : <DesktopPageWrapper>{renderPage()}</DesktopPageWrapper>
        }
      </main>
    </div>
  );
}

function DesktopPageWrapper({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full">
      {children}
    </div>
  );
}

// ─── Mobile Layout ───────────────────────────────────────────────────────────

function MobileLayout({ role, tab, history, showSettings, stats, navigate, goBack, renderPage, refreshPage, onLogout, onChangeDevice, setShowSettings, tabs, openTarget }: LayoutProps) {
  if (showSettings) {
    return (
      <div className="rt-wall min-h-screen bg-zinc-100 flex flex-col max-w-md mx-auto">
        <header className="sticky top-0 z-30 flex h-12 items-center bg-accent-600 px-2 text-white">
          <button onClick={() => setShowSettings(false)}
            className="flex items-center gap-0.5 rounded-full px-2 py-1.5 text-[15px] text-white transition-colors hover:bg-white/15">
            <ArrowLeft size={18} />Назад
          </button>
        </header>
        <div className="flex-1 overflow-hidden">
          <Suspense fallback={<PageLoading />}><SettingsPage onLogout={onLogout} onChangeDevice={onChangeDevice} role={role} /></Suspense>
        </div>
      </div>
    );
  }

  const fullWidth = tab === 'clients';

  return (
    <div className={`rt-wall min-h-screen bg-zinc-100 flex flex-col ${fullWidth ? '' : 'max-w-md mx-auto'}`}>
      {/* Top header + sections, minimal */}
      <div className="sticky top-0 z-30 flex-shrink-0 bg-accent-600 text-white">
        <header className="flex items-center justify-between px-3 pt-2.5 pb-1">
          <div className="flex items-center gap-3">
            {history.length > 0 ? (
              <button onClick={goBack} title="Назад"
                className="w-9 h-9 flex items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors">
                <ArrowLeft size={18} />
              </button>
            ) : (
              <img src={`${import.meta.env.BASE_URL}WhatsApp_Image_2026-10-25_at_21.22.15 copy 2.jpeg`} alt="RT" className="h-7 w-12 object-cover object-center mix-blend-screen invert contrast-125" />
            )}
            {/* Mini stats */}
            <div className="flex items-center gap-3">
              <MiniStat icon={<Package size={11} />} value={stats.products} />
              <MiniStat icon={<Users size={11} />} value={stats.clients} />
              <MiniStat icon={<FileText size={11} />} value={stats.activeSmeters} color="emerald" />
            </div>
          </div>
          <div className="flex items-center">
            <NotificationBell onOpen={openTarget} />
            <button onClick={refreshPage} title="Обновить"
              className="w-9 h-9 flex items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors">
              <RefreshCw size={15} strokeWidth={1.75} />
            </button>
            <button onClick={() => onChangeDevice('desktop')} title="Версия для компьютера"
              className="w-9 h-9 flex items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors">
              <Monitor size={15} strokeWidth={1.75} />
            </button>
            <button onClick={() => setShowSettings(true)} title="Настройки"
              className="w-9 h-9 flex items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors">
              <Settings size={15} strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* Sections */}
        <nav className="flex gap-1 px-3 pb-2 pt-1 overflow-x-auto scrollbar-hide">
          {tabs.map(t => {
            const active = isTabActive(t.id, tab);
            return (
              <button key={t.id} onClick={() => navigate(menuTarget(t.id, tab))}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13.5px] transition-colors ${
                  active ? 'bg-white font-semibold text-accent-700' : 'text-white/80 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Page content */}
      <main className="rt-wall flex-1 overflow-hidden flex flex-col bg-zinc-100">
        {renderPage()}
      </main>
    </div>
  );
}

function MiniStat({ icon, value, color = 'zinc' }: { icon: React.ReactNode; value: number; color?: string }) {
  const fg = color === 'emerald' ? 'text-white' : 'text-white/75';
  return (
    <div className={`flex items-center gap-1 ${fg}`}>
      {icon}
      <span className="text-[12px] font-medium tabular-nums">{value}</span>
    </div>
  );
}

// ─── Password Modal ──────────────────────────────────────────────────────────

interface PasswordModalProps {
  value: string;
  error: boolean;
  inputRef: React.RefObject<HTMLInputElement>;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  title: string;
}

function PasswordModal({ value, error, inputRef, onChange, onSubmit, onClose, title }: PasswordModalProps) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/30 px-4" onClick={onClose}>
      <div className="relative w-full max-w-[320px] rounded-[22px] bg-white/95 p-7 shadow-2xl backdrop-blur-xl" onClick={e => e.stopPropagation()}>
        <button onClick={onClose} aria-label="Закрыть"
          className="absolute right-3.5 top-3.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.05] text-zinc-500 transition-colors hover:bg-black/[0.08] hover:text-zinc-800">
          <X size={14} strokeWidth={2} />
        </button>
        <div className="flex flex-col items-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/[0.05]">
            <Lock size={24} strokeWidth={1.7} className="text-zinc-700" />
          </div>
          <h3 className="mt-4 text-[19px] font-semibold tracking-[-0.02em] text-zinc-900">{title}</h3>
          <p className="mt-1 text-[13px] text-zinc-500">Введите пароль для доступа</p>
          <input
            ref={inputRef}
            // Not type="password": browsers would fill in a saved password. The box must always
            // start empty, so it is a plain field shown as dots (-webkit-text-security).
            type="text"
            name={`rt-section-code-${title}`}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            data-form-type="other"
            style={{ WebkitTextSecurity: 'disc' } as React.CSSProperties}
            inputMode="numeric"
            value={value}
            onChange={e => onChange(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') onSubmit(); }}
            placeholder="Пароль"
            className={`mt-5 h-11 w-full rounded-xl border px-4 text-center text-[17px] tracking-[0.2em] outline-none transition-all placeholder:tracking-normal placeholder:text-zinc-400 ${
              error
                ? 'border-red-400 bg-red-50 text-red-600 animate-[rt-shake_0.4s]'
                : 'border-zinc-300 bg-white text-zinc-900 focus:border-accent-500 focus:ring-4 focus:ring-accent-500/15'
            }`}
          />
          {error && <p className="mt-2 text-[12.5px] font-medium text-red-500">Неверный пароль</p>}
          <button onClick={onSubmit}
            className="mt-5 h-11 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white transition-colors hover:bg-accent-700">
            Войти
          </button>
        </div>
      </div>
    </div>
  );
}

function PageLoading() {
  return (
    <div className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-6 sm:px-6"><Bones className="" rows={7} /></div>
  );
}
