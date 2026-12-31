import { supabase } from './supabase';

// App notifications (Web Push) for this device: phone or laptop.
// iPhone: works only in the app added to the Home Screen (Safari → Share → «На экран Домой»).

export type PushState = 'unsupported' | 'need-install' | 'blocked' | 'off' | 'on';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

async function registration() {
  return (await navigator.serviceWorker.getRegistration()) ??
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}

/** The device may have been switched on under another account: then the notifications go to that one. No internet = believed to be mine. */
async function isMine(endpoint: string) {
  const { data, error } = await supabase.from('push_subscriptions').select('endpoint').eq('endpoint', endpoint).limit(1);
  return !!error || !!data?.length;
}
export async function pushState(): Promise<PushState> {
  if (isIos() && !isStandalone()) return 'need-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub && Notification.permission === 'granted' && await isMine(sub.endpoint)) return 'on';
  void serverKey().catch(() => undefined);
  return 'off';
}

function keyBytes(b64: string) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

let keyWait: Promise<string> | null = null;
/** The key of the server. Asked for as soon as the button is seen: the server may need seconds to wake up. */
function serverKey(): Promise<string> {
  return keyWait ??= supabase.functions.invoke('push', { body: { action: 'key' } }).then(({ data, error }) => { if (error || !data?.publicKey) throw new Error('Сервер уведомлений недоступен'); return data.publicKey as string; }).catch(e => { keyWait = null; throw e; });
}
/** Must run from a tap/click. Asks permission, subscribes, saves the device. The test comes a moment later by itself. */
export async function enablePush(): Promise<void> {
  void serverKey().catch(() => undefined);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Уведомления не разрешены в браузере');
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const key = await serverKey();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !await isMine(sub.endpoint)) { await sub.unsubscribe(); sub = null; } // a new address: the old one belongs to the other account
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const j = sub.toJSON();
  const device = `${isIos() ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android' : /mac/i.test(navigator.userAgent) ? 'Mac' : 'Компьютер'}${isStandalone() ? ' (приложение)' : ''}`;
  const { error: e2 } = await supabase.from('push_subscriptions').upsert({
    endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, device,
  }, { onConflict: 'endpoint' });
  if (e2) throw new Error('Не удалось сохранить устройство: ' + e2.message);
  void testPush().catch(() => undefined);
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await Promise.all([sub.unsubscribe(), supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)]);
}

/** Sends «Уведомления включены ✓» to all my devices; returns how many got it. */
export async function testPush(): Promise<number> {
  const { data, error } = await supabase.functions.invoke('push', { body: { action: 'test' } });
  if (error) throw new Error('Сервер уведомлений недоступен');
  return Number(data?.sent ?? 0);
}

/** My devices with notifications on (phone, Mac…). */
export async function myDevices(): Promise<string[]> {
  const { data } = await supabase.from('push_subscriptions').select('device, created_at').order('created_at');
  return (data ?? []).map(d => d.device || 'Устройство');
}
