import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from './supabase';

// «Настройки → Вход для бухгалтера»: the owner switches the account of the bookkeeper off and on (supabase/payer-switch.sql).
// Off: he cannot get in, and the owner does not see «Выплаты» and «Касса бухгалтера». Nothing is deleted, on again brings all of it back.
/** 'none': no such account, or the base does not know the switch yet. */
export type PayerState = 'on' | 'off' | 'none';
const KEY = 'rt_payer_off', hear = new Set<() => void>();
// The last answer is remembered, or the hidden parts would show for a moment at every opening.
let state: PayerState = (() => { try { return localStorage.getItem(KEY) === '1' ? 'off' : 'none'; } catch { return 'none'; } })();
function put(s: PayerState) {
  state = s; try { if (s === 'off') localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  hear.forEach(f => f());
}
export async function readPayer() {
  const { data, error } = await supabase.from('app_users').select('off').eq('role', 'payer');
  if (error) { if (error.code === '42703') put('none'); return; } // no internet: as it was
  put(!data.length ? 'none' : data.every(a => a.off) ? 'off' : 'on');
}
export async function switchPayer(on: boolean) {
  const { error } = await supabase.rpc('payer_switch', { works: on });
  if (error) throw new Error('Не получилось. Проверьте интернет и попробуйте ещё раз');
  put(on ? 'on' : 'off');
}
export const payerIsOff = () => state === 'off';
export function usePayer(): PayerState {
  useEffect(() => { void readPayer(); }, []);
  return useSyncExternalStore(f => { hear.add(f); return () => { hear.delete(f); }; }, () => state);
}
