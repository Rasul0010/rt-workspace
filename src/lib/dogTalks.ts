import { supabase } from './supabase';

// History of the talks with Джорджик, as in Claude: every topic is a talk of its own with a title. Kept in the
// base (dog_talks), so it is the same on all devices. What could not be written there waits on this device.

export interface TalkLine { role: 'user' | 'assistant'; text: string; story?: boolean; files?: string[]; cards?: unknown[]; letter?: unknown }
export interface TalkHead { id: string; title: string; at: string }
export interface Talk extends TalkHead { lines: TalkLine[] }

const KEY = 'rt_dog_talks';
const local = (): Talk[] => { try { const l = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Talk[]; return Array.isArray(l) ? l : []; } catch { return []; } };
function keepLocal(l: Talk[]) { for (let n = 40; n > 0; n = n >> 1) { try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, n))); return; } catch { /* full: fewer talks */ } } }
const row = (owner: string, t: Talk) => ({ id: t.id, owner, title: t.title, lines: t.lines, updated_at: t.at });

const SMALL = /^(?:да|нет|дальше|стоп|хорошо|ок|окей|подтверждаю|сделай|покажи|остальное|рассказывай|привет)[\s.!]*$/i;
/** The first real question names the talk. */
export function titleOf(lines: TalkLine[]): string {
  const said = lines.filter(l => l.role === 'user').map(l => l.text.replace(/\s+/g, ' ').trim()).filter(Boolean), t = said.find(x => !SMALL.test(x)) ?? said[0] ?? 'Новый чат';
  const cut = t.length > 60 ? `${t.slice(0, 60).replace(/\s+\S*$/, '')}…` : t;
  return cut[0].toUpperCase() + cut.slice(1);
}

let sent: Promise<unknown> = Promise.resolve(); // one after another: an older state never lands over a newer one
export function saveTalk(owner: string, id: string, lines: TalkLine[]) {
  const t: Talk = { id, title: titleOf(lines), at: new Date().toISOString(), lines: lines.slice(-200).map(l => ({ ...l, text: l.text.slice(0, 20000) })) };
  keepLocal([t, ...local().filter(x => x.id !== id)]); // here first, so nothing is lost without the internet
  sent = sent.then(async () => {
    const { error } = await supabase.from('dog_talks').upsert([row(owner, t)], { onConflict: 'id' });
    if (!error) keepLocal(local().filter(x => x.id !== id || x.at !== t.at));
  }).catch(() => undefined);
}

export async function listTalks(owner: string): Promise<TalkHead[]> {
  await sent;
  const wait = local();
  const { data, error } = await supabase.from('dog_talks').select('id, title, updated_at').eq('owner', owner).order('updated_at', { ascending: false }).limit(300);
  const base = error ? [] : (data ?? []).map(r => ({ id: r.id as string, title: r.title as string, at: r.updated_at as string }));
  if (!error && wait.length) sent = sent.then(async () => { const r = await supabase.from('dog_talks').upsert(wait.map(t => row(owner, t)), { onConflict: 'id' }); if (!r.error) keepLocal(local().filter(x => !wait.some(w => w.id === x.id && w.at === x.at))); }).catch(() => undefined);
  if (error && !wait.length && error.code !== 'PGRST205' && error.code !== '42P01') throw new Error('Не удалось загрузить. Проверьте интернет');
  return [...wait.map(({ id, title, at }) => ({ id, title, at })), ...base.filter(b => !wait.some(w => w.id === b.id))].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

export async function openTalk(owner: string, id: string): Promise<Talk> {
  const mine = local().find(t => t.id === id);
  if (mine) return mine;
  const { data, error } = await supabase.from('dog_talks').select('id, title, lines, updated_at').eq('owner', owner).eq('id', id).maybeSingle();
  if (error || !data) throw new Error('Не удалось открыть чат. Проверьте интернет');
  return { id, title: data.title as string, at: data.updated_at as string, lines: (data.lines ?? []) as TalkLine[] };
}

export async function deleteTalk(owner: string, id: string) {
  await sent;
  const { error } = await supabase.from('dog_talks').delete().eq('owner', owner).eq('id', id);
  if (error && error.code !== 'PGRST205' && error.code !== '42P01') throw new Error('Не удалось удалить. Проверьте интернет');
  keepLocal(local().filter(t => t.id !== id));
}
