import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// The photos and videos of the orders are closed: a link is given only to a signed-in person and ends after 12 hours.
type Bucket = 'invoice-photos' | 'invoice-videos';
const HOUR = 3600_000, links = new Map<string, { url: string; till: number }>();

export async function mediaLinks(bucket: Bucket, paths: string[]): Promise<Record<string, string>> {
  const now = Date.now(), key = (p: string) => `${bucket}/${p}`, need = [...new Set(paths)].filter(p => !((links.get(key(p))?.till ?? 0) > now));
  if (need.length) {
    const { data } = await supabase.storage.from(bucket).createSignedUrls(need, 12 * 3600);
    for (const d of data ?? []) if (d.path && d.signedUrl) links.set(key(d.path), { url: d.signedUrl, till: now + 11 * HOUR });
  }
  return Object.fromEntries(paths.flatMap(p => { const l = links.get(key(p)); return l ? [[p, l.url]] : []; }));
}

/** Links for what is on the screen. They stay the same while they work, so a picture is not loaded twice. */
export function useMediaLinks(bucket: Bucket, paths: string[]): Record<string, string> {
  const [got, setGot] = useState<Record<string, string>>({}), all = paths.join('\n');
  useEffect(() => {
    if (!all) return;
    let here = true;
    const load = () => mediaLinks(bucket, all.split('\n')).then(l => { if (here) setGot(l); }, () => undefined);
    void load();
    const t = setInterval(load, HOUR / 4);
    return () => { here = false; clearInterval(t); };
  }, [bucket, all]);
  return got;
}
