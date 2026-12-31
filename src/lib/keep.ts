// What a section has already loaded is shown at once when the section is opened again, and read anew behind it.
// Anything written from this device to a table drops what was kept of it, so an old state is never shown after a change.
// Only in memory: gone with the page and at the sign-out.

const kept = new Map<string, { value: unknown; tables: string[] }>();
const wrote = new Map<string, number>(), busy = new Map<string, number>(); // when a table was last written; writes on their way
let step = 0;

export const keptOf = <T,>(key: string) => kept.get(key)?.value as T | undefined;

/** Taken before the reading starts. `fresh`: nothing was written meanwhile, so the answer is the present state. */
export function keeper(key: string, tables: string[]) {
  const from = step;
  const fresh = () => tables.every(t => !busy.get(t) && (wrote.get(t) ?? wrote.get('*') ?? 0) <= from && (wrote.get('*') ?? 0) <= from);
  return { fresh, put: (value: unknown) => { if (fresh()) kept.set(key, { value, tables }); } };
}

function touch(table: string) {
  wrote.set(table, ++step);
  for (const [k, v] of kept) if (table === '*' || v.tables.includes(table)) kept.delete(k);
}
export const forget = () => touch('*');

/** The way to the base: notices every write. */
export const watchedFetch: typeof fetch = async (input, init) => {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const table = method === 'GET' || method === 'HEAD' ? undefined : /\/rest\/v1\/(?!rpc\/)([^?/]+)/.exec(url)?.[1];
  if (!table) return fetch(input, init);
  touch(table); busy.set(table, (busy.get(table) ?? 0) + 1);
  try { return await fetch(input, init); } finally { busy.set(table, (busy.get(table) ?? 1) - 1); touch(table); }
};
