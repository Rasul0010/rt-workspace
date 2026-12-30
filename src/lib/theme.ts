// Site look: accent colour, corner style and wallpaper. Saved per device (localStorage)
// and applied as CSS variables on <html>; tailwind's accent / blue / indigo / sky and
// the border radii read them (see tailwind.config.js and index.css).

export type ColorId = 'blue' | 'emerald' | 'sunset' | 'violet' | 'khaki' | 'graphite';
export type WallId = 'none' | 'glow' | 'dots' | 'grid' | 'aurora' | 'lines';
export type CornerId = 'soft' | 'round' | 'sharp';
export interface Look { color: ColorId; wall: WallId; corners: CornerId }

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

export const COLORS: { id: ColorId; label: string; shades: string[] }[] = [
  { id: 'blue', label: 'Синий', shades: ['#f0f6ff', '#e1edfe', '#c2dbfd', '#8fbcfb', '#4f97f5', '#1a7fee', '#0071e3', '#0062c4', '#00519f', '#003f7d', '#002a55'] },
  { id: 'emerald', label: 'Изумруд', shades: ['#eff6f3', '#dcebe5', '#b7d5ca', '#84b3a2', '#4a8a75', '#1f5c49', '#0e3b2e', '#0b3025', '#09271e', '#071e17', '#04120e'] },
  { id: 'sunset', label: 'Закат', shades: ['#fff7ed', '#ffedd5', '#fed7aa', '#fdba74', '#fb923c', '#f97316', '#ea580c', '#c2410c', '#9a3412', '#7c2d12', '#431407'] },
  { id: 'violet', label: 'Лаванда', shades: ['#f5f3ff', '#ede9fe', '#ddd6fe', '#c4b5fd', '#a78bfa', '#8b5cf6', '#7c3aed', '#6d28d9', '#5b21b6', '#4c1d95', '#2e1065'] },
  { id: 'khaki', label: 'Хаки', shades: ['#f8f7ef', '#efeddc', '#dfdbb9', '#c8c28d', '#aaa365', '#8a8449', '#6b6736', '#56532b', '#434123', '#33321c', '#1d1c0f'] },
  { id: 'graphite', label: 'Графит', shades: ['#f6f6f7', '#ececee', '#d9d9de', '#b8b8c0', '#8e8e98', '#6b6b75', '#3a3a40', '#2c2c31', '#1f1f23', '#161619', '#0c0c0e'] },
];

export const WALLS: { id: WallId; label: string; image: string; size: string }[] = [
  { id: 'none', label: 'Без обоев', image: 'none', size: 'auto' },
  { id: 'glow', label: 'Сияние', size: 'auto',
    image: 'radial-gradient(70% 60% at 0% 0%, rgb(var(--ac-200) / 0.55), transparent 70%), radial-gradient(60% 55% at 100% 100%, rgb(var(--ac-100) / 0.9), transparent 70%)' },
  { id: 'dots', label: 'Точки', size: '18px 18px',
    image: 'radial-gradient(rgb(var(--ac-400) / 0.28) 1.1px, transparent 1.4px)' },
  { id: 'grid', label: 'Сетка', size: '28px 28px',
    image: 'linear-gradient(rgb(var(--ac-300) / 0.22) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--ac-300) / 0.22) 1px, transparent 1px)' },
  { id: 'aurora', label: 'Аврора', size: 'auto',
    image: 'radial-gradient(55% 50% at 10% 10%, rgb(255 182 193 / 0.45), transparent 70%), radial-gradient(50% 50% at 90% 20%, rgb(147 197 253 / 0.45), transparent 70%), radial-gradient(60% 55% at 50% 100%, rgb(167 243 208 / 0.45), transparent 70%)' },
  { id: 'lines', label: 'Полосы', size: 'auto',
    image: 'repeating-linear-gradient(135deg, rgb(var(--ac-200) / 0.28) 0 2px, transparent 2px 22px)' },
];

export const CORNERS: { id: CornerId; label: string; r: [number, number, number, number, number, number] }[] = [
  // DEFAULT, md, lg, xl, 2xl, 3xl
  { id: 'soft', label: 'Мягкие', r: [6, 8, 10, 14, 18, 22] },
  { id: 'round', label: 'Круглые', r: [8, 11, 14, 20, 26, 32] },
  { id: 'sharp', label: 'Строгие', r: [3, 4, 5, 6, 8, 10] },
];

export const THEMES: { id: string; label: string; look: Look }[] = [
  { id: 'emerald', label: 'Изумруд', look: { color: 'emerald', wall: 'none', corners: 'soft' } }, // the look of the site
  { id: 'classic', label: 'Классика', look: { color: 'blue', wall: 'none', corners: 'soft' } },
  { id: 'sunset', label: 'Закат', look: { color: 'sunset', wall: 'aurora', corners: 'soft' } },
  { id: 'lavender', label: 'Лаванда', look: { color: 'violet', wall: 'dots', corners: 'round' } },
  { id: 'khaki', label: 'Хаки', look: { color: 'khaki', wall: 'lines', corners: 'soft' } },
  { id: 'graphite', label: 'Графит', look: { color: 'graphite', wall: 'grid', corners: 'sharp' } },
];

const KEY = 'rt_look', GREEN = 'rt_look_green'; // the site became green: a colour chosen before that gives way once
const DEFAULT: Look = THEMES[0].look;

export function getLook(): Look {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Look> | null;
    if (!v) return DEFAULT;
    if (!localStorage.getItem(GREEN)) v.color = DEFAULT.color;
    return {
      color: COLORS.some(c => c.id === v.color) ? v.color! : DEFAULT.color,
      wall: WALLS.some(w => w.id === v.wall) ? v.wall! : DEFAULT.wall,
      corners: CORNERS.some(c => c.id === v.corners) ? v.corners! : DEFAULT.corners,
    };
  } catch { return DEFAULT; }
}

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(' ');

export function applyLook(look: Look = getLook()) {
  const s = document.documentElement.style;
  const color = COLORS.find(c => c.id === look.color) ?? COLORS[0];
  STEPS.forEach((step, i) => s.setProperty(`--ac-${step}`, channels(color.shades[i])));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color.shades[6]);
  const wall = WALLS.find(w => w.id === look.wall) ?? WALLS[0];
  s.setProperty('--rt-wall', wall.image);
  s.setProperty('--rt-wall-size', wall.size);
  const corners = CORNERS.find(c => c.id === look.corners) ?? CORNERS[0];
  ['', '-md', '-lg', '-xl', '-2xl', '-3xl'].forEach((k, i) => s.setProperty(`--r${k}`, `${corners.r[i]}px`));
}

export function saveLook(look: Look) {
  localStorage.setItem(KEY, JSON.stringify(look)); localStorage.setItem(GREEN, '1');
  applyLook(look);
}

export const themeOf = (look: Look) => THEMES.find(t => t.look.color === look.color && t.look.wall === look.wall && t.look.corners === look.corners)?.id ?? null;
