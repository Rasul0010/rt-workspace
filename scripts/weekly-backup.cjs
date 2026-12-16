#!/usr/bin/env node
// RT Workspace — weekly copy of ALL data onto this Mac (run by the «RT weekly backup» task).
//   Tables  → RT workspace/RT-data-backups/<YYYY-MM-DD>/<table>.json   (last 12 weekly copies kept)
//   Photos / videos → RT workspace/RT-data-backups/storage/<bucket>/…  (only new or changed files)
// Read-only: uses the Supabase «backup» function with the token in ~/.config/rt-backup/token.
const fs = require('fs');
const path = require('path');
const os = require('os');

const FN = 'https://oehpxwvwqahdyejztkna.supabase.co/functions/v1/backup';
const STORAGE = 'https://oehpxwvwqahdyejztkna.supabase.co/storage/v1/object/public';
const ROOT = path.resolve(__dirname, '../../RT-data-backups');
const KEEP = 12;

const token = fs.readFileSync(path.join(os.homedir(), '.config/rt-backup/token'), 'utf8').trim();
const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });

async function get(q) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(FN + q, { headers: { 'x-backup-token': token } });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || r.status);
      return body;
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise(r => setTimeout(r, 3000 * i));
    }
  }
}

(async () => {
  const dir = path.join(ROOT, day);
  const tmp = dir + '.partial';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });

  const summary = { date: day, taken_at: new Date().toISOString(), tables: {}, files: { total: 0, new: 0, bytes: 0 } };
  const { tables } = await get('');
  for (const t of tables) {
    const rows = await get(`?table=${t}`);
    fs.writeFileSync(path.join(tmp, `${t}.json`), JSON.stringify(rows, null, 1));
    summary.tables[t] = rows.length;
  }

  const files = await get('?table=_files');
  fs.writeFileSync(path.join(tmp, '_files.json'), JSON.stringify(files, null, 1));
  for (const f of files) {
    const out = path.join(ROOT, 'storage', f.bucket, f.name);
    summary.files.total++;
    summary.files.bytes += f.size || 0;
    if (fs.existsSync(out) && (!f.size || fs.statSync(out).size === f.size)) continue;
    const url = `${STORAGE}/${f.bucket}/${f.name.split('/').map(encodeURIComponent).join('/')}`;
    const r = await fetch(url);
    if (!r.ok) { summary.files.failed = (summary.files.failed || 0) + 1; continue; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    summary.files.new++;
  }

  fs.writeFileSync(path.join(tmp, '_summary.json'), JSON.stringify(summary, null, 2));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir); // only a complete copy gets the date name

  // keep the newest KEEP dated copies
  const dated = fs.readdirSync(ROOT).filter(n => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
  for (const old of dated.slice(0, Math.max(0, dated.length - KEEP))) fs.rmSync(path.join(ROOT, old), { recursive: true, force: true });

  const line = `${new Date().toISOString()} OK ${day}: ${Object.values(summary.tables).reduce((a, b) => a + b, 0)} rows in ${tables.length} tables, ${summary.files.total} files (${summary.files.new} new${summary.files.failed ? `, ${summary.files.failed} FAILED` : ''})`;
  fs.appendFileSync(path.join(ROOT, 'backup.log'), line + '\n');
  console.log(line);
  if (summary.files.failed) process.exitCode = 2;
})().catch(e => {
  const line = `${new Date().toISOString()} FAILED ${day}: ${e.message}`;
  try { fs.mkdirSync(ROOT, { recursive: true }); fs.appendFileSync(path.join(ROOT, 'backup.log'), line + '\n'); } catch { /* ignore */ }
  console.error(line);
  process.exit(1);
});
