#!/usr/bin/env node
// Makes one file of the «dog» Edge Function, to paste into the Supabase dashboard:
//   node scripts/bundle-dog.cjs <output file>
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = process.argv[2];
if (!out) { console.error('Usage: node scripts/bundle-dog.cjs <output file>'); process.exit(1); }
require('esbuild').buildSync({ entryPoints: [path.join(root, 'supabase/functions/dog/index.ts')], bundle: true, format: 'esm', platform: 'neutral', external: ['npm:*'], charset: 'utf8', outfile: out });
console.log('OK', out);
