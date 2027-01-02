import { useEffect, useState } from 'react';
import { MessageCircle, LogOut, Key, User, ChevronRight, X, Check, Eye, EyeOff, Monitor, Smartphone, Calculator, BookOpen, Bell, Globe } from 'lucide-react';
import { changeLogin, changePassword, loadAccount } from '../lib/auth';
import { changeSection, checkSection } from '../lib/sectionCode';
import type { DeviceMode } from '../App';
import { WA_HOW, keepWaHow, onPhone, waHow } from '../lib/whatsapp';
import AppearanceCard from './AppearanceCard';
import LangSwitch from './LangSwitch';
import VoiceCard from './VoiceCard';
import PayerAccount from './PayerAccount';
import { pushState, enablePush, disablePush, testPush, myDevices, type PushState } from '../lib/push';

interface Props {
  onLogout: () => void;
  onChangeDevice?: (m: DeviceMode) => void;
  role?: 'admin' | 'assistant';
}

export default function SettingsPage({ onLogout, onChangeDevice, role }: Props) {
  const [modal, setModal] = useState<'login' | 'password' | 'accountant' | 'delivery' | null>(null);
  const [newLogin, setNewLogin] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState('');
  const [devices, setDevices] = useState<string[]>([]);
  const [wa, setWa] = useState(waHow);
  useEffect(() => { void pushState().then(setPush); void myDevices().then(setDevices); }, []);
  async function sendTest() {
    setPushMsg('Отправляю…');
    try { const n = await testPush(); setPushMsg(n ? `Отправлено на ${n} устр. — проверьте телефон и ноутбук` : 'Нет включённых устройств'); }
    catch (e) { setPushMsg(e instanceof Error ? e.message : String(e)); }
  }
  async function togglePush() {
    setPushBusy(true); setPushMsg(push === 'on' ? 'Выключаю…' : 'Включаю…');
    try {
      if (push === 'on') { await disablePush(); setPushMsg('Выключено на этом устройстве'); }
      else { await enablePush(); setPushMsg('Готово. Сейчас придёт тестовое уведомление'); }
    } catch (e) { setPushMsg(e instanceof Error ? e.message : String(e)); }
    setPush(await pushState()); setDevices(await myDevices()); setPushBusy(false);
  }
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [login, setLogin] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { loadAccount().then(a => setLogin(a?.email ?? ''), () => undefined); }, []);

  function openLoginModal() {
    setNewLogin(login.includes('@') ? '' : login);
    setCurrentPassword('');
    setShowPw(false);
    setError('');
    setSuccess('');
    setModal('login');
  }

  function openPasswordModal() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPw(false);
    setShowNewPw(false);
    setShowConfirmPw(false);
    setError('');
    setSuccess('');
    setModal('password');
  }

  function openAccountantModal() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPw(false);
    setShowNewPw(false);
    setShowConfirmPw(false);
    setError('');
    setSuccess('');
    setModal('accountant');
  }

  function openDeliveryModal() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPw(false);
    setShowNewPw(false);
    setShowConfirmPw(false);
    setError('');
    setSuccess('');
    setModal('delivery');
  }

  async function saveSectionPassword(section: 'accountant' | 'delivery') {
    if (!currentPassword) { setError('Введите текущий пароль'); return; }
    if (newPassword.length < 4) { setError('Пароль минимум 4 символа'); return; }
    if (newPassword !== confirmPassword) { setError('Пароли не совпадают'); return; }
    try {
      if (!(await checkSection(section, currentPassword))) { setError('Неверный текущий пароль'); return; }
      await changeSection(section, newPassword);
    } catch { setError('Не получилось. Проверьте интернет и попробуйте ещё раз'); return; }
    setSuccess('Пароль успешно изменён');
    setError('');
    setTimeout(() => { setModal(null); setSuccess(''); }, 1200);
  }

  async function saveAccount(change: () => Promise<void>, done: string) {
    setError(''); setBusy(true);
    try { await change(); } catch (e) { setError((e as Error).message); return; } finally { setBusy(false); }
    setSuccess(done);
    setTimeout(() => { setModal(null); setSuccess(''); }, 1200);
  }

  function saveLogin() {
    if (!currentPassword) { setError('Введите текущий пароль'); return; }
    if (!newLogin.trim()) { setError('Логин не может быть пустым'); return; }
    void saveAccount(async () => { await changeLogin(currentPassword, newLogin); setLogin(newLogin.trim()); }, 'Логин успешно изменён');
  }

  function savePassword() {
    if (!currentPassword) { setError('Введите текущий пароль'); return; }
    if (newPassword.length < 10) { setError('Новый пароль минимум 10 символов'); return; }
    if (newPassword !== confirmPassword) { setError('Пароли не совпадают'); return; }
    void saveAccount(() => changePassword(currentPassword, newPassword), 'Пароль успешно изменён');
  }

  const menuItems = [
    { icon: <User size={16} />, label: 'Изменить логин', sub: login, onClick: openLoginModal },
    { icon: <Key size={16} />, label: 'Изменить пароль входа', sub: '••••••••', onClick: openPasswordModal },
    { icon: <Calculator size={16} />, label: 'Пароль раздела Бухгалтер', sub: '••••', onClick: openAccountantModal },
    { icon: <BookOpen size={16} />, label: 'Пароль раздела Бухгалтерия', sub: '••••', onClick: openDeliveryModal },
    ...(onPhone() ? [] : [{ icon: <MessageCircle size={16} />, label: 'WhatsApp на этом компьютере', sub: wa ? `${WA_HOW.find(h => h.id === wa)?.label} · нажмите, чтобы сменить` : 'Ещё не выбран', onClick: () => { const to = wa === 'app' ? 'web' : 'app'; keepWaHow(to); setWa(to); } }]),
    ...(onChangeDevice ? [
      { icon: <Monitor size={16} />, label: 'Версия для компьютера', sub: 'Переключить вид', onClick: () => onChangeDevice('desktop') },
      { icon: <Smartphone size={16} />, label: 'Версия для телефона', sub: 'Переключить вид', onClick: () => onChangeDevice('phone') },
    ] : []),
  ];

  const inputCls = 'w-full h-11 px-3.5 rounded-xl border border-zinc-300 text-zinc-900 text-[15px] focus:outline-none focus:border-accent-500 focus:ring-4 focus:ring-accent-500/15 transition-all placeholder-zinc-400 bg-white';

  function handleSave() {
    if (modal === 'login') saveLogin();
    else if (modal === 'password') savePassword();
    else if (modal === 'accountant') void saveSectionPassword('accountant');
    else if (modal === 'delivery') void saveSectionPassword('delivery');
  }

  return (
    <div className="rt-wall flex flex-col h-full bg-zinc-100">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[640px] px-5 pb-10 pt-6">
          <h2 className="text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-900">Настройки</h2>
          <p className="mt-1.5 text-[13px] text-zinc-500">Управление аккаунтом</p>

          <div className="mt-6 flex items-center gap-3.5 rounded-[18px] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
            <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white"><Globe size={16} /></span>
            <p className="min-w-0 flex-1 text-[14.5px] font-medium text-zinc-900">Язык</p>
            <LangSwitch />
          </div>

          <AppearanceCard />
          <VoiceCard />
          {role === 'admin' && <PayerAccount />}

          <div className="mt-6 overflow-hidden rounded-[18px] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
            <div className="flex items-center gap-3.5">
              <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white"><Bell size={16} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[14.5px] font-medium text-zinc-900">Уведомления на этом устройстве</p>
                <p className="text-[12.5px] text-zinc-500">
                  {push === 'on' ? 'Включены · «Напомнить» и сроки «Кто даст», с 9:00'
                    : push === 'need-install' ? 'На iPhone: Поделиться → «На экран Домой», затем откройте приложение KAIDO'
                    : push === 'blocked' ? 'Запрещены в настройках браузера — разрешите для этого сайта'
                    : push === 'unsupported' ? 'Этот браузер не умеет уведомления'
                    : 'Напоминания придут на телефон или ноутбук'}
                </p>
              </div>
              {(push === 'on' || push === 'off') && (
                <button onClick={() => void togglePush()} disabled={pushBusy}
                  className={`h-8 flex-shrink-0 rounded-lg px-3 text-[13px] font-semibold transition-colors disabled:opacity-50 ${push === 'on' ? 'border border-zinc-200 text-zinc-600 hover:bg-zinc-50' : 'bg-zinc-900 text-white hover:bg-zinc-800'}`}>
                  {pushBusy ? '…' : push === 'on' ? 'Выключить' : 'Включить'}
                </button>
              )}
            </div>
            {(pushMsg || push === 'on') && (
              <div className="mt-2 flex items-center gap-3 pl-[46px] text-[12px]">
                {pushMsg && <span className="text-zinc-500">{pushMsg}</span>}
                {push === 'on' && <button onClick={() => void sendTest()} className="font-medium text-accent-600 hover:underline">Проверить</button>}
              </div>
            )}
            <p className="mt-2 pl-[46px] text-[12px] text-zinc-400">
              {devices.length ? `Включено на: ${devices.join(', ')}` : 'Пока ни одно устройство не включено'}
            </p>
          </div>

          <div className={`mt-5 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]`}>
            {menuItems.map((item, i) => (
              <button key={i} onClick={item.onClick}
                className="group flex w-full items-center gap-3.5 pl-4 text-left transition-colors hover:bg-zinc-50">
                <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white [&_svg]:h-[16px] [&_svg]:w-[16px]">{item.icon}</span>
                <div className={`flex min-w-0 flex-1 items-center gap-3 py-3 pr-4 ${i ? 'border-t border-zinc-100' : ''}`}>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] font-medium text-zinc-900">{item.label}</p>
                    <p className="truncate text-[12.5px] text-zinc-500">{item.sub}</p>
                  </div>
                  <ChevronRight size={16} className="flex-shrink-0 text-zinc-300 transition-colors group-hover:text-zinc-500" />
                </div>
              </button>
            ))}
          </div>

          <div className={`mt-5 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]`}>
            <button onClick={onLogout}
              className="flex w-full items-center justify-center gap-2 py-3.5 text-[14.5px] font-medium text-red-500 transition-colors hover:bg-red-50/60">
              <LogOut size={15} />Выйти из аккаунта
            </button>
          </div>
        </div>
      </div>

      {modal && (
        <div className="fixed inset-0 z-[200] bg-black/30 flex items-end sm:items-center justify-center sm:px-4" onClick={() => setModal(null)}>
          <div className="w-full max-w-md rounded-t-[22px] sm:rounded-[22px] bg-white px-6 py-6 space-y-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-[17px] font-semibold tracking-[-0.01em] text-zinc-900">
                {modal === 'login' ? 'Изменить логин' : modal === 'password' ? 'Изменить пароль' : modal === 'accountant' ? 'Пароль раздела Бухгалтер' : 'Пароль раздела Бухгалтерия'}
              </span>
              <button onClick={() => setModal(null)} className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.05] text-zinc-500 hover:bg-black/[0.08]"><X size={14} /></button>
            </div>

            {error && <div className="text-xs text-red-500 bg-red-50 border border-red-100 px-3 py-2 rounded-lg">{error}</div>}
            {success && <div className="text-xs text-emerald-600 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg flex items-center gap-2"><Check size={12} />{success}</div>}

            <div>
              <label className="block text-[13px] font-medium text-zinc-600 mb-1.5">
                Текущий пароль
              </label>
              <div className="relative">
                <input type={showPw ? 'text' : 'password'} value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  placeholder="Введите текущий пароль" className={`${inputCls} pr-10`} />
                <button type="button" onClick={() => setShowPw(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600">
                  {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {modal === 'login' ? (
              <div>
                <label className="block text-[13px] font-medium text-zinc-600 mb-1.5">Новый логин</label>
                <input type="text" value={newLogin} onChange={e => setNewLogin(e.target.value)}
                  placeholder="Введите новый логин" className={inputCls} />
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-[13px] font-medium text-zinc-600 mb-1.5">Новый пароль</label>
                  <div className="relative">
                    <input type={showNewPw ? 'text' : 'password'} value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      placeholder={modal === 'accountant' || modal === 'delivery' ? 'Минимум 4 символа' : 'Минимум 10 символов'} className={`${inputCls} pr-10`} />
                    <button type="button" onClick={() => setShowNewPw(v => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600">
                      {showNewPw ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-zinc-600 mb-1.5">Повторить пароль</label>
                  <div className="relative">
                    <input type={showConfirmPw ? 'text' : 'password'} value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleSave()}
                      placeholder="Повторите новый пароль" className={`${inputCls} pr-10`} />
                    <button type="button" onClick={() => setShowConfirmPw(v => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600">
                      {showConfirmPw ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
              </>
            )}

            <button onClick={handleSave} disabled={busy}
              className="w-full h-11 rounded-full bg-accent-600 text-white text-[15px] font-medium hover:bg-accent-700 transition-colors">
              Сохранить
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
