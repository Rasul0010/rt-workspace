// Font of the whole site, chosen in Настройки → Оформление or in «Запросы» (the small «Аа» next to the title).
// Remembered in this browser and applied as soon as the site opens (main.tsx).
// The Arabic text (Amiri) keeps its own font.

export const SITE_FONTS = [
  { name: 'SF Pro', label: 'SF Pro — Apple (стандартный)' },
  { name: 'Golos Text', label: 'Golos Text' },
  { name: 'Inter', label: 'Inter' },
  { name: 'Manrope', label: 'Manrope' },
  { name: 'Montserrat', label: 'Montserrat' },
  { name: 'Roboto', label: 'Roboto' },
  { name: 'PT Sans', label: 'PT Sans' },
  { name: 'IBM Plex Sans', label: 'IBM Plex Sans' },
  { name: 'Rubik', label: 'Rubik' },
  { name: 'Nunito', label: 'Nunito' },
  { name: 'Open Sans', label: 'Open Sans' },
  { name: 'Fira Sans', label: 'Fira Sans' },
  { name: 'Raleway', label: 'Raleway' },
  { name: 'Exo 2', label: 'Exo 2' },
  { name: 'Jost', label: 'Jost' },
  { name: 'Commissioner', label: 'Commissioner' },
  { name: 'Onest', label: 'Onest' },
  { name: 'Source Sans 3', label: 'Source Sans 3' },
  { name: 'Noto Sans', label: 'Noto Sans' },
  { name: 'Comfortaa', label: 'Comfortaa (округлый)' },
  { name: 'Lora', label: 'Lora (с засечками)' },
  { name: 'Playfair Display', label: 'Playfair Display (с засечками)' },
  { name: 'Roboto Mono', label: 'Roboto Mono (моноширинный)' },
];

const KEY = 'site_font';
const OLD_KEY = 'accountant_font'; // the earlier «Бухгалтер»-only choice
const DEFAULT = 'SF Pro'; // the system font of Apple devices (falls back to Golos Text elsewhere)
const GOOGLE_PRELOADED = 'Golos Text'; // loaded by index.html

export function getSiteFont(): string {
  try {
    // One-time move to the Apple-style default: the old default «Golos Text» becomes SF Pro.
    if (!localStorage.getItem('site_font_apple')) {
      localStorage.setItem('site_font_apple', '1');
      if ((localStorage.getItem(KEY) || 'Golos Text') === 'Golos Text') { localStorage.removeItem(KEY); localStorage.removeItem(OLD_KEY); }
    }
    const v = localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY) || DEFAULT;
    return SITE_FONTS.some(f => f.name === v) ? v : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

function loadGoogleFont(name: string) {
  if (name === DEFAULT || name === GOOGLE_PRELOADED) return; // system font / already loaded by index.html
  const id = `site-font-${name.replace(/\s+/g, '-')}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(name).replace(/%20/g, '+')}:wght@400;500;600;700&display=swap`;
  document.head.appendChild(link);
}

/** Applies the font to every page of the site and remembers it. */
export function applySiteFont(name: string, remember = true) {
  if (remember) {
    try { localStorage.setItem(KEY, name); localStorage.removeItem(OLD_KEY); } catch { /* storage unavailable */ }
  }
  let style = document.getElementById('site-font-style') as HTMLStyleElement | null;
  if (name === DEFAULT) { style?.remove(); return; }
  loadGoogleFont(name);
  if (!style) {
    style = document.createElement('style');
    style.id = 'site-font-style';
    document.head.appendChild(style);
  }
  const arabic = '[style*="Amiri"]';
  style.textContent = `html, body, body *:not(${arabic}):not(${arabic} *) { font-family: '${name}', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'Helvetica Neue', 'Golos Text', system-ui, sans-serif !important; }`;
}
