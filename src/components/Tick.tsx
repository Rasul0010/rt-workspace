import { Check } from 'lucide-react';

/** Stands for a moment where the button was: it is written. */
export default function Tick({ wide = false }: { wide?: boolean }) {
  return <span role="img" aria-label="Готово" className={`rt-tick flex h-9 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white ${wide ? 'w-[88px]' : 'w-9'}`}><Check size={18} strokeWidth={2.6} /></span>;
}
