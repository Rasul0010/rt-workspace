import { othersOf, sameName, whoIs, type Named } from './supplierSums';

// One supplier written in the orders in different ways: «ARC» and «ARC Auto Parts». Only suggests, the user decides. Pure.

/** Words that many companies have: they say nothing about which one it is. */
const COMMON = new Set('auto autos automotive car cars parts part spare spares trading general group motors lubricants company co llc fzco fze fzc dwc ltd limited inc est establishment international the al and'.split(' '));
const LATIN: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const wordsOf = (name: string) => name.toLowerCase().replace(/[а-яё]/g, c => LATIN[c]).replace(/(?<=\b[a-z])\.(?=[a-z]\b)/g, '').split(/[^a-z\d]+/).filter(Boolean);
/** One letter wrong, missing or too many. */
function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
}
export function similar(a: string, b: string): boolean {
  const all = [wordsOf(a), wordsOf(b)], core = all.map(l => l.filter(w => !COMMON.has(w))), [x, y] = core.map(l => l.join('')).sort((p, q) => p.length - q.length);
  if (x.length < 2 || /^\d+$/.test(x)) return false;
  const [s, l] = [...core].sort((p, q) => p.length - q.length);
  return nearly(x, y) || nearly(all[0].join(''), all[1].join('')) || s.every((w, i) => w === l[i]) || (x.length >= 4 && y.startsWith(x));
}

/** `to`: the possible companies; without `id` it is not saved yet and is saved together with the first merge. */
export interface SameName { from: string; orders: number; to: { id: string; company: string }[] }
export function sameNames(written: { company: string; orders: number }[], saved: (Named & { id: string })[]): SameName[] {
  const loose = written.filter(w => !whoIs(saved, w.company)), out: SameName[] = [], left: typeof loose = [];
  for (const w of loose) {
    const to = saved.filter(s => [s.company, s.nick, ...othersOf(s)].some(n => n.trim() && similar(n, w.company)));
    if (to.length) out.push({ from: w.company, orders: w.orders, to: to.map(s => ({ id: s.id, company: s.company })) }); else left.push(w);
  }
  // None of them is saved: the whole group goes under its longest name.
  const groups: (typeof loose)[] = [];
  for (const w of left) {
    const near = groups.filter(g => g.some(x => similar(x.company, w.company)));
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push([...near.flat(), w]);
  }
  for (const g of groups) {
    const best = [...g].sort((a, b) => b.company.length - a.company.length || b.orders - a.orders)[0];
    for (const w of g) if (w !== best && !sameName(w.company, best.company)) out.push({ from: w.company, orders: w.orders, to: [{ id: '', company: best.company }] });
  }
  return out.sort((a, b) => b.orders - a.orders || a.from.localeCompare(b.from));
}
