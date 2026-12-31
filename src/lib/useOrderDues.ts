import { useCallback, useEffect, useState } from 'react';
import type { Proforma, ProformaItem } from './supabase';
import { askedHere, askedKey, pullAsked, setAsked, type Asked } from './paymentRequests';
import { loadSuppliers, type Supplier } from './suppliers';
import { accountsOf, supplierKey, whoIs, type BoughtOrder } from './supplierSums';

/** The marks «Запрошено» of all devices. `on`: the place that shows them is open. */
/** `at`: the tab. The marks are read again when it changes: a joined name takes them along. */
export function useAsked(owner: string, on: boolean, at = '') {
  const [asked, set] = useState(askedHere);
  useEffect(() => {
    if (!on) return;
    let here = true;
    const pull = () => { if (document.visibilityState === 'visible') void pullAsked(owner).then(m => { if (here && m) set(m); }, () => undefined); };
    set(askedHere()); pull(); document.addEventListener('visibilitychange', pull);
    return () => { here = false; document.removeEventListener('visibilitychange', pull); };
  }, [owner, on, at]);
  const of = useCallback((order: string, key: string): Asked | null => { const m = asked[askedKey(order, key)]; return m?.asked ? m : null; }, [asked]);
  const mark = useCallback((order: string, key: string, yes: boolean, sum: number) => set(setAsked(owner, askedKey(order, key), yes, sum)), [owner]);
  return { of, mark };
}

/** What is still owed to a supplier for one confirmed order, counted and marked exactly as in «Поставщики → Оплата». */
export function useOrderDues(owner: string, order: Proforma | null, items: ProformaItem[], on: boolean) {
  const [saved, setSaved] = useState<Supplier[] | null>(null);
  const { of, mark } = useAsked(owner, on);
  useEffect(() => {
    if (!on) return;
    let here = true;
    loadSuppliers(owner).then(l => { if (here) setSaved(l); }, () => { if (here) setSaved(s => s ?? []); }); // without the list the contact is chosen in WhatsApp
    return () => { here = false; };
  }, [owner, on]);
  return (name: string) => {
    if (!on || !saved || !order?.confirmed) return null;
    const key = supplierKey(name, saved), left = accountsOf([order as BoughtOrder], items, saved).find(a => a.key === key)?.left ?? 0;
    if (!(left > 0.004)) return null;
    return { left, code: (order.client_code ?? '').trim() || order.number, supplier: whoIs(saved, name), asked: of(order.id, key), mark: (yes: boolean, sum = left) => mark(order.id, key, yes, sum) };
  };
}
