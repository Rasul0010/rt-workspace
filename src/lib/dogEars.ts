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

/** One phrase. onEnd gets everything heard ('' = nothing) and the error, if any. */
export function hearOnce(onText: (t: string) => void, onEnd: (heard: string, error: string) => void, /** a long explanation: the silence that ends it, ms */ pause = 0): { stop: () => void; abort: () => void } {
  let heard = '', error = '', dropped = false, still: ReturnType<typeof setTimeout> | undefined;
  const r = new Speech!();
  r.lang = SPEECH; r.interimResults = true; r.continuous = pause > 0;
  r.onresult = e => { heard = Array.from(e.results, x => x[0].transcript).join(' ').trim(); onText(heard);
    // Said and silent: do not wait for the browser, which may listen for some seconds more. A long task has longer pauses.
    clearTimeout(still); if (heard) still = setTimeout(() => r.stop(), pause || (heard.split(' ').length <= 4 ? 900 : 1500)); };
  r.onerror = e => { error = e.error; };
  r.onend = () => { clearTimeout(still); micReleased(); if (!dropped) onEnd(heard, error); };
  r.start();
  return { stop: () => r.stop(), abort: () => { dropped = true; clearTimeout(still); micReleased(); r.abort(); } };
}

/** Listens while the user holds the key or the dog: no pause ends it, only stop(). */
export function hearHold(onText: (t: string) => void, onEnd: (heard: string, error: string) => void): { stop: () => void; abort: () => void } {
  let before = '', heard = '', error = '', over = false, ended = false, tries = 0, late: ReturnType<typeof setTimeout> | undefined, r: Recognition;
  const all = () => [before, heard].filter(Boolean).join(' ').trim();
  const finish = () => { if (ended) return; ended = true; clearTimeout(late); micReleased(); onEnd(all(), error); };
  const run = () => {
    r = new Speech!();
    r.lang = SPEECH; r.interimResults = true; r.continuous = true;
    r.onresult = e => { heard = Array.from(e.results, x => x[0].transcript.trim()).join(' ').trim(); onText(all()); };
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
const words = (t: string): string[] => t.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
/** While he speaks (saying): 'стоп' = only be silent; '' = be silent and listen («слушай», his name); else the task that
 *  followed; null = go on. The microphone hears him too, so his own words from the loudspeaker are left out. */
export function afterStop(t: string, saying: string): string | null {
  const own = words(saying), m = [...t.matchAll(TURN)].find(x => !own.includes(x[1].toLowerCase()));
  let rest = m ? t.slice(m.index! + m[0].length).replace(/^[\s,.!?]+/, '').trim() : NAME.test(saying) ? null : afterName(t);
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
      last = Date.now();
      for (let i = e.resultIndex; i < e.results.length; i++) {
        broken = 0;
        // The name may be only in the second or third guess of the browser.
        const said = Array.from(e.results[i], a => a.transcript), named = said.reduce<string | null>((found, t) => found ?? match(t), null), lone = named === null && listens && onlyListen(said[0]), rest = lone ? '' : named;
        if (rest === null) { if (soft) { clearTimeout(settle); settle = undefined; soft = false; } continue; }
        soft = lone;
        if (!lone || e.results[i].isFinal) onHit?.();
        if (settle && rest === waiting && !e.results[i].isFinal) continue; // the same words again: the answer is not put off
        clearTimeout(settle); waiting = rest;
        const go = () => { stop(); onName(rest); };
        if (e.results[i].isFinal) { go(); return; }
        settle = setTimeout(go, rest ? 800 : lone ? 900 : 350); // only the name: answer at once
      }
    };
    r.onerror = e => {
      if (stopped || e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || ++broken >= 3) { stop(); onRefused(); }
    };
    // The browser stops listening by itself after a while: start again, slower if it stops at once.
    r.onend = () => { if (stopped) return; quick = Date.now() - started < 1000 ? quick + 1 : 0; timer = setTimeout(run, quick < 4 ? 50 : 700); }; // never deaf for long
    started = Date.now();
    try { r.start(); } catch { timer = setTimeout(run, 1000); }
  };
  run();
  return stop;
}
