import { supabase } from './supabase';
import { askDates } from './dogEn';
import { findClient, findDate } from './dogBrain';
import { column } from './dogText';
import { keepUndo } from './dogUndo';
import type { ChatLine } from './dogActions';

// «Запомни, что HELIX платит только наличными»: kept in the base, given to the AI with every question,
// shown in the chat of that client's order. With a day in it he reminds on that day.

export interface Memory { id: number; text: string; client: string; remind_on: string | null; created_at: string }
export type MemoryWish = { do: 'save'; text: string } | { do: 'what' } | { do: 'list' } | { do: 'forget' };

const CALL = '(?:(?:джордж[а-я]*|слушай|вот|так|ну|а|и|пожалуйста)[\\s,]+)*';
const SAVE = new RegExp(`^${CALL}(?:запомни(?:те|ть)?|запоминай(?:те)?)(?![а-яё])`, 'i');
const ALWAYS = new RegExp(`^${CALL}(?:(?:впредь|на будущее|с этого дня|отныне|в следующий раз)[\\s,]+(?=\\S+\\s+\\S)|(?:больше )?никогда не (?:говори|пиши|называй|показывай|предлагай|делай|читай)|больше не (?:говори|пиши|называй|показывай|предлагай|читай)|всегда (?:говори|пиши|называй|показывай|считай|предлагай|читай|делай|отвечай))(?![а-яё])`, 'i');
const TAIL = /[\s,.!-]+(?:вот\s+)?(?:это\s+)?запомни(?:те)?(?:\s+(?:это|вот это|пожалуйста))*[\s.!]*$/i;

/** What to do with the memory, or null when the words are not about it. */
export function memoryWish(said: string, history: ChatLine[]): MemoryWish | null {
  const t = said.trim();
  if (/^(?:[а-яё]+[\s,]+)?(?:покажи|открой)\s+(?:мне\s+)?(?:свою\s+)?память[\s.!]*$/i.test(t)) return { do: 'list' };
  if (new RegExp(`^${CALL}(?:что ты (?:помнишь|запомнил|запоминал)|что я (?:просил|говорил)(?: тебя)? запомнить)[\\s?.!]*$`, 'i').test(t)) return { do: 'list' };
  if (new RegExp(`^${CALL}(?:забудь|забыть)(?![а-яё])`, 'i').test(t)) return { do: 'forget' };
  if (ALWAYS.test(t) && !/\?\s*$/.test(t)) { const x = t.replace(new RegExp(`^${CALL}`, 'i'), '').replace(/[\s,]+$/, ''); return { do: 'save', text: x[0].toUpperCase() + x.slice(1) }; }
  const start = SAVE.exec(t);
  if (!start && !TAIL.test(t)) return null;
  const text = (start ? t.slice(start[0].length) : t.replace(TAIL, '')).replace(/^(?:[\s,.:!-]+|(?:вот|это|пожалуйста|что|себе|мне|следующее)(?=[\s,.:!-]|$))+/i, '').replace(/[\s,]+$/, '');
  if (text) return { do: 'save', text: text[0].toUpperCase() + text.slice(1) };
  // «Запомни это»: what was said just before; after a question it is his answer.
  const past = history.filter(h => h.text.trim()), user = [...past].reverse().find(h => h.role === 'user')?.text ?? '', last = past[past.length - 1];
  const before = last?.role === 'assistant' && (/\?\s*$/.test(user) || /^(?:что|кто|как|сколько|какой|какие|какая|когда|где|почему|дай|покажи|посчитай)(?![а-яё])/i.test(user)) ? `${user}: ${last.text.replace(/\n\[карточки:[\s\S]*$/, '')}` : user;
  return before && !SAVE.test(before) ? { do: 'save', text: before.replace(/^(?:## |- )/gm, '').replace(/\s*\n\s*/g, '. ') } : { do: 'what' };
}

/** A record is a short title and, below it, the details; an old one or a long sentence gets its title from the beginning. */
export function titled(text: string): { title: string; more: string } {
  const t = text.trim(), i = t.indexOf('\n');
  if (i > 0) return { title: t.slice(0, i).trim(), more: t.slice(i + 1).trim() };
  if (t.length <= 60) return { title: t, more: '' };
  const part = /^.{12,60}?(?=[,;:—(]|\.\s)/.exec(t)?.[0] ?? `${t.slice(0, 54).replace(/\s+\S*$/, '')}…`;
  return { title: part.trim(), more: t };
}
const NOT_ON = 'Память пока не включена. Попробуйте позже';
export async function loadMemory(owner: string): Promise<Memory[]> {
  const { data, error } = await supabase.from('dog_memory').select('id, text, client, remind_on, created_at').eq('owner', owner).order('id', { ascending: false }).limit(200);
  if (error) throw new Error(NOT_ON);
  return (data ?? []) as Memory[];
}
export async function forget(id: number): Promise<void> {
  const { data, error } = await supabase.from('dog_memory').delete().eq('id', id).select('id');
  if (error || !data?.length) throw new Error('Не получилось. Попробуйте ещё раз');
}
const TO_REMIND = /напомн|завтра|через\s+(?:\d|один|два|две|три|четыре|пять|день|недел|месяц)|(?:^|\s)во?\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)|\d\s+(?:янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)|\d[./]\d/i;
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Does it and returns what to say. codes: client codes; client: of the open order chat. */
export async function remember(wish: MemoryWish, owner: string, codes: string[], client = '', now = new Date()): Promise<string> {
  if (wish.do === 'what') return 'Что запомнить? Скажите, например: запомни, что HELIX платит наличными.';
  if (wish.do === 'forget') return 'Открыл память. Нажмите крестик у того, что надо забыть.';
  if (wish.do === 'list') {
    const list = await loadMemory(owner);
    return list.length ? column(`Помню: ${list.length}`, list.map(m => [m.client || 'Общее', m.remind_on ? `напомню ${dm(m.remind_on)}` : '', titled(m.text).title]), 20) : 'Пока ничего не запоминал. Скажите: запомни, что…';
  }
  const text = wish.text.slice(0, 600), dated = askDates(text), day = findDate(dated.toLowerCase(), now), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // A day to remind, not any day in the words: «платит по пятницам» and «25 декабря оплатил» are only facts.
  const soon = new Date(now.getTime() + 300 * 86400000).toISOString().slice(0, 10);
  const on = day && day >= today && day < soon && TO_REMIND.test(dated) ? day : null, who = findClient(text.toLowerCase(), codes)?.code ?? client;
  const { data, error } = await supabase.from('dog_memory').insert([{ owner, text, client: who, remind_on: on }]).select('id').maybeSingle();
  if (error) throw new Error(NOT_ON);
  if (data) keepUndo({ what: 'запись в памяти', light: true, steps: [], forget: data.id as number });
  return `Запомнил${who ? ` про ${who}` : ''}: ${titled(text).title.replace(/[.\s]+$/, '')}.${on ? ` Напомню ${dm(on)}.` : ''}`;
}
