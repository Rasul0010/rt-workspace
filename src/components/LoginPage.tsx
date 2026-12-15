import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { signIn, type Account } from '../lib/auth';

export type Role = 'admin' | 'assistant' | 'supplier';

const CREDS_KEY = 'workspace_creds';
const ASSISTANT_CREDS_KEY = 'workspace_assistant_creds';

export function getCredentials(): { login: string; password: string } {
  try {
    const stored = JSON.parse(localStorage.getItem(CREDS_KEY) ?? '{}');
    return {
      login: stored.login ?? 'Admin',
      password: stored.password ?? '',
    };
  } catch {
    return { login: 'Admin', password: '' };
  }
}

export function saveCredentials(login: string, password: string) {
  localStorage.setItem(CREDS_KEY, JSON.stringify({ login, password }));
}

export function getAssistantCredentials(): { login: string; password: string } {
  try {
    const stored = JSON.parse(localStorage.getItem(ASSISTANT_CREDS_KEY) ?? '{}');
    return {
      login: stored.login ?? 'Assistant',
      password: stored.password ?? '',
    };
  } catch {
    return { login: 'Assistant', password: '' };
  }
}

export function saveAssistantCredentials(login: string, password: string) {
  localStorage.setItem(ASSISTANT_CREDS_KEY, JSON.stringify({ login, password }));
}

const ACCOUNTANT_PW_KEY = 'workspace_accountant_pw';
const DELIVERY_PW_KEY = 'workspace_delivery_pw';

export function getAccountantPassword(): string {
  return localStorage.getItem(ACCOUNTANT_PW_KEY) ?? '215130';
}

export function saveAccountantPassword(password: string) {
  localStorage.setItem(ACCOUNTANT_PW_KEY, password);
}

export function getDeliveryPassword(): string {
  return localStorage.getItem(DELIVERY_PW_KEY) ?? '215130';
}

export function saveDeliveryPassword(password: string) {
  localStorage.setItem(DELIVERY_PW_KEY, password);
}

interface Props {
  onLogin: (account: Account) => void;
}

export default function LoginPage({ onLogin }: Props) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);

  // Sign-in: Supabase Auth (email + password) once the access SQL has been run in
  // Supabase. Until then the old login (Admin / Assistant) keeps working; it switches
  // itself off automatically as soon as the SQL is in place.
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!login.trim() || !password) { setError('Введите логин и пароль'); return; }
    setLoading(true);
    try {
      onLogin(await signIn(login, password));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось войти');
    } finally {
      setLoading(false);
    }
  }

  // Apple-ID-like sign in: one rounded field group, a blue pill button.
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-white px-5">
      <div className="w-full max-w-[340px]">
        <div className="mb-10 text-center">
          <img src={`${import.meta.env.BASE_URL}WhatsApp_Image_2026-10-25_at_21.22.15.jpeg`} alt="RT" className="mx-auto h-28 w-56 max-w-full object-contain mix-blend-multiply contrast-125" />
          <p
            className="mt-2 select-none text-[17px] text-zinc-500"
            style={{
              fontFamily: "'Amiri', 'Scheherazade New', 'Noto Naskh Arabic', 'Arial', serif",
              direction: 'rtl',
              lineHeight: 1.8,
              WebkitFontSmoothing: 'antialiased',
            }}
          >
            بِسۡمِ ٱللَّهِ ٱلرَّحۡمَـٰنِ ٱلرَّحِيمِ
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="overflow-hidden rounded-2xl border border-zinc-300 bg-white transition-shadow focus-within:border-accent-500 focus-within:shadow-[0_0_0_4px_rgb(0_113_227_/_0.12)]">
            <label className="block px-4 pt-2.5">
              <span className="block text-[11.5px] text-zinc-500">Логин</span>
              <input
                type="text"
                value={login}
                onChange={e => setLogin(e.target.value)}
                className="w-full bg-transparent pb-2.5 pt-0.5 text-[16px] text-zinc-900 outline-none !shadow-none"
                autoComplete="username"
              />
            </label>
            <div className="mx-4 h-px bg-zinc-200" />
            <label className="relative block px-4 pt-2.5">
              <span className="block text-[11.5px] text-zinc-500">Пароль</span>
              <input
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full bg-transparent pb-2.5 pr-8 pt-0.5 text-[16px] text-zinc-900 outline-none !shadow-none"
                autoComplete="current-password"
              />
              <button type="button" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Скрыть пароль' : 'Показать пароль'}
                className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-zinc-400 hover:bg-black/[0.05] hover:text-zinc-700">
                {showPw ? <EyeOff size={16} strokeWidth={1.7} /> : <Eye size={16} strokeWidth={1.7} />}
              </button>
            </label>
          </div>

          {error && <p className="mt-3 text-center text-[13px] text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="mt-6 h-11 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white transition-colors hover:bg-accent-700 disabled:opacity-60"
          >
            {loading ? 'Входим…' : 'Войти'}
          </button>
        </form>
      </div>
    </div>
  );
}
