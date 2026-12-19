/** @type {import('tailwindcss').Config} */

// ── Design system: minimal, grey ────────────────────────────────────
// Neutrals: one clean grey scale. Every grey family used in the codebase
// (zinc / slate / gray / neutral / stone) maps to it, so all pages share
// the same greys.
// Apple greys: #f5f5f7 surfaces, #1d1d1f text, #86868b secondary text.
const grey = {
  50: '#fbfbfd',
  100: '#f5f5f7',
  200: '#e8e8ed',
  300: '#d2d2d7',
  400: '#aeaeb2',
  500: '#86868b',
  600: '#6e6e73',
  700: '#424245',
  800: '#2c2c2e',
  900: '#1d1d1f',
  950: '#111112',
};

// Brand accent: graphite grey. Blue / indigo / sky resolve to it, so
// every action colour in the app is the same grey tone.
// Brand accent: Apple blue (#0071e3) — primary buttons, links, the open section.
// Blue / indigo / sky resolve to it.
// The shades come from CSS variables (--ac-50 … --ac-950, "r g b"), so the colour can be
// switched in Настройки → Оформление (src/lib/theme.ts). Defaults are in index.css.
const accent = Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
  .map(s => [s, `rgb(var(--ac-${s}) / <alpha-value>)`]));

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        zinc: grey,
        slate: grey,
        gray: grey,
        neutral: grey,
        stone: grey,
        blue: accent,
        indigo: accent,
        sky: accent,
        accent: accent,
        ink: '#18181b',
        // Real blue for user-chosen row colours (e.g. «Синий» in «Бухгалтер»),
        // which must stay blue even though `blue` maps to the grey accent.
        tagblue: { 50: '#eff6ff', 100: '#dbeafe', 200: '#bfdbfe', 300: '#93c5fd', 400: '#60a5fa', 500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8' },
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Helvetica Neue"', '"Golos Text"', 'system-ui', 'sans-serif'],
        calibri: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Golos Text"', 'system-ui', 'sans-serif'],
        mono: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Golos Text"', 'system-ui', 'sans-serif'],
        pro: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Display"', '"Golos Text"', 'system-ui', 'sans-serif'],
      },
      // Quiet type: no heavy weights
      fontWeight: {
        bold: '600',
        extrabold: '600',
        black: '700',
      },
      // Small, consistent radii
      // Apple-like rounded corners
      borderRadius: {
        DEFAULT: 'var(--r, 6px)',
        md: 'var(--r-md, 8px)',
        lg: 'var(--r-lg, 10px)',
        xl: 'var(--r-xl, 14px)',
        '2xl': 'var(--r-2xl, 18px)',
        '3xl': 'var(--r-3xl, 22px)',
      },
      // Barely-there shadows; thin borders do the separating
      // Soft, layered shadows (Apple cards and popovers)
      boxShadow: {
        sm: '0 1px 2px rgb(0 0 0 / 0.04)',
        DEFAULT: '0 1px 3px rgb(0 0 0 / 0.05), 0 1px 2px rgb(0 0 0 / 0.03)',
        md: '0 4px 14px rgb(0 0 0 / 0.06), 0 1px 3px rgb(0 0 0 / 0.04)',
        lg: '0 12px 32px rgb(0 0 0 / 0.08), 0 2px 6px rgb(0 0 0 / 0.04)',
        xl: '0 20px 50px rgb(0 0 0 / 0.12), 0 4px 10px rgb(0 0 0 / 0.04)',
        '2xl': '0 30px 80px rgb(0 0 0 / 0.18), 0 6px 16px rgb(0 0 0 / 0.06)',
      },
      ringWidth: {
        4: '2px',
      },
    },
  },
  plugins: [],
};
