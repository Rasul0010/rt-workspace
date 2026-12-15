import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { applySiteFont, getSiteFont } from './lib/siteFont';

// The font chosen in «Бухгалтер» applies to the whole site.
applySiteFont(getSiteFont(), false);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
