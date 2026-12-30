import { supabase } from './supabase';

// Every morning at 6:00 (Dubai) the site signs out on every device, and the password is asked again.
const KEY = 'workspace_signed_in_at', DAY = 86_400_000, SIX = 2 * 3_600_000; // 06:00 in Dubai is 02:00 UTC
const QUIET = 2 * 60_000; // while somebody is typing, it waits for a pause, so nothing unsaved is lost

/** The last 6:00 in the morning in Dubai. */
export const lastSix = (now: number) => Math.floor((now - SIX) / DAY) * DAY + SIX;
export function rememberSignIn() { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* storage unavailable: the session itself knows */ } }

/** When the password was typed: the session keeps it, also through its renewals. */
export function passwordAt(token: string): number {
  try {
    const c = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { amr?: { method?: string; timestamp?: number }[] };
    return Math.max(0, ...(c.amr ?? []).filter(a => a.method === 'password').map(a => (a.timestamp ?? 0) * 1000));
  } catch { return 0; }
}
export async function isOver(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return false;
  let here = 0;
  try { here = Number(localStorage.getItem(KEY)) || 0; } catch { /* storage unavailable */ }
  return Math.max(here, passwordAt(data.session.access_token)) < lastSix(Date.now());
}
/** Only this device: another one may have signed in again already. */
export const endHere = () => supabase.auth.signOut({ scope: 'local' });

/** Looks at the clock while the site is open, and at once when it comes back to the screen. */
export function watchMorning(onOver: () => void): () => void {
  let touched = 0, busy = false;
  const touch = () => { touched = Date.now(); };
  const look = async () => {
    if (busy || Date.now() - touched < QUIET) return;
    busy = true;
    try { if (await isOver()) onOver(); } catch { /* looked at again soon */ } finally { busy = false; }
  };
  const back = () => { if (document.visibilityState === 'visible') void look(); };
  const t = setInterval(() => void look(), 15_000);
  window.addEventListener('keydown', touch, true); window.addEventListener('input', touch, true);
  document.addEventListener('visibilitychange', back); window.addEventListener('focus', back);
  return () => { clearInterval(t); window.removeEventListener('keydown', touch, true); window.removeEventListener('input', touch, true); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
}
