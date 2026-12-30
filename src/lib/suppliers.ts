import { supabase } from './supabase';
import { CARS, PARTS } from './carMakes';
import { isCalled, othersOf, sameName, withOther, withoutOther } from './supplierSums';
import { sitesIn, sitesOf, withSites, withoutSites } from './sites';
export { isCalled, othersOf, sameName, withoutOther };

// Section «Поставщики»: the companies we buy from, with their sellers, places, brands and service.

export interface Seller { name: string; phone: string; email: string }
export interface Supplier { id: string; company: string; /** what we call them ourselves */ nick: string; sellers: Seller[]; places: string[]; address: string; brands: string[]; kinds: string[]; service: string; note: string; updated_at: string; created_at: string }
export type SupplierEdit = Omit<Supplier, 'id' | 'updated_at' | 'created_at'>;
export const PLACES = ['Dubai-Mainland', 'Jebel-Ali / Freezone'];
export const KINDS: { id: string; label: string }[] = [{ id: 'dealer', label: 'Дилер' }, { id: 'reseller', label: 'Перепродаёт' }, { id: 'factory', label: 'Производитель' }];
/** Checked and trusted: kept among the kinds, shown as a blue mark at the name. */
export const TRUSTED = 'trusted';
export const isTrusted = (s: Pick<Supplier, 'kinds'>) => s.kinds.includes(TRUSTED);

/** How long a supplier is still «Новый», ms: one minute from the date in the base, so a reload or a change of the card does not take the mark off. */
export const newFor = (s: Pick<Supplier, 'created_at'>) => Math.min(60_000, Date.parse(s.created_at) + 60_000 - Date.now());

/** How the supplier is written in the orders: the nickname, without one the company. */
export const codeOf = (s: Pick<Supplier, 'company' | 'nick'>) => s.nick.trim() || s.company.trim();

const COLS = 'id, company, nick, sellers, places, address, brands, kinds, service, note, updated_at, created_at';
const say = (e: { code?: string }) => new Error(e.code === '23505' ? 'Такая компания уже сохранена' : e.code === 'PGRST205' || e.code === '42P01' ? 'Раздел ещё не включён в базе' : 'Не получилось. Проверьте интернет и попробуйте ещё раз');

export async function loadSuppliers(owner: string): Promise<Supplier[]> {
  const all: Supplier[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('suppliers').select(COLS).eq('owner', owner).order('company').order('id').range(from, from + 999);
    if (error) throw say(error);
    all.push(...((data ?? []) as Supplier[]));
    if ((data ?? []).length < 1000) return all;
  }
}
/** Names written in the orders but not saved here yet, the most used first. */
export async function namesInOrders(owner: string): Promise<string[]> {
  const { data } = await supabase.from('proforma_items').select('supplier').eq('owner', owner).neq('supplier', '').order('created_at', { ascending: false }).limit(1000);
  const by = new Map<string, { name: string; n: number }>();
  for (const r of data ?? []) { const name = String(r.supplier ?? '').trim(), k = name.toLowerCase(); if (!name) continue; const v = by.get(k); if (v) v.n++; else by.set(k, { name, n: 1 }); }
  return [...by.values()].sort((a, b) => b.n - a.n).map(x => x.name);
}
export async function addSupplier(owner: string, company: string, nick = ''): Promise<Supplier> {
  const { data, error } = await supabase.from('suppliers').insert([{ owner, company: company.trim(), nick: nick.trim() }]).select(COLS).single();
  if (error) throw say(error);
  return data as Supplier;
}
export async function saveSupplier(owner: string, id: string, e: SupplierEdit): Promise<Supplier> {
  const sellers = e.sellers.map(s => ({ name: s.name.trim(), phone: s.phone.trim(), email: s.email.trim() })).filter(s => s.name || s.phone || s.email);
  const { data, error } = await supabase.from('suppliers').update({ ...e, company: e.company.trim(), nick: e.nick.trim(), address: e.address.trim(), service: e.service.trim(), note: e.note.trim(), sellers, updated_at: new Date().toISOString() }).eq('id', id).eq('owner', owner).select(COLS).single();
  if (error) throw say(error);
  return data as Supplier;
}
/** Adds brands to a saved supplier; the rest of the card is not touched. */
export async function addBrands(owner: string, id: string, found: string[]): Promise<Supplier | null> {
  const got = await supabase.from('suppliers').select(COLS).eq('id', id).eq('owner', owner).single();
  if (got.error) throw say(got.error);
  const had = (got.data as Supplier).brands, more = found.filter((b, i) => !had.some(x => sameName(x, b)) && found.findIndex(x => sameName(x, b)) === i);
  if (!more.length) return null;
  const { data, error } = await supabase.from('suppliers').update({ brands: [...had, ...more] }).eq('id', id).eq('owner', owner).select(COLS).single();
  if (error) throw say(error);
  return data as Supplier;
}
async function changeKinds(owner: string, id: string, change: (kinds: string[]) => string[]): Promise<Supplier> {
  const got = await supabase.from('suppliers').select('kinds').eq('id', id).eq('owner', owner).single();
  if (got.error) throw say(got.error);
  const { data, error } = await supabase.from('suppliers').update({ kinds: change((got.data as Pick<Supplier, 'kinds'>).kinds) }).eq('id', id).eq('owner', owner).select(COLS).single();
  if (error) throw say(error);
  return data as Supplier;
}
/** Another name of the supplier in the orders; the rest of the card and the orders are not touched. */
export const addOther = (owner: string, id: string, name: string) => changeKinds(owner, id, k => withOther(k, name));
export const dropOther = (owner: string, id: string, name: string) => changeKinds(owner, id, k => withoutOther(k, name));
export async function deleteSupplier(owner: string, id: string): Promise<void> {
  const { data, error } = await supabase.from('suppliers').delete().eq('id', id).eq('owner', owner).select('id');
  if (error || !data?.length) throw say(error ?? {});
}

/** What Джорджик read on a visiting card or in a brochure. */
export type SupplierDraft = Omit<SupplierEdit, 'note' | 'nick'> & { note?: string; nick?: string };
export const draftSites = (d: SupplierDraft) => sitesIn([d.note, d.service, d.address].filter(Boolean).join('\n'));
const digits = (s: string) => s.replace(/\D/g, '').slice(-9);
/** A new supplier with everything known at once. One with this name is there already: only what is missing is added. */
export async function keepSupplier(owner: string, d: SupplierDraft): Promise<{ supplier: Supplier; added: boolean }> {
  const every = await loadSuppliers(owner), old = every.find(x => sameName(x.company, d.company)) ?? every.find(x => isCalled(x, d.company)), join = (a: string[], b: string[]) => [...a, ...b.map(x => x.trim()).filter((x, i, l) => x && l.findIndex(y => sameName(x, y)) === i && !a.some(y => sameName(x, y)))];
  const sellers = [...(old?.sellers ?? [])];
  for (const s of d.sellers.map(x => ({ name: x.name.trim(), phone: x.phone.trim(), email: x.email.trim() })).filter(x => x.name || x.phone || x.email)) {
    const i = sellers.findIndex(x => (s.name && sameName(x.name, s.name)) || (!!digits(s.phone) && digits(x.phone) === digits(s.phone)) || (s.email && sameName(x.email, s.email)));
    if (i < 0) sellers.push(s); else sellers[i] = { name: sellers[i].name || s.name, phone: sellers[i].phone || s.phone, email: sellers[i].email || s.email };
  }
  // A site he read is in the note (or in the address): it gets its own place.
  const kinds = join(old?.kinds ?? [], d.kinds.filter(k => [...KINDS, ...PARTS, ...CARS].some(x => x.id === k)));
  const all: SupplierEdit = {
    company: old?.company ?? d.company, nick: old?.nick || (d.nick ?? '').trim().slice(0, 60), sellers, places: join(old?.places ?? [], d.places.filter(p => PLACES.includes(p))), address: old?.address || d.address, brands: join(old?.brands ?? [], d.brands),
    kinds: withSites(kinds, [...(old ? sitesOf(old) : []), ...draftSites(d)]), service: old?.service || d.service, note: withoutSites(old?.note ?? '') || withoutSites(d.note ?? ''),
  };
  if (old) return { supplier: await saveSupplier(owner, old.id, all), added: false };
  const { data, error } = await supabase.from('suppliers').insert([{ ...all, owner, company: all.company.trim(), address: all.address.trim(), service: all.service.trim(), note: all.note.trim() }]).select(COLS).single();
  if (error) throw say(error);
  return { supplier: data as Supplier, added: true };
}
