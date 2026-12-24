// Hearing of Джорджик: speech recognition of the browser. Chrome does it on Google's servers,
// Safari on Apple's or on the device, so the microphone is on only when the user turned it on.

import { micReleased } from './dogVoice';

interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type Ctor = new () => Recognition;
const w = (typeof window === 'undefined' ? {} : window) as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition;
export const canHear = !!Speech;

/** One phrase. onEnd gets everything heard ('' = nothing) and the error, if any. */
export function hearOnce(onText: (t: string) => void, onEnd: (heard: string, error: string) => void): { stop: () => void; abort: () => void } {
  let heard = '', error = '', dropped = false, still: ReturnType<typeof setTimeout> | undefined;
  const r = new Speech!();
  r.lang = 'ru-RU'; r.interimResults = true; r.continuous = false;
  r.onresult = e => { heard = Array.from(e.results, x => x[0].transcript).join(' ').trim(); onText(heard);
    // Said and silent: do not wait for the browser, which may listen for some seconds more. A long task has longer pauses.
    clearTimeout(still); if (heard) still = setTimeout(() => r.stop(), heard.split(' ').length <= 4 ? 900 : 1500); };
  r.onerror = e => { error = e.error; };
  r.onend = () => { clearTimeout(still); micReleased(); if (!dropped) onEnd(heard, error); };
  r.start();
  return { stop: () => r.stop(), abort: () => { dropped = true; clearTimeout(still); micReleased(); r.abort(); } };
}

// Speech recognition often writes the name as «джойстик», «жоржик», «джорчик».
const NAME = /(?:^|[^\p{L}])(?:д?жо[рй]\p{L}*|[дтч][жшч]?ор[дт]?[жшч]ик\p{L}*|george|georgie?|joystick)(?![\p{L}])/iu;
/** Text after the name «Джорджик», or null when the name was not said. */
export function afterName(t: string): string | null {
  const m = NAME.exec(t);
  return m ? t.slice(m.index + m[0].length).replace(/^[\s,.!?]+/, '').trim() : null;
}

const STOP = /(?:^|[^\p{L}])(стоп|стой|подожди|погоди|хватит|остановись|тихо|замолчи)(?![\p{L}])/iu;
const words = (t: string): string[] => t.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
/** While he speaks (saying): text after «стоп» or his name, or null. His own words from the loudspeaker are left out. */
export function afterStop(t: string, saying: string): string | null {
  const m = STOP.exec(t), own = words(saying);
  const rest = m && !own.includes(m[1].toLowerCase()) ? t.slice(m.index + m[0].length).replace(/^[\s,.!?]+/, '').trim() : NAME.test(saying) ? null : afterName(t);
  if (!rest) return rest;
  const w = words(rest);
  return w.filter(x => own.includes(x)).length * 4 >= Math.max(1, w.length * 3) ? '' : rest;
}

/** Waits for the name (or what match finds) until stopped. onHit: heard, the phrase may go on. onRefused: the microphone or the recognition does not work here. */
export function waitForName(onName: (rest: string) => void, onRefused: () => void, match: (t: string) => string | null = afterName, onHit?: () => void): () => void {
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, started = 0, quick = 0, broken = 0;
  let settle: ReturnType<typeof setTimeout> | undefined; // the name was heard, the phrase may go on
  let r: Recognition | null = null;
  const stop = () => { stopped = true; clearTimeout(timer); clearTimeout(settle); if (r) { micReleased(); r.abort(); } };
  const run = () => {
    if (stopped) return;
    r = new Speech!();
    r.lang = 'ru-RU'; r.interimResults = true; r.continuous = true;
    r.onresult = e => {
      if (stopped) return;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        broken = 0;
        const rest = match(e.results[i][0].transcript);
        if (rest === null) continue;
        onHit?.();
        clearTimeout(settle);
        const go = () => { stop(); onName(rest); };
        if (e.results[i].isFinal) { go(); return; }
        settle = setTimeout(go, rest ? 900 : 450); // only the name: answer at once
      }
    };
    r.onerror = e => {
      if (stopped || e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || ++broken >= 3) { stop(); onRefused(); }
    };
    // The browser stops listening by itself after a while: start again, slower if it stops at once.
    r.onend = () => { if (stopped) return; quick = Date.now() - started < 1000 ? quick + 1 : 0; timer = setTimeout(run, quick < 4 ? 100 : 1500); }; // never deaf for long
    started = Date.now();
    try { r.start(); } catch { timer = setTimeout(run, 3000); }
  };
  run();
  return stop;
}
