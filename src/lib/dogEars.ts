// Hearing of Джорджик: speech recognition of the browser. Chrome does it on Google's servers,
// Safari on Apple's or on the device, so the microphone is on only when the user turned it on.

import { micReleased } from './dogVoice';
import { SPEECH } from './dogEn';

interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives?: number; onstart?: (() => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type Ctor = new () => Recognition;
const w = (typeof window === 'undefined' ? {} : window) as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition;
export const canHear = !!Speech;

/** How long he waits in silence before he acts, ms; k is only made smaller in the tests. */
export const PAUSE = { k: 1 };
const SHORT = /^(?:да|нет|ага|угу|хорошо|ок|окей|дальше|далее|следующ\S*|назад|вниз|вверх|стоп|стой|хватит|тихо|спасибо|пока|отмена|отмени|все|всё|перв\S*|втор\S*|трет\S*|не надо|сделай|yes|no|ok|okay|next|back|stop|thanks|thank you)[\s.!,]*$/i;
// A phrase that cannot end here: «покажи заказы и…», «напиши, что…», «сделай мне…».
const OPEN = /(?:,|…|\.\.\.|-|(?:^|[^\p{L}])(?:и|а|но|или|да и|на|в|во|с|со|к|ко|по|у|о|об|от|до|за|из|для|без|про|при|через|между|чтобы|чтоб|что|как|как бы|какой|какие|который|которые|где|когда|если|то|то есть|потому что|потом|затем|также|тоже|ещё|еще|ну|вот|там|это|типа|значит|короче|э+|м+|покажи|открой|дай|дай мне|сделай мне|напиши|добавь|поставь|создай|найди|посчитай|скажи|расскажи|запомни|отправь|and|or|but|to|for|with|from|that|the|a|an|if|then|also|because|show|open|give me|write|add|find|create|remember))$/iu;
/** The user may be only thinking about the next word: the silence that ends his phrase. */
export const quietFor = (t: string) => { const x = t.trim(); return SHORT.test(x) ? 900 : OPEN.test(x) ? 4000 : x.split(/\s+/).length <= 4 ? 1700 : 2300; };
const LONGEST = 90000; // talk in the room must not hold him for ever

/** Pieces of one phrase; some phones repeat the whole phrase in every next piece. */
export function together(parts: string[]): string {
  const out: string[] = [], flat = (s: string) => s.toLowerCase().replace(/[\s,.!?]+/g, ' ').trim();
  for (const p of parts.map(x => x.trim()).filter(Boolean)) { if (out.length && `${flat(p)} `.startsWith(`${flat(out[out.length - 1])} `)) out[out.length - 1] = p; else out.push(p); }
  return out.join(' ');
}

/** One task: he listens to the end, also through pauses. onEnd gets everything heard ('' = nothing) and the error, if any. */
export function hearOnce(onText: (t: string) => void, onEnd: (heard: string, error: string) => void, /** a long explanation: the silence that ends it, ms */ pause = 0): { stop: () => void; abort: () => void } {
  let before = '', heard = '', error = '', over = false, ended = false, tries = 0, began = 0, r: Recognition;
  let still: ReturnType<typeof setTimeout> | undefined, late: ReturnType<typeof setTimeout> | undefined;
  const all = () => together([before, heard]);
  const finish = () => { if (ended) return; ended = true; clearTimeout(still); clearTimeout(late); micReleased(); onEnd(all(), error); };
  const halt = () => { if (over || ended) return; over = true; clearTimeout(still); late = setTimeout(() => { r.onend = null; r.abort(); finish(); }, 1200); r.stop(); };
  const run = () => {
    r = new Speech!();
    r.lang = SPEECH; r.interimResults = true; r.continuous = true;
    r.onresult = e => {
      heard = together(Array.from(e.results, x => x[0].transcript));
      const t = all();
      onText(t);
      if (over || !t) return;
      began ||= Date.now();
      clearTimeout(still); still = setTimeout(halt, Math.min((pause || quietFor(t)) * PAUSE.k, Math.max(0, LONGEST - (Date.now() - began))));
    };
    r.onerror = e => { error = e.error; };
    // The browser may end by itself at the first pause: he goes on listening until the user is really silent.
    r.onend = () => { if (over || !all() || (error && error !== 'no-speech') || ++tries > 20) { finish(); return; } before = all(); heard = ''; error = ''; try { run(); } catch { finish(); } };
    r.start();
  };
  run();
  still = setTimeout(halt, 12000); // nothing was said
  return { stop: halt, abort: () => { if (ended) return; ended = true; clearTimeout(still); clearTimeout(late); r.onend = null; micReleased(); r.abort(); } };
}

/** Listens while the user holds the key or the dog: no pause ends it, only stop(). */
export function hearHold(onText: (t: string) => void, onEnd: (heard: string, error: string) => void): { stop: () => void; abort: () => void } {
  let before = '', heard = '', error = '', over = false, ended = false, tries = 0, late: ReturnType<typeof setTimeout> | undefined, r: Recognition;
  const all = () => together([before, heard]);
  const finish = () => { if (ended) return; ended = true; clearTimeout(late); micReleased(); onEnd(all(), error); };
  const run = () => {
    r = new Speech!();
    r.lang = SPEECH; r.interimResults = true; r.continuous = true;
    r.onresult = e => { heard = together(Array.from(e.results, x => x[0].transcript)); onText(all()); };
    r.onerror = e => { error = e.error; };
    // The browser may stop by itself: go on while it is held.
    r.onend = () => { if (over || (error && error !== 'no-speech') || ++tries > 20) { finish(); return; } before = all(); heard = ''; error = ''; try { run(); } catch { finish(); } };
    r.start();
  };
  run();
  return {
    stop: () => { over = true; late = setTimeout(() => { r.onend = null; r.abort(); finish(); }, 1200); r.stop(); },
    abort: () => { if (ended) return; ended = true; clearTimeout(late); r.onend = null; micReleased(); r.abort(); },
  };
}

// Speech recognition often writes the name as «джойстик», «жоржик», «джорчик», «дёртик», «чертик».
const NAME = /(?:^|[^\p{L}])(?:д?жо[рй]\p{L}*|[дтч][жшч]?[оеё]р(?:[дт][жшч]?|[жшч])ик\p{L}*|д?ж[аеёуы]р(?:[дт][жшч]?|[жшч])ик\p{L}*|georg\p{L}*|jorg\p{L}*|jurg\p{L}*|jor[dj]\p{L}*|joystick)(?![\p{L}])/iu;
/** Text after the name «Джорджик», or null when the name was not said. */
export function afterName(t: string): string | null {
  const m = NAME.exec(t);
  return m ? t.slice(m.index + m[0].length).replace(/^[\s,.!?]+/, '').trim() : null;
}

/** Only «слушай»: the microphone opens for one task. More words mean that it was said to somebody else. */
export const onlyListen = (t: string) => /^[\s,.!?]*(?:(?:ну|а|так|вс[её]|стоп|стой|теперь)[\s,.!]+)*(?:(?:по)?слушай(?:те)?|listen)(?:[\s,]+(?:меня|сюда|внимательно|to me))*[\s,.!?]*$/i.test(unnamed(t));
const unnamed = (t: string) => t.replace(NAME, ' ');

const STOPS = 'стоп|стой|подожди|погоди|хватит|остановись|тихо|замолчи|замолкни|помолчи|молчи|stop|wait|enough|be quiet|quiet|silence|hush|shut up';
const TURN = new RegExp(`(?:^|[^\\p{L}])(${STOPS}|(?:по)?слушай(?:те)?|listen)(?![\\p{L}])`, 'giu');
const ONLY_STOP = new RegExp(`^(?:(?:${STOPS}|вс[её]|ну|а|да|я|тебе|сказала?|говорю|говорить|разговаривать|болтать|уже|пожалуйста|спасибо|please|ok|okay|now|it|talking|thanks|thank you)(?![а-яёa-z])[\\s,.!?]*)+$`, 'i');
const STOP_FIRST = new RegExp(`^[\\s,.!?]*(?:(?:${STOPS})(?![а-яёa-z])[\\s,.!?]*)+`, 'i');
const HAS_STOP = new RegExp(`(?:^|[^\\p{L}])(?:${STOPS})(?![\\p{L}])`, 'iu');
/** Only «стоп»: he is silent and waits until he is called. */
export const onlyStop = (t: string) => { const x = unnamed(t).replace(/^[\s,.!?]+/, ''); return HAS_STOP.test(x) && ONLY_STOP.test(x); };
/** «Стоп, покажи заказы»: the task after «стоп»; null = it does not begin with «стоп». */
export function pastStop(t: string): string | null {
  const m = NAME.exec(t), x = m && !t.slice(0, m.index).trim() ? t.slice(m.index + m[0].length) : t;
  return STOP_FIRST.test(x) ? x.replace(STOP_FIRST, '').trim() : null;
}
const low = (t: string) => t.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
const words = (t: string): string[] => t.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
const FIX = 'не так|не то|нет|неправильно|неверно|дай сказать|дай скажу|я имею в виду|я имел[аи]? в виду|я говорю|ты не понял|no|not that|wrong|i mean|i meant|let me speak';
const TURNS_BACK = new RegExp(`(?:^|[^\\p{L}])(${FIX})(?![\\p{L}])`, 'giu');
/** «Нет, не так», «ты не понял» and nothing more: he asks how it is right. */
export const onlyWrong = (t: string) => new RegExp(`^[\\s,.!?]*(?:(?:${FIX}|не понял[аи]?|ну|да|ты|меня|это|а|совсем|вообще)(?![\\p{L}])[\\s,.!?]*)+$`, 'iu').test(unnamed(t)) && /не так|не то|неправильно|неверно|не понял|в виду|not that|wrong|mean/i.test(t);
/** Goes on with what was said just before: «и ещё HELIX», «точнее, за декабрь», «нет, только BGT». */
export const addsTo = (t: string) => new RegExp(`^[\\s,.!?]*(?:(?:стоп|стой|подожди|погоди)[\\s,.!?]+)*(?:${FIX}|(?:и|а) (?:ещё|еще|также|потом|только)|ещё|еще|также|точнее|вернее|только|то есть|кроме|and|also|only|rather|except)(?![\\p{L}])`, 'iu').test(unnamed(t));
/** While he speaks (saying): 'стоп' = only be silent; '' = be silent and listen («слушай», his name); else the task that
 *  followed; null = go on. The microphone hears him too, so his own words from the loudspeaker are left out. */
export function afterStop(t: string, saying: string): string | null {
  const own = words(saying), m = [...t.matchAll(TURN)].find(x => !own.includes(x[1].toLowerCase()));
  // «Нет, только BGT»: the correction itself is the task.
  const fix = m ? undefined : [...t.matchAll(TURNS_BACK)].find(x => !(` ${low(saying)} `.includes(` ${low(x[1])} `)));
  let rest = m ? t.slice(m.index! + m[0].length).replace(/^[\s,.!?]+/, '').trim() : fix ? t.slice(fix.index!).replace(/^[\s,.!?]+/, '').trim() : NAME.test(saying) ? null : afterName(t);
  if (rest === null) return null;
  const w = words(rest);
  if (w.length && w.filter(x => own.includes(x)).length * 4 >= w.length * 3) rest = '';
  return m && onlyStop(`${m[1]} ${rest}`) ? 'стоп' : rest;
}

let worked = false; // the microphone was allowed and opened at least once
const FRESH = 50000; // Safari may go deaf without a word after about a minute: a new ear before that

/** Waits for the name (or what match finds) until stopped. onHit: heard, the phrase may go on. onRefused: the microphone or the recognition does not work here. */
export function waitForName(onName: (rest: string) => void, onRefused: () => void, match: (t: string) => string | null = afterName, onHit?: () => void, /** «слушай» alone opens the microphone too */ listens = false): () => void {
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, started = 0, quick = 0, broken = 0;
  let settle: ReturnType<typeof setTimeout> | undefined; // the name was heard, the phrase may go on
  let hit = -1, base = '', carried: string | null = null, began = 0; // where the name was heard, what followed it, and what was said before the browser closed the ear
  let soft = false; // only «слушай» so far: more words cancel it
  let guard: ReturnType<typeof setTimeout> | undefined, waiting: string | null = null, last = 0;
  let r: Recognition | null = null;
  const stop = () => { stopped = true; clearTimeout(timer); clearTimeout(settle); clearTimeout(guard); if (r) { micReleased(); r.abort(); } };
  const run = () => {
    if (stopped) return;
    const me = r = new Speech!();
    r.lang = SPEECH; r.interimResults = true; r.continuous = true; r.maxAlternatives = 5;
    // This ear is closed and a new one is opened, also when the browser does not say that it has ended.
    const renew = () => {
      if (stopped || r !== me) return;
      if (settle || Date.now() - last < 2000) { guard = setTimeout(renew, 1000); return; } // somebody speaks now
      me.onresult = me.onerror = me.onend = null; me.abort(); clearTimeout(timer); timer = setTimeout(run, 150);
    };
    clearTimeout(guard); guard = setTimeout(renew, worked ? 4000 : FRESH); // did not open in 4 s: stuck. The very first time the browser may be asking for permission
    r.onstart = () => { worked = true; clearTimeout(guard); guard = setTimeout(renew, FRESH); };
    r.onresult = e => {
      if (stopped) return;
      last = Date.now(); broken = 0;
      if (carried !== null) base = carried;
      else for (let i = e.resultIndex; i < e.results.length; i++) {
        // The name may be only in the second or third guess of the browser.
        const said = Array.from(e.results[i], a => a.transcript), named = said.reduce<string | null>((found, t) => found ?? match(t), null), lone = named === null && listens && hit < 0 && onlyListen(said[0]), rest = lone ? '' : named;
        if (hit >= 0 && i > hit && !(rest && base && rest.toLowerCase().startsWith(base.toLowerCase()))) continue; // goes on after the name: taken below
        if (rest === null) { if (soft) { clearTimeout(settle); settle = undefined; soft = false; hit = -1; } continue; }
        soft = lone; hit = i; base = rest; began ||= last;
        if (!lone || e.results[i].isFinal) onHit?.();
        if (lone && e.results[i].isFinal) { stop(); onName(''); return; }
      }
      if (hit < 0 && carried === null) return;
      // Everything after the name, to the end: he does not start before the user is silent.
      const rest = together([base, ...Array.from(e.results, x => x[0].transcript).slice(carried === null ? hit + 1 : 0)]);
      if (settle && rest === waiting) return; // the same words again: the answer is not put off
      clearTimeout(settle); waiting = rest;
      settle = setTimeout(() => { stop(); onName(rest); }, Math.min((rest ? quietFor(rest) : 900) * PAUSE.k, Math.max(0, LONGEST - (last - began))));
    };
    r.onerror = e => {
      if (stopped || e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || ++broken >= 3) { stop(); onRefused(); }
    };
    // The browser stops listening by itself after a while: start again, slower if it stops at once.
    r.onend = () => { if (stopped) return; if (settle && !soft) carried = waiting; hit = -1; quick = Date.now() - started < 1000 ? quick + 1 : 0; timer = setTimeout(run, quick < 4 ? 50 : 700); }; // never deaf for long
    started = Date.now();
    try { r.start(); } catch { timer = setTimeout(run, 1000); }
  };
  run();
  return stop;
}
