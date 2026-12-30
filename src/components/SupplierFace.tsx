/** Every supplier has a colour of his own, the same everywhere in the section. */
const COLORS = ['#0a84ff', '#ff9500', '#30b058', '#af52de', '#ff375f', '#22a5bd', '#5e5ce6', '#a2845e', '#e8590c', '#0f8a7e'];
const start = (name: string) => { let h = 7; for (const c of name.trim().toLowerCase().replace(/\s+/g, ' ')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % COLORS.length; };
export const colorOf = (name: string) => COLORS[start(name)];
/** For names shown side by side: two of them never look the same while there are colours left. */
export function colorsFor(names: string[]): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  for (const n of names) {
    let i = start(n);
    for (let k = 0; k < COLORS.length && used.has(COLORS[i]); k++) i = (i + 1) % COLORS.length;
    if (used.size >= COLORS.length - 1) used.clear();
    used.add(COLORS[i]); out.set(n, COLORS[i]);
  }
  return out;
}
const letters = (name: string) => { const w = name.trim().split(/[\s.,-]+/).filter(Boolean); return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? '')).toUpperCase() || '+'; };
const SIZE = { sm: 'h-10 w-10 rounded-[11px] text-[15px]', md: 'h-14 w-14 rounded-[15px] text-[20px]', lg: 'h-[84px] w-[84px] rounded-[22px] text-[32px]' };
/** As the icon of an app. */
export default function SupplierFace({ name, color = colorOf(name), size = 'sm' }: { name: string; color?: string; size?: keyof typeof SIZE }) {
  return <span aria-hidden className={`flex shrink-0 items-center justify-center font-semibold tracking-tight text-white ${SIZE[size]}`} style={{ backgroundColor: color, backgroundImage: 'linear-gradient(rgb(255 255 255 / 0.22), rgb(255 255 255 / 0))' }}>{letters(name)}</span>;
}
