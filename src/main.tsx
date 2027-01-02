import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { KaidoIntro } from './components/Kaido';
import './index.css';
import { applyLook } from './lib/theme';
import './lib/windows';

applyLook();
// The extra fonts do not hold the page back. (No «onload» in the page: code inside it is forbidden, see vite.config.ts.)
document.querySelectorAll<HTMLLinkElement>('link[data-late]').forEach(l => { l.media = 'all'; });
import { applySiteFont, getSiteFont } from './lib/siteFont';

// The font chosen in «Бухгалтер» applies to the whole site.
applySiteFont(getSiteFont(), false);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <KaidoIntro />
  </StrictMode>
);

// Installable app (phone / laptop) + push notifications.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`); });
}
