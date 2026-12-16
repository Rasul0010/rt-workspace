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

type Sub = { endpoint: string; p256dh: string; auth: string };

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
      return json({ sent: await send(subs ?? [], { title: 'RT Workspace', body: 'Уведомления включены ✓', tag: 'test' }) });
    }

    if (body.action === 'run') {
      const { data: items, error } = await db.rpc('push_due_items');
      if (error) return json({ error: error.message }, 500);
      if (!items?.length) return json({ items: 0 });
      const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth');
      let sent = 0;
      for (const it of items as { k: string; title: string; body: string }[]) {
        sent += await send(subs ?? [], { title: it.title, body: it.body, tag: it.k });
      }
      await db.rpc('push_mark_sent', { keys: (items as { k: string }[]).map(i => i.k) });
      return json({ items: items.length, sent });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
