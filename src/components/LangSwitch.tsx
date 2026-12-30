import { lang, setLang, type Lang } from '../lib/lang';

const LANGS: [Lang, string][] = [['ru', 'Русский'], ['en', 'English']];

/** Russian or English for the whole site. */
export default function LangSwitch({ className = '' }: { className?: string }) {
  return (
    <div role="group" aria-label="Язык" className={`inline-flex rounded-[10px] bg-black/[0.06] p-[3px] ${className}`}>
      {LANGS.map(([id, label]) => (
        <button key={id} type="button" lang={id} aria-pressed={lang === id} onClick={() => setLang(id)}
          className={`h-8 rounded-[8px] px-3.5 text-[13.5px] font-medium transition-colors ${lang === id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-800'}`}>{label}</button>
      ))}
    </div>
  );
}
