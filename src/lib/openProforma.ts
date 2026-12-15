// Opening a smeta / invoice from another section (e.g. the smeta number on a request).
// The section that shows it reads the id once when it opens.
const KEY = 'open_proforma_id';

export function requestOpenProforma(id: string) {
  try { sessionStorage.setItem(KEY, id); } catch { /* storage unavailable */ }
}

/** The id to open (and forget it), or null. */
export function takeOpenProforma(): string | null {
  try {
    const id = sessionStorage.getItem(KEY);
    if (id) sessionStorage.removeItem(KEY);
    return id;
  } catch {
    return null;
  }
}

// «Архив» on the combined orders list: the confirmed-orders section opens straight in its archive.
const ARCHIVE_KEY = 'open_invoice_archive';
export function requestOpenArchive() {
  try { sessionStorage.setItem(ARCHIVE_KEY, '1'); } catch { /* storage unavailable */ }
}
export function takeOpenArchive(): boolean {
  try {
    const v = sessionStorage.getItem(ARCHIVE_KEY);
    if (v) sessionStorage.removeItem(ARCHIVE_KEY);
    return !!v;
  } catch {
    return false;
  }
}

// «Создать смету» from a request whose smeta number does not exist yet:
// the new smeta opens with this number and the request's client.
const NEW_KEY = 'new_smeta_prefill';
export interface NewSmetaPrefill { number: string; clientHint: string; requestId?: string }

export function requestNewSmeta(p: NewSmetaPrefill) {
  try { sessionStorage.setItem(NEW_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
}
export function hasNewSmeta(): boolean {
  try { return !!sessionStorage.getItem(NEW_KEY); } catch { return false; }
}
export function takeNewSmeta(): NewSmetaPrefill | null {
  try {
    const raw = sessionStorage.getItem(NEW_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(NEW_KEY);
    return JSON.parse(raw) as NewSmetaPrefill;
  } catch {
    return null;
  }
}
