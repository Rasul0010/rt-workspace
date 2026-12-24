import { supabase } from './supabase';

// One Джорджик on all devices: what was discussed, hidden and learned is kept in the base (dog_state).
// Every device also keeps its own copy, so without the internet everything works as before.

const STAMP = 'rt_dog_sync'; // key → the time of the row this device has seen last
const DIRTY = 'rt_dog_unsent'; // changed here and not written to the base yet
const read = <T,>(k: string, none: T): T => { try { return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? none; } catch { return none; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const stamp = (key: string, at: string) => write(STAMP, { ...read<Record<string, string>>(STAMP, {}), [key]: at });
const dirty = (key: string, on: boolean) => { const l = read<string[]>(DIRTY, []).filter(k => k !== key); write(DIRTY, on ? [...l, key] : l); };

export interface State { value: unknown; at: string; /** changed on another device */ changed: boolean; /** this device has something of its own too: join both */ join: boolean }
export async function pullState(owner: string): Promise<Record<string, State> | null> {
  const { data, error } = await supabase.from('dog_state').select('key, value, updated_at').eq('owner', owner);
  if (error) return null;
  const seen = read<Record<string, string>>(STAMP, {}), unsent = read<string[]>(DIRTY, []);
  return Object.fromEntries((data ?? []).map(r => [r.key as string, { value: r.value as unknown, at: r.updated_at as string, changed: Date.parse(seen[r.key] ?? '') !== Date.parse(r.updated_at), join: !seen[r.key] || unsent.includes(r.key) }]));
}
export const inStep = (key: string, at: string) => { stamp(key, at); dirty(key, false); };
let off = false; // the table is not made yet: nothing is written in this visit

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
/** Written a moment later, so several changes in a row are one. Not written: joined at the next pull. */
export function pushState(owner: string, key: string, value: unknown) {
  dirty(key, true);
  if (off) return;
  clearTimeout(waiting.get(key));
  waiting.set(key, setTimeout(() => {
    waiting.delete(key);
    const at = new Date().toISOString();
    void supabase.from('dog_state').upsert([{ owner, key, value, updated_at: at }], { onConflict: 'owner,key' }).then(r => { if (r.error?.code === 'PGRST205' || r.error?.code === '42P01') off = true; if (!r.error && !waiting.has(key)) { stamp(key, at); dirty(key, false); } }, () => undefined);
  }, 800));
}
