const letters = (name: string) => { const w = name.trim().split(/[\s.,-]+/).filter(Boolean); return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? '')).toUpperCase() || '+'; };
const SIZE = { sm: 'h-10 w-10 rounded-[11px] text-[15px]', lg: 'h-[84px] w-[84px] rounded-[22px] text-[32px]' };
/** The letters of a supplier, the same quiet green for everyone. */
export default function SupplierFace({ name, size = 'sm' }: { name: string; size?: keyof typeof SIZE }) {
  return <span aria-hidden className={`flex shrink-0 items-center justify-center bg-accent-50 font-semibold tracking-tight text-accent-700 ${SIZE[size]}`}>{letters(name)}</span>;
}
