import { supabase } from './supabase';
import { inspect, type WatchData } from './watchdog';
import { loadWatchData } from './watchdata';
import { findClient, findOpen, think, type FoundProduct } from './dogBrain';
import { mayBeTable, paidAnswer, salesTable } from './dayStory';
import { monthAsked } from './monthStory';
import { fullMonth, loadMonth } from './monthFull';
import { weekAnswer } from './weekStory';
import { speaksHere } from './dogLearn';
import type { ChatLine, DogReply } from './dogActions';

// Answers without the AI: reads the site's rows under the user's own login and asks dogBrain.

let kept: { owner: string; at: number; data: Promise<WatchData> } | null = null;
/** After a change the next answer reads the rows again. */
export const forgetRows = () => { kept = null; };
function rows(owner: string): Promise<WatchData> {
  if (!kept || kept.owner !== owner || Date.now() - kept.at > 60000) {
    const data = loadWatchData(supabase, owner);
    data.catch(forgetRows);
    kept = { owner, at: Date.now(), data };
  }
  return kept.data;
}

/** Read ahead, so the first question is answered at once. */
export const warmRows = (owner: string) => { void rows(owner).catch(() => undefined); };
/** Tables that are only counted: shown at once, without the AI. */
async function monthAnswer(text: string, d: WatchData, owner: string): Promise<string | null> {
  const at = monthAsked(text), now = new Date();
  if (!at) return null;
  if (at > now) return 'Этот месяц ещё не наступил.';
  const recent = now.getTime() - new Date(at.getFullYear(), at.getMonth() + 1, 1).getTime() < 8 * 86400000; // advice on what is now
  return fullMonth(d, at, await loadMonth(owner, at), recent ? inspect(d).filter(speaksHere()) : null).text;
}
export const tableNow = (text: string, owner: string) => (mayBeTable(text) ? rows(owner).then(async d => (findClient(text.toLowerCase(), d.clients.map(c => c.code)) ? null : weekAnswer(text, d, inspect(d).filter(speaksHere())) ?? await monthAnswer(text, d, owner) ?? paidAnswer(text, d) ?? salesTable(text, d))) : Promise.resolve(null));
export const watchRows = (owner: string) => rows(owner);
export const openNow = (text: string, owner: string) => rows(owner).then(d => findOpen(text, d));
export const clientCodes = (owner: string) => rows(owner).then(d => d.clients.map(c => c.code), () => [] as string[]);

/** «R457A-050» → %R%457%A%0%50%: finds the article however its dashes and dots are written. */
const pattern = (article: string) => `%${(article.replace(/0(\d\d)$/, '0 $1').match(/[A-Z]+|\d+/gi) ?? []).join('%')}%`;
async function findProducts(article: string): Promise<FoundProduct[]> {
  const { data, error } = await supabase.from('products').select('id, article, brand, description, price_aed, price_usd, price_tjs').ilike('article', pattern(article)).order('article').limit(1000);
  if (error) throw error;
  return (data ?? []) as FoundProduct[];
}

export async function askLocal(text: string, history: ChatLine[], owner: string): Promise<DogReply> {
  try {
    const count = /сколько.*(товар|артикул)/i.test(text) ? supabase.from('products').select('id', { count: 'exact', head: true }) : null;
    const [data, total] = await Promise.all([rows(owner), count]);
    return await think(text, history, { data, findings: inspect(data).filter(speaksHere()), productsTotal: total?.count ?? null, findProducts });
  } catch { throw new Error('Не удалось прочитать данные. Проверьте интернет'); }
}
