import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error a plain script
import russianAndEnglish from './tools/translate.js';

// https://vitejs.dev/config/
// On GitHub Pages the site lives at /<repo-name>/; the deploy workflow sets BASE_PATH.
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [russianAndEnglish(), react()],
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
