// Websites of a supplier. Kept among his kinds as «web:gulf.ae», so the base needs no new column. Pure.
// Those saved earlier have the site in the note: it is found there until the card is saved with «Изменить».

const MARK = 'web:';
/** Without «https://» or «www.» only these endings count in a text: «Co.Ltd» and «L.L.C» are not sites. */
const ENDS = 'com|ae|net|org|info|biz|co|io|shop|store|online|me|sa|qa|om|kw|bh|ru|tj|uz|kz|kg|cn|hk|tw|jp|kr|in|pk|tr|ir|de|fr|it|es|uk|eu|pl|cz|nl|se|us|sg|my|th';
const PATH = '(?:\\/[^\\s,;|<>"»)]*)?';
const FOUND = `(?<![@\\p{L}\\d._-])(?:(?:https?:\\/\\/|www\\.)[\\p{L}\\d-]+(?:\\.[\\p{L}\\d-]+)*|[\\p{L}\\d-]+(?:\\.[\\p{L}\\d-]+)*\\.(?:${ENDS}))(?![@\\p{L}\\d_-]|\\.[\\p{L}\\d])${PATH}`;
/** «HTTPS://WWW.Gulf.AE/» → «gulf.ae»; '' = not a site. */
export function siteName(text: string): string {
  const t = text.trim().replace(/^https?:\/\//i, '').replace(/[/.,;]+$/, ''), cut = t.search(/[/?#]/), host = (cut < 0 ? t : t.slice(0, cut)).toLowerCase().replace(/^www\./, '');
  return /^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?::\d+)?$/u.test(host) && !/^[\d.]+$/.test(host) ? host + (cut < 0 ? '' : t.slice(cut)) : '';
}
const once = (l: string[]) => l.filter((x, i) => x && l.indexOf(x) === i);
export const sitesIn = (text: string) => once((text.match(new RegExp(FOUND, 'giu')) ?? []).map(siteName));
/** The text without the sites and their label. */
export const withoutSites = (text: string) => (sitesIn(text).length ? text.replace(new RegExp(`(?:(?:веб-?)?сайты?|web-?\\s?site|web|site)?\\s*[:—–-]?\\s*${FOUND}[.,;]?`, 'giu'), ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/^[\s,;.]+|[\s,;]+$/g, '') : text);

const kept = (kinds: string[]) => kinds.filter(k => k.startsWith(MARK)).map(k => k.slice(MARK.length));
export const sitesOf = (s: { kinds: string[]; note?: string }) => { const l = kept(s.kinds); return l.length ? l : sitesIn(s.note ?? ''); };
export const withSites = (kinds: string[], sites: string[]) => [...kinds.filter(k => !k.startsWith(MARK)), ...once(sites).map(x => MARK + x)];
/** Typed by hand: «gulf.ae, gulf.com». null = something there is not a site. */
export function typedSites(text: string): string[] | null {
  const l = text.split(/[\s,;]+/).filter(Boolean).map(siteName);
  return l.some(x => !x) ? null : once(l);
}
