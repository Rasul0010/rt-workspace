// A link that opens WhatsApp with the message ready; the user presses «send» there himself.
// The number goes only to WhatsApp, never to the AI.

const CODES: [RegExp, string, /** digits after the code */ number][] = [
  [/эмират|оаэ|дубай|uae|emirates|dubai|^ae$/i, '971', 9], [/таджик|tajik|^tj$/i, '992', 9], [/узбек|uzbek|^uz$/i, '998', 9], [/кирг|кырг|kyrgyz|^kg$/i, '996', 9],
  [/казах|kazakh|^kz$/i, '7', 10], [/росси|russia|^ru$/i, '7', 10], [/афган|afghan|^af$/i, '93', 9], [/туркмен|turkmen|^tm$/i, '993', 8],
  [/^cn$/i, '86', 11], [/^tr$/i, '90', 10], [/^ir$/i, '98', 10], [/^pk$/i, '92', 10], [/^in$/i, '91', 10], [/^sa$/i, '966', 9], [/^by$/i, '375', 9], [/^ua$/i, '380', 9],
];
/** One number as WhatsApp takes it: digits with the country code. '' when the country is not clear. */
export function waNumber(raw: string, country = ''): string {
  const d = raw.replace(/\D/g, '');
  if (/^\s*\+/.test(raw)) return d.length >= 9 && d.length <= 15 ? d : '';
  if (/^00[1-9]/.test(d)) return d.length >= 11 ? d.slice(2) : '';
  const home = CODES.find(([r]) => r.test(country.trim()));
  // Written as a mobile of the Emirates. A client from another country may have such a number at home: not guessed, a message must not go to a stranger.
  if (/^05\d{8}$/.test(d)) return !country.trim() || home?.[1] === '971' ? `971${d.slice(1)}` : '';
  if (home) {
    const [, code, n] = home, own = d.replace(/^0/, '');
    if (d.startsWith(code) && d.length === code.length + n) return d;
    if (own.length === n) return code + own;
    if (code === '7' && /^8\d{10}$/.test(d)) return `7${d.slice(1)}`;
  }
  return CODES.some(([, code, n]) => code.length === 3 && d.startsWith(code) && d.length === code.length + n) ? d : '';
}
/** Every number of a client: one in a row, or with commas between them. */
export const waNumbers = (phones: string | null | undefined, country?: string | null) => [...new Set((phones ?? '').split(/[\n,;/]+/).map(p => waNumber(p, country ?? '')).filter(Boolean))];
/** Opens the WhatsApp app itself, on a computer and on a phone. Without a number it asks to whom to send. */
export const waLink = (number: string, text: string) => `whatsapp://send?${number ? `phone=${number}&` : ''}text=${encodeURIComponent(text)}`;
/** The same in the browser, for a device without the app. */
export const waWeb = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;

/** The two WhatsApps a device may have. A page cannot see which of them are there, so the user chooses. */
export function waChoices(number: string): { label: string; href: string; target?: string }[] {
  if (!onPhone()) return WA_HOW.map(h => ({ label: h.label, ...waTo(number, '', h.id) }));
  const android = /Android/i.test(navigator.userAgent), to = (scheme: string, pack: string) => android ? `intent://send?phone=${number}#Intent;scheme=whatsapp;package=${pack};end` : `${scheme}://send?phone=${number}`;
  return [{ label: 'WhatsApp', href: to('whatsapp', 'com.whatsapp') }, { label: 'WhatsApp Business', href: to('whatsapp-smb', 'com.whatsapp.w4b') }];
}

// A computer may have two of them with different accounts: the app and WhatsApp Web. The user chooses once, this computer remembers.
export type WaHow = 'app' | 'web';
export const WA_HOW: { id: WaHow; label: string; about: string }[] = [{ id: 'app', label: 'Приложение WhatsApp', about: 'Программа на этом компьютере' }, { id: 'web', label: 'WhatsApp Web', about: 'Откроется в браузере' }];
const HOW_KEY = 'workspace_whatsapp';
export const WA_CHANGED = 'rt-whatsapp-chosen';
/** A phone has its own app and is never asked. */
export const onPhone = () => /iPhone|iPad|Android/i.test(navigator.userAgent) || navigator.maxTouchPoints > 0;
/** '' = not chosen yet on this computer. */
export function waHow(): WaHow | '' {
  if (onPhone()) return 'app';
  try { const v = localStorage.getItem(HOW_KEY); return v === 'app' || v === 'web' ? v : ''; } catch { return 'app'; }
}
export function keepWaHow(how: WaHow) { try { localStorage.setItem(HOW_KEY, how); } catch { /* storage unavailable: asked again next time */ } window.dispatchEvent(new Event(WA_CHANGED)); }
/** Where a press leads: for <a>. */
export const waTo = (number: string, text: string, how: WaHow | '') => how === 'web'
  ? { href: `https://web.whatsapp.com/send?${number ? `phone=${number}&` : ''}text=${encodeURIComponent(text)}`, target: 'rt-whatsapp' }
  : { href: waLink(number, text) };

/** The panel of Claude shows the site, but lets no page start a program. */
export const inClaude = () => /\bClaude\//.test(navigator.userAgent);
let dropWait = () => { /* nothing is waited for */ };
/** Goes to WhatsApp by itself: a link in a menu that closes at the press may be lost. `onStuck`: the app has not come to the front. */
export function openWa(number: string, text: string, how: WaHow, onStuck: () => void) {
  const to = waTo(number, text, how);
  if (how === 'web') { if (!window.open(to.href, to.target)) onStuck(); return; }
  dropWait();
  const left = () => { clearTimeout(t); window.removeEventListener('blur', left); document.removeEventListener('visibilitychange', left); };
  const t = setTimeout(() => { left(); onStuck(); }, inClaude() ? 300 : 2500);
  window.addEventListener('blur', left); document.addEventListener('visibilitychange', left);
  dropWait = left;
  // A link that stays in the page: the one that was pressed may already be gone with its menu.
  const a = Object.assign(document.createElement('a'), { href: to.href });
  a.hidden = true; document.body.append(a); a.click(); setTimeout(() => a.remove(), 1000);
}
