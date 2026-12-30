// Opening the exact item a notification is about (request card / «Кто даст» row).
// The section reads it once when it loads. Same pattern as openProforma.ts.
// 'dog' opens the report of the watch dog (see Dashboard).
// 'pay' opens «Поставщики → Оплата»; with the target 'list' the list for the pay day too.
// 'product' (an article), 'client' and 'orders' (a client code to search) are used only inside the site, by the dog.
export type FocusKind = 'request' | 'debt' | 'dog' | 'product' | 'client' | 'orders' | 'supplier' | 'pay';
const KINDS: FocusKind[] = ['request', 'debt', 'dog', 'pay'];
const KEY = 'rt_focus';

export function requestFocus(kind: FocusKind, target: string) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ kind, target })); } catch { /* storage unavailable */ }
}

/** The target for this section (and forget it), or null. */
export function takeFocus(kind: FocusKind): string | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { kind: FocusKind; target: string } | null;
    if (!v || v.kind !== kind) return null;
    sessionStorage.removeItem(KEY);
    return v.target;
  } catch {
    return null;
  }
}

/** «?open=request:<id>» from a notification tap → { kind, target } (and clean the address). */
export function takeOpenFromUrl(): { kind: FocusKind; target: string } | null {
  const p = new URLSearchParams(window.location.search).get('open');
  if (!p) return null;
  const i = p.indexOf(':');
  const kind = p.slice(0, i) as FocusKind;
  const target = decodeURIComponent(p.slice(i + 1));
  const url = new URL(window.location.href);
  url.searchParams.delete('open');
  window.history.replaceState(null, '', url.toString());
  return KINDS.includes(kind) ? { kind, target } : null;
}

export function parseOpen(p: string | null | undefined): { kind: FocusKind; target: string } | null {
  if (!p) return null;
  const q = new URL(p, window.location.href).searchParams.get('open');
  if (!q) return null;
  const i = q.indexOf(':');
  const kind = q.slice(0, i) as FocusKind;
  return KINDS.includes(kind) ? { kind, target: decodeURIComponent(q.slice(i + 1)) } : null;
}
