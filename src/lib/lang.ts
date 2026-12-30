import en from './en.json';

// Russian or English, chosen in «Настройки» and kept on this device. The code is written in Russian;
// tools/translate.js wraps every label in __t while the site is built, and en.json holds the English.

export type Lang = 'ru' | 'en';
const KEY = 'rt_lang';
const words = en as Record<string, string>;
const saved = (): Lang => { try { return localStorage.getItem(KEY) === 'en' ? 'en' : 'ru'; } catch { return 'ru'; } };
export const lang: Lang = saved();
document.documentElement.lang = lang;

/** Labels are read once at the start, so the page opens anew. */
export function setLang(to: Lang) {
  if (to === lang) return;
  try { localStorage.setItem(KEY, to); } catch { return; }
  location.reload();
}

const fill = (s: string, a: unknown[]) => (a.length ? s.replace(/\{(\d+)\}/g, (m, i) => (+i < a.length ? String(a[+i]) : m)) : s);
/** The label in the chosen language; without a translation it stays Russian. */
export function __t(text: string, ...args: unknown[]): string {
  if (lang === 'ru') return fill(text, args);
  const found = words[text.replace(/\s+/g, ' ').trim()];
  if (found === undefined) return fill(text, args);
  return fill(text.match(/^\s*/)![0] + found + text.match(/\s*$/)![0], args);
}
/** The same, for a Russian text that comes from the base. */
export const tr = __t;
/** For dates with the month in words and for numbers. */
export const __loc = () => (lang === 'en' ? 'en-GB' : 'ru-RU');

let back: Map<string, string> | null = null;
/** From an English label back to the Russian one: Джорджик looks for buttons by their Russian names. */
export function toRu(label: string): string {
  if (lang === 'ru') return label;
  back ??= new Map(Object.entries(words).reverse().map(([ru, e]) => [e.toLowerCase(), ru]));
  return back.get(label.replace(/\s+/g, ' ').trim().toLowerCase()) ?? label;
}

/** true once after the language was changed on this device: Джорджик tells the server. */
export function langChosen(): boolean {
  try { const kept = localStorage.getItem('rt_lang'); if (!kept || kept === localStorage.getItem('rt_lang_told')) return false; localStorage.setItem('rt_lang_told', kept); return true; } catch { return false; }
}
