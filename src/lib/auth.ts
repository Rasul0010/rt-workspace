import { supabase } from './supabase';
import { rememberSignIn } from './morning';

// Accounts live in Supabase Auth; public.app_users says who is who
// (see supabase/migrations/20261113120000_auth_roles_and_supplier_portal.sql).
export type AppRole = 'admin' | 'assistant' | 'supplier' | /** gives the money out to the suppliers */ 'payer';

export interface Account {
  role: AppRole;
  supplierName: string | null;
  email: string;
}

/** Role of the signed-in user, or null when not signed in / no role assigned. */
export async function loadAccount(): Promise<Account | null> {
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return null;
  const { data, error } = await supabase.rpc('my_account');
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { role?: string; supplier_name?: string | null; email?: string } | undefined;
  if (!row?.role) return null;
  return { role: row.role as AppRole, supplierName: row.supplier_name ?? null, email: row.email ?? session.session.user.email ?? '' };
}

/** Supabase knows only mails: a short login like «RT» becomes an address at a host where nobody can ever get mail. Same host in supabase/functions/push. */
const mailOf = (login: string) => { const l = login.trim(); return l.includes('@') ? l : `${l.toLowerCase()}@rt-workspace.rasul0010.github.io`; };

export async function signIn(login: string, password: string): Promise<Account> {
  const { error } = await supabase.auth.signInWithPassword({ email: mailOf(login), password });
  if (error) throw new Error(error.status === 400 ? 'Неверный логин или пароль' : 'Не получилось. Проверьте интернет и попробуйте ещё раз');
  rememberSignIn();
  const account = await loadAccount();
  if (!account) {
    await signOut();
    throw new Error('Для этого аккаунта ещё не настроен доступ. Обратитесь к администратору.');
  }
  return account;
}

/** Only this device. Without the scope Supabase ends the account everywhere: a sign-out on a phone threw the owner out on the Mac too. */
export async function signOut() {
  await supabase.auth.signOut({ scope: 'local' });
}

/** The present password is checked on the server; with a login it is changed there too. */
async function account(password: string, login?: string) {
  const { data, error } = await supabase.functions.invoke('push', { body: { action: 'account', password, login } });
  if (!error && data?.ok) return;
  const why = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null) as { error?: string } | null | undefined;
  throw new Error(why?.error === 'wrong' ? 'Неверный текущий пароль' : why?.error === 'exists' ? 'Такой логин уже есть. Возьмите другой'
    : why?.error === 'bad input' ? 'Логин: латинские буквы и цифры, от 2 знаков' : why?.error ? 'Ошибка на сервере. Попробуйте позже' : 'Не получилось. Проверьте интернет и попробуйте ещё раз');
}

export const changeLogin = (password: string, login: string) => account(password, login.trim());

/** The other devices are signed out by Supabase, this one stays. */
export async function changePassword(password: string, newPassword: string) {
  await account(password);
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.code === 'same_password' ? 'Новый пароль такой же, как старый' : error.code === 'weak_password' ? 'Слишком простой пароль. Возьмите другой' : 'Не получилось. Проверьте интернет и попробуйте ещё раз');
}

// ── Supplier cost of one order line (same rules as the smeta) ─────────────
export interface SupplierLine {
  order_no: string;
  quantity: number;
  purchase_price: number;
  discount_mode: string;
  discount_percent: number;
  discount_fixed: number;
  vat: boolean;
}

/** Cost per line; a fixed supplier discount is taken once per order (on its first line). */
export function supplierLineCosts<T extends SupplierLine>(lines: T[]): number[] {
  const seenOrder = new Set<string>();
  return lines.map(l => {
    const base = (l.quantity || 0) * (l.purchase_price || 0);
    let net = base;
    if (l.discount_mode === 'fixed') {
      net = Math.max(0, base - (seenOrder.has(l.order_no) ? 0 : l.discount_fixed || 0));
    } else {
      net = base * (1 - (l.discount_percent || 0) / 100);
    }
    seenOrder.add(l.order_no);
    return net * (l.vat ? 1.05 : 1);
  });
}

/**
 * True once the access SQL (app_users, my_account, …) exists in Supabase.
 * Before that the site keeps the old browser-only login.
 */
export async function newAuthReady(): Promise<boolean> {
  const { error } = await supabase.rpc('my_account');
  if (!error) return true;
  // Function not created yet → old login. Any other error (e.g. permission denied
  // for the anonymous key) means the SQL is in place.
  return !/schema cache|does not exist|Could not find the function/i.test(error.message);
}
