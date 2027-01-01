import Logo from './components/Logo';
import { useState, useEffect } from 'react';
import LoginPage from './components/LoginPage';
import Dashboard from './components/Dashboard';
import SupplierPortal from './components/SupplierPortal';
import PayerPage from './components/PayerPage';
import { isSwitchedOff, loadAccount, signOut, type Account } from './lib/auth';
import { forget } from './lib/keep';
import { supabase } from './lib/supabase';
import { endHere, isOver, watchMorning } from './lib/morning';
import { Monitor, Smartphone } from 'lucide-react';

function WelcomeToast({ onClose }: { onClose: () => void }) {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFadingOut(true), 13500);
    const closeTimer = setTimeout(onClose, 15000);
    return () => { clearTimeout(fadeTimer); clearTimeout(closeTimer); };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center transition-opacity duration-[1500ms]"
      style={{ opacity: fadingOut ? 0 : 1 }}
    >
      <div className="absolute inset-0 bg-white" />

      <div className="relative z-10 text-center px-8 animate-[fadeIn_0.6s_ease-out]">
        <p
          className="text-3xl sm:text-4xl text-zinc-800"
          style={{ fontFamily: "'Amiri','Scheherazade New','Noto Naskh Arabic',serif", direction: 'rtl', lineHeight: 2.4 }}
        >
          اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْمًا نَافِعًا وَرِزْقًا طَيِّبًا وَعَمَلًا مُتَقَبَّلًا
        </p>

        <div className="mx-auto my-5 h-px w-40 bg-zinc-400" />

        <p className="mx-auto mb-10 max-w-xl text-lg sm:text-xl leading-relaxed text-zinc-600">
          Неважно, сколько ты заработал. Важно, каким путём ты это заработал и на что потратил.
        </p>

        <div className="flex justify-center">
          <div className="h-px w-40 bg-zinc-200 overflow-hidden">
            <div className="h-full bg-zinc-900 animate-[shrinkBar_15s_linear]" />
          </div>
        </div>
      </div>
    </div>
  );
}

// TEMPORARY: no login screen and no welcome dua until this moment (Dubai time).
// After it passes, the login comes back by itself. Delete this block later.
const DEVICE_KEY = 'workspace_device';
export type DeviceMode = 'phone' | 'desktop';

function DeviceSelector({ onSelect }: { onSelect: (m: DeviceMode) => void }) {
  return (
    <div className="min-h-screen bg-white flex flex-col items-center justify-center px-4">
      <div className="mb-12 text-center">
        <Logo className="mx-auto h-48 w-96 max-w-full object-contain mix-blend-multiply contrast-125" />
        <p
          className="text-lg text-zinc-500 select-none mt-4"
          style={{ fontFamily: "'Amiri','Scheherazade New','Noto Naskh Arabic',serif", direction: 'rtl', lineHeight: 2 }}
        >
          بِسۡمِ ٱللَّهِ ٱلرَّحۡمَـٰنِ ٱلرَّحِيمِ
        </p>
        <p className="mt-6 text-sm text-zinc-500">Выберите устройство</p>
      </div>

      <div className="grid grid-cols-2 gap-3 w-full max-w-[320px]">
        <button
          onClick={() => onSelect('phone')}
          className="flex flex-col items-center gap-3 border border-zinc-200 rounded-lg px-4 py-6 hover:border-accent-600 transition-colors"
        >
          <Smartphone size={20} strokeWidth={1.5} className="text-zinc-700" />
          <span className="text-sm text-zinc-900">Телефон</span>
        </button>

        <button
          onClick={() => onSelect('desktop')}
          className="flex flex-col items-center gap-3 border border-zinc-200 rounded-lg px-4 py-6 hover:border-accent-600 transition-colors"
        >
          <Monitor size={20} strokeWidth={1.5} className="text-zinc-700" />
          <span className="text-sm text-zinc-900">Компьютер</span>
        </button>
      </div>

      <p className="mt-8 text-xs text-zinc-400">Можно изменить в настройках</p>
    </div>
  );
}

export default function App() {
  const [account, setAccount] = useState<Account | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [morning, setMorning] = useState(false); // signed out by the clock, not by the user
  const [switchedOff, setSwitchedOff] = useState(false); // signed out because the owner has switched the account off

  // Restore the Supabase session after a page reload; sign out everywhere if it ends.
  useEffect(() => {
    let alive = true;
    isOver().then(async over => { if (!over) return loadAccount(); if (alive) setMorning(true); await endHere(); return null; }).then(async a => { if (!a && await isSwitchedOff()) { if (alive) setSwitchedOff(true); await signOut(); } return a; }).then(a => { if (alive) setAccount(a); }).catch(() => { if (alive) setAccount(null); })
      .finally(() => { if (alive) setCheckingSession(false); });
    const { data: sub } = supabase.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') setAccount(null);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);
  const [showWelcome, setShowWelcome] = useState(false);
  const signedIn = !!account;
  useEffect(() => { if (!signedIn) forget(); }, [signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    return watchMorning(() => { setMorning(true); setAccount(null); setShowWelcome(false); void endHere(); });
  }, [signedIn]);
  // The bookkeeper: when the owner switches his account off, he is out within seconds, on every device.
  const payer = account?.role === 'payer';
  useEffect(() => {
    if (!payer) return;
    const look = () => { if (document.visibilityState === 'visible') void isSwitchedOff().then(async off => { if (!off) return; setSwitchedOff(true); setAccount(null); await signOut(); }, () => undefined); };
    const t = setInterval(look, 15_000);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look); };
  }, [payer]);
  const [deviceMode, setDeviceMode] = useState<DeviceMode | null>(() => {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored === 'phone' || stored === 'desktop') return stored;
    // Installed app or a narrow screen on first open → phone view straight away (switchable in the header).
    return window.innerWidth < 768 ? 'phone' : null;
  });
  // Sizes for phone / laptop come from index.css via this attribute
  useEffect(() => {
    if (deviceMode) document.documentElement.dataset.device = deviceMode;
    else delete document.documentElement.dataset.device;
  }, [deviceMode]);
  function selectDevice(m: DeviceMode) {
    localStorage.setItem(DEVICE_KEY, m);
    setDeviceMode(m);
  }

  function handleLogin(a: Account) {
    setMorning(false);
    setSwitchedOff(false);
    setAccount(a);
    setShowWelcome(a.role !== 'supplier' && a.role !== 'payer');
  }

  async function handleLogout() {
    await signOut();
    setAccount(null);
    setShowWelcome(false);
  }

  if (deviceMode === null) {
    return <DeviceSelector onSelect={selectDevice} />;
  }

  if (checkingSession) {
    return <div className="min-h-screen bg-white flex items-center justify-center"><div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-900" /></div>;
  }

  if (!account) {
    return <LoginPage onLogin={handleLogin} morning={morning} switchedOff={switchedOff} />;
  }
  const acc = account;

  // Suppliers see only their own portal — nothing else of the site.
  if (acc.role === 'supplier') {
    return <SupplierPortal account={acc} onLogout={() => void handleLogout()} />;
  }

  if (acc.role === 'payer') return <PayerPage onLogout={() => void handleLogout()} />;

  return (
    <>
      {showWelcome && <WelcomeToast onClose={() => setShowWelcome(false)} />}
      <Dashboard
        onLogout={() => void handleLogout()}
        deviceMode={deviceMode}
        onChangeDevice={selectDevice}
        role={acc.role}
      />
    </>
  );
}
