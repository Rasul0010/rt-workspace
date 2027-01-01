// RT Workspace «push» Edge Function: app notifications to phone / laptop (Web Push).
//   {action:'key'}  → public key the app needs to subscribe a device
//   {action:'test'} → «Уведомления включены ✓» to the signed-in user's devices
//   {action:'payout', event:'new'|'ready'|'done'|'failed', ids} → tells the bookkeeper of a new payout, or the owner what the bookkeeper did (payouts.sql)
//   {action:'payer-add', email, password} / {action:'payer-remove', id} → the owner makes or deletes the account of the bookkeeper
//   {action:'account-of', id, login} → the owner changes the login of the bookkeeper or anybody else, never of another owner; the same check as below
//   {action:'account', login} → changes the owner's login («RT» = an address at LOGIN_HOST); only with a sign-in made in the last two minutes
//   {action:'run'}  → called hourly by pg_cron: sends everything due (see push-notifications.sql)
// The signing key pair is made here on first use and kept in public.push_keys (server-only).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** Short logins live here: a host of GitHub, nobody can ever get mail at it. Same as in src/lib/auth.ts. */
const LOGIN_HOST = 'rt-workspace.rasul0010.github.io';

type Sub = { endpoint: string; p256dh: string; auth: string; user_id?: string };
type Item = { k: string; kind: string; target: string | null; owner: string; title: string; body: string };

/** Devices grouped by section (admin / assistant), from app_users roles. */
async function subsByOwner() {
  const [{ data: subs }, { data: users }] = await Promise.all([
    db.from('push_subscriptions').select('endpoint, p256dh, auth, user_id'),
    db.from('app_users').select('user_id, role'),
  ]);
  const role = new Map((users ?? []).map(u => [u.user_id as string, u.role as string]));
  const by = new Map<string, Sub[]>();
  for (const s of (subs ?? []) as Sub[]) {
    const r = s.user_id ? role.get(s.user_id) ?? '' : 'admin'; // an account without a role gets nothing
    by.set(r, [...(by.get(r) ?? []), s]);
  }
  return by;
}
const openUrl = (kind: string, target: string | null) => target ? `./?open=${kind}:${encodeURIComponent(target)}` : './';

async function keys() {
  const got = await db.from('push_keys').select('public_key, private_key').eq('id', 1).maybeSingle();
  if (got.data) return got.data;
  const k = webpush.generateVAPIDKeys();
  const row = { id: 1, public_key: k.publicKey, private_key: k.privateKey };
  const ins = await db.from('push_keys').insert(row);
  if (ins.error) return (await db.from('push_keys').select('public_key, private_key').eq('id', 1).single()).data!;
  return row;
}

async function send(subs: Sub[], payload: Record<string, unknown>) {
  const k = await keys();
  webpush.setVapidDetails('https://rasul0010.github.io/rt-workspace/', k.public_key, k.private_key);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload), { TTL: 60 * 60 * 24, urgency: 'high' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
    }
  }
  return sent;
}

/** The signed-in user of the request and his role. */
async function caller(req: Request) {
  const { data } = await db.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''));
  if (!data?.user) return null;
  const { data: me } = await db.from('app_users').select('role').eq('user_id', data.user.id).maybeSingle();
  return { id: data.user.id, role: (me?.role ?? '') as string };
}
/** The role as the base itself sees it. `caller` refuses a sign-in that was ended on another device, while the base still takes it for up to an hour:
 *  the payout was saved and nobody was told. Only for telling, never for making or deleting an account. */
async function roleInBase(req: Request) {
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/my_account`, { method: 'POST', headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: req.headers.get('Authorization') ?? '', 'Content-Type': 'application/json' }, body: '{}' });
  if (!r.ok) return '';
  const d = await r.json(), row = Array.isArray(d) ? d[0] : d;
  return String(row?.role ?? '');
}
/** Only the jobs of our own base know this key (supabase/security.sql). */
async function ownJob(req: Request) {
  const sent = req.headers.get('x-job-key') ?? '';
  if (sent.length < 32) return false;
  const { data } = await db.from('job_key').select('key').eq('key', sent).maybeSingle();
  return !!data;
}
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const aed = (n: number) => `${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} AED`;

/** Same as FAIL_WHY in src/lib/payouts.ts. */
const WHY: Record<string, string> = { absent: 'Не пришёл', id: 'Не тот ID', cash: 'Не хватает денег' };
/** To the bookkeeper: only the sum. To the owner: the supplier and the order too. Everything is read from the base, nothing is taken from the request. */
async function payout(role: string, event: string, ids: string[]) {
  const { data } = await db.from('payouts').select('id, supplier, sum, kind, name, note, place, ready_at, done_at, off_at, failed, proformas (client_code, number)').in('id', ids);
  const rows = (data ?? []).filter(p => (p.off_at ? event === 'off' : event === 'off' ? false : event === 'new' ? !p.done_at : event === 'failed' ? p.failed && !p.done_at : event === 'ready' ? p.ready_at && !p.done_at : p.done_at));
  if (!rows.length) return 0;
  const sum = aed(rows.reduce((n, p) => n + Number(p.sum), 0)), by = await subsByOwner(), note = rows[0].kind === 'note' ? String(rows[0].note ?? '').slice(0, 200) : '';
  if (role === 'admin') return send(by.get('payer') ?? [], { title: event === 'off' ? '❌ Запрос отменён · Request cancelled' : rows[0].kind === 'own' ? '💰 Деньги лично вам · Money for you' : rows[0].kind === 'note' ? '💬 Сообщение · Message' : rows[0].kind === 'card' ? '💳 Снять с карты · Withdraw from card' : rows[0].kind === 'in' ? '📥 Получить деньги · Collect money' : '💵 Новая выплата · New payment', body: note || sum, tag: `payout-${rows[0].id}`, url: './' });
  const saved = rows.map(p => String(p.supplier ?? '')).filter(x => UUID.test(x));
  const { data: names } = saved.length ? await db.from('suppliers').select('id, company, nick').in('id', saved) : { data: [] };
  const nameOf = (x: string) => { const s = (names ?? []).find(n => n.id === x); return s ? s.nick?.trim() || s.company : UUID.test(x) ? 'Поставщик' : x; };
  const codes = rows.map(p => { const o = p.proformas as unknown as { client_code?: string; number?: string } | null; return o?.client_code?.trim() || o?.number || ''; }).filter(Boolean).join(', ');
  const msg = note ? { title: '✅ Бухгалтер прочитал сообщение', body: note } : { title: `${event === 'done' ? '✅' : event === 'failed' ? '⚠️' : '📍'} ${[...new Set(rows.map(p => (p.supplier ? nameOf(p.supplier as string) : p.kind === 'own' ? 'Бухгалтер, лично' : p.kind === 'card' ? 'С карты' : p.name || 'Выплата')))].join(', ')}: ${event === 'failed' ? 'деньги не выданы' : event === 'done' ? (rows[0].kind === 'card' ? 'деньги сняты' : rows[0].kind !== 'out' ? 'деньги получены' : 'деньги выданы') : 'можно забрать деньги'}`, body: [event === 'failed' ? WHY[String(rows[0].failed)] ?? rows[0].failed : '', codes, sum, event === 'ready' ? rows[0].place : ''].filter(Boolean).join(' · ') };
  const target = event === 'failed' ? 'payouts' : 'list', sent = await send(by.get('admin') ?? [], { ...msg, tag: `payout-${rows[0].id}`, url: openUrl('pay', target) });
  await db.from('push_log').insert({ k: `payout-${event}|${rows[0].id}`, kind: 'pay', target, owner: 'admin', ...msg, devices: sent });
  return sent;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === 'key') return json({ publicKey: (await keys()).public_key });

    if (body.action === 'test') {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: u } = await db.auth.getUser(token);
      if (!u?.user) return json({ error: 'not signed in' }, 401);
      const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', u.user.id);
      const { data: me } = await db.from('app_users').select('role').eq('user_id', u.user.id).maybeSingle();
      const msg = { title: 'RT Workspace', body: 'Уведомления включены ✓' };
      const sent = await send(subs ?? [], { ...msg, tag: 'test', url: './' });
      await db.from('push_log').insert({ k: 'test', kind: 'test', owner: me?.role ?? 'admin', ...msg, devices: sent });
      return json({ sent });
    }

    if (body.action === 'payout') {
      const role = await roleInBase(req), event = String(body.event ?? ''), ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter((x: string) => UUID.test(x)).slice(0, 50);
      if (!(role === 'admin' ? event === 'new' || event === 'off' : role === 'payer' && (event === 'ready' || event === 'done' || event === 'failed'))) return json({ error: 'not allowed' }, 403);
      return json({ sent: ids.length ? await payout(role, event, ids) : 0 });
    }

    if (body.action === 'payer-add' || body.action === 'payer-remove') {
      const me = await caller(req);
      if (me?.role !== 'admin') return json({ error: 'not allowed' }, 403);
      if (body.action === 'payer-add') {
        const email = String(body.email ?? '').trim().toLowerCase(), password = String(body.password ?? '');
        if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 10) return json({ error: 'bad input' }, 400);
        const made = await db.auth.admin.createUser({ email, password, email_confirm: true }); // never touches an account that exists
        if (made.error || !made.data.user) return json({ error: /already|exists/i.test(made.error?.message ?? '') ? 'exists' : 'failed' }, 400);
        const { error } = await db.from('app_users').insert({ user_id: made.data.user.id, email, role: 'payer' });
        if (error) { await db.auth.admin.deleteUser(made.data.user.id); return json({ error: 'failed' }, 500); }
        return json({ ok: true });
      }
      const id = String(body.id ?? '');
      const { data: who } = UUID.test(id) ? await db.from('app_users').select('role').eq('user_id', id).maybeSingle() : { data: null };
      if (who?.role !== 'payer') return json({ error: 'not allowed' }, 403);
      const { error } = await db.auth.admin.deleteUser(id); // his role and devices go with him
      return error ? json({ error: 'failed' }, 500) : json({ ok: true });
    }

    if (body.action === 'account' || body.action === 'account-of') {
      const me = await caller(req);
      if (me?.role !== 'admin') return json({ error: 'not allowed' }, 403);
      // The app signs in once more with the present password and sends that new token: an open session alone cannot change the login.
      // (Asked from here the check is always refused with 429: the functions share one address.) The token itself is checked in `caller`.
      const claims = JSON.parse(atob((req.headers.get('Authorization') ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      const typed = (Array.isArray(claims.amr) ? claims.amr : []).find((a: { method?: string }) => a.method === 'password')?.timestamp ?? 0;
      if (Date.now() / 1000 - typed > 120) return json({ error: 'wrong' }, 403);
      let who = me.id;
      if (body.action === 'account-of') {
        who = String(body.id ?? '');
        const { data: his } = UUID.test(who) ? await db.from('app_users').select('role').eq('user_id', who).maybeSingle() : { data: null };
        if (!his || his.role === 'admin') return json({ error: 'not allowed' }, 403);
      }
      const login = String(body.login ?? '').trim(), mail = login.includes('@');
      if (!(mail ? /^\S+@\S+\.\S+$/ : /^[a-z0-9][a-z0-9._-]{0,28}[a-z0-9]$/i).test(login)) return json({ error: 'bad input' }, 400);
      const { error } = await db.auth.admin.updateUserById(who, { email: mail ? login.toLowerCase() : `${login.toLowerCase()}@${LOGIN_HOST}`, email_confirm: true });
      if (error) { console.error('account: login', error.status, error.message.replace(/\S+@\S+/g, '<mail>')); return json({ error: /already|exists/i.test(error.message) ? 'exists' : 'failed' }, 400); }
      await db.from('app_users').update({ email: login }).eq('user_id', who); // the name the site shows
      return json({ ok: true });
    }

    if (body.action === 'run') {
      if (!(await ownJob(req))) return json({ error: 'not allowed' }, 403);
      // IDs older than 90 days (payouts.sql). A failure here must not hold the reminders back: the next run tries again.
      const { data: old } = await db.rpc('payout_cleanup');
      if (old?.length) await db.storage.from('payout-ids').remove(old as string[]);
      const { data: items, error } = await db.rpc('push_due_items');
      if (error) return json({ error: error.message }, 500);
      if (!items?.length) return json({ items: 0 });
      const by = await subsByOwner();
      let sent = 0;
      for (const it of items as Item[]) {
        const n = await send(by.get(it.owner) ?? [], { title: it.title, body: it.body, tag: it.k, url: openUrl(it.kind, it.target) });
        sent += n;
        await db.from('push_log').insert({ k: it.k, kind: it.kind, target: it.target, owner: it.owner, title: it.title, body: it.body, devices: n });
      }
      await db.rpc('push_mark_sent', { keys: (items as Item[]).map(i => i.k) });
      await db.from('push_log').delete().lt('sent_at', new Date(Date.now() - 90 * 864e5).toISOString());
      return json({ items: items.length, sent });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.error('push', String(e));
    return json({ error: 'failed' }, 500);
  }
});
