import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { applyLook } from './lib/theme';
import './lib/windows';

applyLook();
import { applySiteFont, getSiteFont } from './lib/siteFont';

// The font chosen in «Бухгалтер» applies to the whole site.
applySiteFont(getSiteFont(), false);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Installable app (phone / laptop) + push notifications.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`); });
}
