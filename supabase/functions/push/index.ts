// RT Workspace «push» Edge Function: app notifications to phone / laptop (Web Push).
//   {action:'key'}  → public key the app needs to subscribe a device
//   {action:'test'} → «Уведомления включены ✓» to the signed-in user's devices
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
    const r = role.get(s.user_id ?? '') ?? 'admin';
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
        JSON.stringify(payload), { TTL: 60 * 60 * 24 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
    }
  }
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

    if (body.action === 'run') {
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
    return json({ error: String(e) }, 500);
  }
});
