import { supabase } from './supabase';
import { withoutProfit } from './monthFull';
import type { ChatLine, DogReply } from './dogActions';

// Teaching him: the owner explains in own words, he says back how he understood, and only a «запомни» puts it in the memory.

const TASK = 'Хозяин учит тебя. Это не вопрос и не задание: ничего не делай, actions оставь пустым, данные не пересказывай. Скажи, как ты понял правило: одна–три короткие фразы, до 400 знаков, с кодами клиентов и числами, как запись в память, без вступления «я понял» и без оформления. Если хозяин поправляет, дай всё правило заново, уже исправленное. Если без уточнения правило можно понять по-разному, последней строкой задай один вопрос, начни её со слова «Вопрос:». Объяснение хозяина: ';

export interface Understood { /** what goes into the memory */ rule: string; ask: string; /** he had no AI: the owner's own words */ plain: boolean }
export function parts(reply: string): { rule: string; ask: string } {
  const i = reply.search(/(?:^|\n)\s*вопрос\s*:/i), rule = (i < 0 ? reply : reply.slice(0, i)).replace(/^\s*(?:я )?понял(?: так)?\s*[:,.]\s*/i, '').replace(/^(?:## |- )/gm, '').replace(/\s*\n\s*/g, ' ').trim();
  return { rule: rule.slice(0, 600), ask: i < 0 ? '' : reply.slice(i).replace(/^\s*вопрос\s*:\s*/i, '').replace(/\s*\n\s*/g, ' ').trim() };
}
export async function understand(text: string, talk: ChatLine[]): Promise<Understood> {
  const own = [...talk.filter(l => l.role === 'user').map(l => l.text), text].join('. ').slice(0, 600);
  const { data, error } = await supabase.functions.invoke('dog', { body: { action: 'ask', teach: true, text: TASK + text, history: talk.slice(-10).map(l => ({ ...l, text: withoutProfit(l.text) })), files: [], stream: false } });
  const p = !error && typeof (data as DogReply | null)?.reply === 'string' ? parts((data as DogReply).reply) : null;
  return p && (p.rule || p.ask) ? { ...p, plain: false } : { rule: own, ask: '', plain: true };
}

const END = '(?:[\\s,.!]+(?:пожалуйста|джордж[а-яё]*|это|так|все|всё|верно|правильно|запомни|запоминай|молодец))*[\\s.!]*$';
const YES = new RegExp(`^(?:да|ага|верно|правильно|точно|именно|так и есть|все верно|всё верно|все правильно|всё правильно|запомни(?:те)?|запоминай|сохрани|хорошо|ок|окей|подтверждаю)${END}`, 'i');
export const agrees = (t: string) => YES.test(t.trim());
export const denies = (t: string) => /^(?:нет|не так|неверно|неправильно|не правильно|не верно|нет,? не так)[\s.!]*$/i.test(t.trim());
