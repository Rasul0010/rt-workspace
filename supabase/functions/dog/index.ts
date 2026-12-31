// RT Workspace «dog» Edge Function: the watch dog's daily walk (see supabase/watch-dog.sql).
//   {action:'run'} → called by pg_cron every morning: checks everything with the same rules as
//                    the site, asks Claude for advice, saves the report for the site.
//   {action:'evening'} → called by pg_cron at 19:00 Dubai: the report of the week and of the month, without the AI.
//   {action:'ask', text, history, order, chat, focus, files} → a task from the signed-in owner → {reply, actions}; changes nothing.
// Once a day (public.dog_claim guards it), reads only, the answer of the AI is only shown as text.
// The key is the secret ANTHROPIC_API_KEY; without it the report goes out without advice.
// To deploy from the dashboard, bundle it into one file first: node scripts/bundle-dog.cjs
import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0';
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { loadWatchData } from '../../../src/lib/watchdata.ts';
import { askForAdvice } from './advice.ts';
import { ask, type AskFile } from './ask.ts';
import { askWeb } from './web.ts';
import { wantsWeb } from '../../../src/lib/dogWeb.ts';
import { monthStory } from '../../../src/lib/monthStory.ts';
import { weekStory } from '../../../src/lib/weekStory.ts';
import { offerLists } from '../../../src/lib/offerLists.ts';
import { workFacts } from '../../../src/lib/workFacts.ts';
import { asLearned, speaks } from '../../../src/lib/dogLearn.ts';
import { inspect, type DailyAdvice, type Finding } from '../../../src/lib/watchdog.ts';

const OWNER = 'admin';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '7200', // the browser does not ask for leave before every question
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** The key as pasted, without stray spaces and line breaks. problem: what is wrong with it, never the key itself. */
function aiKey(): { key: string; problem: string | null } {
  const key = (Deno.env.get('ANTHROPIC_API_KEY') ?? '').replace(/[\s"']+/g, '');
  const problem = !key ? 'no key'
    : /[^\x21-\x7e]/.test(key) ? 'bad key: has letters or signs that are not Latin'
      : !key.startsWith('sk-ant-') ? 'bad key: does not begin with sk-ant-'
        : key.length < 60 ? `bad key: too short, ${key.length} characters` : null;
  return { key, problem };
}

/** Notification on all devices of the owner; dead ones are removed, like in «push». */
async function notify(title: string, body: string, target = 'today') {
  const [{ data: key }, { data: users }, { data: subs }] = await Promise.all([
    db.from('push_keys').select('public_key, private_key').eq('id', 1).maybeSingle(),
    db.from('app_users').select('user_id, role'),
    db.from('push_subscriptions').select('endpoint, p256dh, auth, user_id'),
  ]);
  if (!key) return 0;
  webpush.setVapidDetails('https://rasul0010.github.io/rt-workspace/', key.public_key, key.private_key);
  const other = new Set((users ?? []).filter(u => u.role !== OWNER).map(u => u.user_id));
  let sent = 0;
  for (const s of (subs ?? []).filter(x => !other.has(x.user_id))) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title, body, tag: target === 'today' ? 'dog' : `dog-${target}`, url: `./?open=dog:${target}` }), { TTL: 60 * 60 * 12 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
    }
  }
  return sent;
}

/** Remarks the user hid or asked to say no more about; the table may not be there yet. */
async function speaking() {
  const { data } = await db.from('dog_state').select('key, value').eq('owner', OWNER).in('key', ['hidden', 'learned', 'work']);
  const of = (k: string) => (data ?? []).find(r => r.key === k)?.value, hidden = of('hidden');
  return { say: speaks(Array.isArray(hidden) ? hidden as string[] : [], asLearned(of('learned'))), asked: of('work') ?? null, english: (of('work') as { l?: unknown[] } | undefined)?.l?.[0] === 'en' };
}

async function walk(day: string, notified: boolean) {
  let findings: Finding[] = [], daily: DailyAdvice | null = null, error: string | null = null;
  try {
    const data = await loadWatchData(db, OWNER);
    const { say, asked, english } = await speaking();
    findings = inspect(data).filter(say);
    const saturday = new Date(Date.now() + 4 * 3600000).getUTCDay() === 6;
    const { key, problem } = aiKey();
    if (problem) error = problem;
    else {
      try { daily = await askForAdvice(new Anthropic({ apiKey: key, timeout: 55_000, maxRetries: 1 }), data, findings, saturday ? { process: workFacts(data), asked } : null, english); }
      catch (e) { error = e instanceof Anthropic.APIError ? `AI ${e.status ?? 'connection'}: ${e.message}`.slice(0, 300) : String(e).slice(0, 300); }
    }
  } catch (e) {
    await db.from('dog_reports').update({ error: `check: ${String((e as { message?: string }).message ?? e)}`.slice(0, 300) }).eq('day', day);
    return;
  }
  await db.from('dog_reports').update({ findings: findings.length, ai: daily, error, finished_at: new Date().toISOString() }).eq('day', day);
  if (notified) return; // a later try only adds the advice
  // The user asked for no regular reminders: what he found is seen on the site.
  await db.from('dog_reports').update({ notified_at: new Date().toISOString() }).eq('day', day);
}

/** «Идеи: 3»: made by the morning walk on Saturdays. */
async function ideasToday(day: string) {
  const { data } = await db.from('dog_reports').select('ai').eq('day', day).maybeSingle(), n = (data?.ai as DailyAdvice | null)?.ideas?.length ?? 0;
  return n ? `Идей: ${n}` : '';
}

/** 19:00: the week on Saturdays and the month on its last day. Counted here, nothing goes to the AI. */
async function evening(day: string) {
  const data = await loadWatchData(db, OWNER);
  const now = new Date(Date.now() + 4 * 3600000); // the server lives in UTC
  const shift = (v: string | null | undefined) => (v ? new Date(Date.parse(v) + 4 * 3600000).toISOString() : v);
  const dubai = { ...data, orders: data.orders.map(o => ({ ...o, created_at: shift(o.created_at)!, confirmed_at: shift(o.confirmed_at) ?? null, paid_at: shift(o.paid_at) ?? null, delivered_at: shift(o.delivered_at) ?? null })), requests: data.requests.map(r => ({ ...r, created_at: shift(r.created_at)!, updated_at: shift(r.updated_at)! })), clients: data.clients.map(c => ({ ...c, created_at: shift(c.created_at)! })) };
  const findings = inspect(data).filter((await speaking()).say);
  const more = async (k: string, target: string, title: string, body: string) => { await db.from('push_log').insert({ k: `${k}|${day}`, kind: 'dog', target, owner: OWNER, title, body, devices: await notify(title, body, target) }); };
  if (now.getUTCDay() === 6) await more('dog-week', 'week', '🐶 Джорджик: отчёт за неделю', [weekStory(dubai, findings, now).push, await ideasToday(day)].filter(Boolean).join('. '));
  if (new Date(now.getTime() + 86400000).getUTCDate() === 1) { const n = offerLists(dubai, now).length; await more('dog-month', 'month', '🐶 Джорджик: отчёт за месяц', [monthStory(dubai, now, now).push, n ? `Предложения для клиентов готовы: ${n}` : ''].filter(Boolean).join('. ')); }
}

/** The user named in the login; only a hint, auth.getUser checks it. */
function claimedUser(token: string): string | null {
  try { const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), id = JSON.parse(atob(p.padEnd(Math.ceil(p.length / 4) * 4, '='))).sub; return UUID.test(id) ? id : null; } catch { return null; }
}
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
/** Files as the site sends them: at most 5, of known kinds, not too big. null = something else came. */
function filesOf(v: unknown): AskFile[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 12) return null;
  let size = 0;
  const out = v.map((f): AskFile | null => {
    const kind = f?.kind, body = kind === 'text' ? f.text : f?.data;
    if (!['image', 'pdf', 'text', 'table'].includes(kind) || typeof body !== 'string' || !body || (kind !== 'text' && !/^[A-Za-z\d+/]+=*$/.test(body))) return null;
    size += body.length;
    return { kind, name: String(f.name ?? '').slice(0, 120), ...(kind === 'text' ? { text: body } : { data: body }), ...(kind === 'table' ? { brief: String(f.brief ?? '').slice(0, 30000) } : {}) };
  });
  return size > 9_500_000 || out.includes(null) ? null : out as AskFile[];
}

/** Only the jobs of our own base know this key (supabase/security.sql). */
async function ownJob(req: Request) {
  const sent = req.headers.get('x-job-key') ?? '';
  if (sent.length < 32) return false;
  const { data } = await db.from('job_key').select('key').eq('key', sent).maybeSingle();
  return !!data;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === 'warm') return json({ ok: true }); // the chat was opened: the server is awake before the first question
    if (body.action === 'watch') {
      return json({ skipped: 'off' }); // no reminders by himself; an old job may still call
    }
    if (body.action === 'ask') {
      // Both questions at once; the role counts only when the login itself is confirmed for the same user.
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''), claimed = claimedUser(token);
      const [{ data: u }, { data: me }] = await Promise.all([db.auth.getUser(token), claimed ? db.from('app_users').select('role').eq('user_id', claimed).maybeSingle() : Promise.resolve({ data: null })]);
      if (!u?.user) return json({ error: 'not signed in' }, 401);
      if (u.user.id !== claimed) return json({ error: 'not allowed' }, 403);
      if (me?.role !== OWNER) return json({ error: 'not allowed' }, 403);
      const text = String(body.text ?? '').trim().slice(0, 2000);
      if (!text) return json({ error: 'empty' }, 400);
      const { key, problem } = aiKey();
      if (problem) return json({ error: problem }, 503);
      const files = filesOf(body.files);
      if (!files) return json({ error: 'bad files' }, 400);
      const f = body.focus, focus = f && typeof f === 'object' ? { client: String(f.client ?? '').slice(0, 60), text: String(f.text ?? '').slice(0, 500), id: String(f.id ?? '').slice(0, 60) } : null;
      const about = { order: UUID.test(String(body.order ?? '')) ? String(body.order) : null, chat: Number.isInteger(body.chat) ? body.chat as number : null, focus, files, suppliers: String(body.suppliers ?? '').slice(0, 6000) };
      const history = (Array.isArray(body.history) ? body.history : []).slice(-12).map((h: { role?: string; text?: string }) => ({ role: h.role === 'assistant' ? 'assistant' as const : 'user' as const, text: String(h.text ?? '').slice(0, 6000) }));
      const go = (onText?: (t: string) => void) => ask(new Anthropic({ apiKey: key, timeout: files.length ? 130_000 : 60_000, maxRetries: 1 }), db, OWNER, text, history, about, onText);
      const web = wantsWeb(text) && !files.length && body.teach !== true, goWeb = (onText?: (t: string) => void) => askWeb(new Anthropic({ apiKey: key, timeout: 120_000, maxRetries: 1 }), db, OWNER, text, history, about.order, onText);
      // Not in our data: he looks on the web by himself.
      const goAny = async (onText?: (t: string) => void) => {
        const { look, ...r } = await go(onText);
        if (!look) return r;
        onText?.('Ищу в интернете…');
        try { const found = await askWeb(new Anthropic({ apiKey: key, timeout: 100_000, maxRetries: 0 }), db, OWNER, look, [], null, onText); return { ...found, cost: (r.cost ?? 0) + (found.cost ?? 0) }; }
        catch (e) { console.error('web', String(e).slice(0, 200)); return { ...r, reply: 'Не получилось поискать в интернете. Попробуйте ещё раз.' }; }
      };
      if (body.stream !== true) return json(await (web ? goWeb() : goAny()));
      // The site shows and says the answer while it is being written (src/lib/dogStream.ts).
      const enc = new TextEncoder();
      let open = true;
      return new Response(new ReadableStream({
        async start(c) {
          const send = (x: unknown) => { if (open) try { c.enqueue(enc.encode(`data: ${JSON.stringify(x)}\n\n`)); } catch { open = false; } };
          try { let last = ''; send({ done: await (web ? goWeb : goAny)(t => { if (t !== last) { last = t; send({ t }); } }) }); } catch (e) { send({ error: String(e) }); }
          if (open) { open = false; c.close(); }
        },
        cancel() { open = false; },
      }), { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
    }
    if (!(await ownJob(req))) return json({ error: 'not allowed' }, 403); // the rest is only for the jobs of our own base
    if (body.action === 'evening') {
      const { data, error } = await db.rpc('dog_evening_claim');
      if (error) return json({ error: error.message }, 500);
      if (!data) return json({ skipped: 'not now' });
      (globalThis as unknown as { EdgeRuntime: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime.waitUntil(evening(String(data)));
      return json({ started: data });
    }
    if (body.action !== 'run') return json({ error: 'unknown action' }, 400);
    const { data, error } = await db.rpc('dog_claim');
    if (error) return json({ error: error.message }, 500);
    const claim = (data ?? [])[0] as { day: string; notified: boolean } | undefined;
    if (!claim) return json({ skipped: 'already done today' });
    // The caller (pg_cron) does not wait for the AI: the walk goes on in the background.
    (globalThis as unknown as { EdgeRuntime: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime.waitUntil(walk(claim.day, claim.notified));
    return json({ started: claim.day });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
