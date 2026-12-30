import { supabase } from './supabase';
import { lang } from './lang';
import { withoutProfit } from './monthFull';
import { inEnglish } from './dogEn';
import type { ChatLine, DogReply } from './dogActions';

// Teaching him: the owner explains in own words, he says back how he understood, and only a «запомни» puts it in the memory.

const TASK = 'Хозяин учит тебя. Это не вопрос и не задание: ничего не делай, actions оставь пустым, данные не пересказывай. Ответь как запись в память, без вступления «я понял» и без оформления. Первая строка — заголовок: 2–6 слов, о чём правило, с кодом клиента, если он есть, без точки в конце. Со второй строки — как ты понял правило со всеми подробностями, которые назвал хозяин: коды, числа, условия, исключения; короткими фразами, до 500 знаков. Если хозяин поправляет, дай всё правило заново, уже исправленное. Если без уточнения правило можно понять по-разному, последней строкой задай один вопрос, начни её со слова «Вопрос:». Объяснение хозяина: ';

export interface Understood { /** the short line in the list */ title: string; /** the details */ rule: string; ask: string; /** he had no AI: the owner's own words */ plain: boolean }
export function parts(reply: string): { title: string; rule: string; ask: string } {
  const i = reply.search(/(?:^|\n)\s*вопрос\s*:/i), all = (i < 0 ? reply : reply.slice(0, i)).replace(/^\s*(?:я )?понял(?: так)?\s*[:,.]\s*/i, '').replace(/^(?:## |- )/gm, '').trim();
  const [first, ...rest] = all.split(/\s*\n\s*/), has = rest.length > 0 && first.length <= 80, title = has ? first.replace(/[.:\s]+$/, '') : '';
  return { title, rule: (has ? rest : [first, ...rest]).join(' ').trim().slice(0, 590 - title.length), ask: i < 0 ? '' : reply.slice(i).replace(/^\s*вопрос\s*:\s*/i, '').replace(/\s*\n\s*/g, ' ').trim() };
}
export async function understand(text: string, talk: ChatLine[]): Promise<Understood> {
  const own = [...talk.filter(l => l.role === 'user').map(l => l.text), text].join('. ').slice(0, 600);
  // The server takes 2000 signs of one text: the beginning of a longer explanation goes as a line before it.
  const room = (lang === 'en' ? 1450 : 1950) - TASK.length, head = text.slice(0, Math.max(0, text.length - room)), before: ChatLine[] = head ? [...talk, { role: 'user', text: head }] : talk;
  const { data, error } = await supabase.functions.invoke('dog', { body: { action: 'ask', teach: true, text: inEnglish(TASK + text.slice(head.length), ' Here reply is the title and the rule in English; only the word «Вопрос:» before a question stays.'), history: before.slice(-10).map(l => ({ ...l, text: withoutProfit(l.text) })), files: [], stream: false } });
  const p = !error && typeof (data as DogReply | null)?.reply === 'string' ? parts((data as DogReply).reply) : null;
  return p && (p.rule || p.ask) ? { ...p, plain: false } : { title: '', rule: own, ask: '', plain: true };
}

const END = '(?:[\\s,.!]+(?:пожалуйста|джордж[а-яё]*|это|так|все|всё|верно|правильно|запомни|запоминай|молодец))*[\\s.!]*$';
const YES = new RegExp(`^(?:да|ага|верно|правильно|точно|именно|так и есть|все верно|всё верно|все правильно|всё правильно|запомни(?:те)?|запоминай|сохрани|хорошо|ок|окей|подтверждаю)${END}`, 'i');
export const agrees = (t: string) => YES.test(t.trim());
export const denies = (t: string) => /^(?:нет|не так|неверно|неправильно|не правильно|не верно|нет,? не так)[\s.!]*$/i.test(t.trim());
