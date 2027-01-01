import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error a plain script
import russianAndEnglish from './tools/translate.js';

// What the page may load and where it may send data. Anything else (a foreign script, a foreign server) is refused by the browser.
const ALLOWED = [
  "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  "connect-src 'self' blob: data: https://oehpxwvwqahdyejztkna.supabase.co wss://oehpxwvwqahdyejztkna.supabase.co https://api.github.com https://fonts.googleapis.com https://fonts.gstatic.com",
].join('; ');
const onlyOurs = () => ({ name: 'only-ours', apply: 'build' as const, transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: ALLOWED }, injectTo: 'head-prepend' as const }] });

// https://vitejs.dev/config/
// On GitHub Pages the site lives at /<repo-name>/; the deploy workflow sets BASE_PATH.
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [russianAndEnglish(), react(), onlyOurs()],
  // acco/ is the same site as the accountant's app «ACCO», without the logo (src/components/Logo.tsx); a/ is its first address, kept for those who have it.
  build: { rollupOptions: { input: { index: 'index.html', a: 'a/index.html', acco: 'acco/index.html' } } },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
