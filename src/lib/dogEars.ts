// Hearing of Джорджик: speech recognition of the browser. Chrome does it on Google's servers,
// Safari on Apple's or on the device, so the microphone is on only when the user turned it on.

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
  let heard = '', error = '', dropped = false;
  const r = new Speech!();
  r.lang = 'ru-RU'; r.interimResults = true; r.continuous = false;
  r.onresult = e => { heard = Array.from(e.results, x => x[0].transcript).join(' ').trim(); onText(heard); };
  r.onerror = e => { error = e.error; };
  r.onend = () => { if (!dropped) onEnd(heard, error); };
  r.start();
  return { stop: () => r.stop(), abort: () => { dropped = true; r.abort(); } };
}

const NAME = /(?:^|[^\p{L}])(?:д?жорд?ж\p{L}*|george|georgie?)(?![\p{L}])/iu;
/** Text after the name «Джорджик», or null when the name was not said. */
export function afterName(t: string): string | null {
  const m = NAME.exec(t);
  return m ? t.slice(m.index + m[0].length).replace(/^[\s,.!?]+/, '').trim() : null;
}

/** Waits for the name until stopped. onRefused: no access to the microphone. */
export function waitForName(onName: (rest: string) => void, onRefused: () => void): () => void {
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, started = 0, quick = 0;
  let r: Recognition | null = null;
  const stop = () => { stopped = true; clearTimeout(timer); r?.abort(); };
  const run = () => {
    if (stopped) return;
    r = new Speech!();
    r.lang = 'ru-RU'; r.interimResults = false; r.continuous = true;
    r.onresult = e => {
      if (stopped) return;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const rest = e.results[i].isFinal ? afterName(e.results[i][0].transcript) : null;
        if (rest !== null) { stop(); onName(rest); return; }
      }
    };
    r.onerror = e => { if (!stopped && (e.error === 'not-allowed' || e.error === 'service-not-allowed')) { stop(); onRefused(); } };
    // The browser stops listening by itself after a while: start again, slower if it stops at once.
    r.onend = () => { if (stopped) return; quick = Date.now() - started < 2000 ? quick + 1 : 0; timer = setTimeout(run, Math.min(30000, 300 * 2 ** quick)); };
    started = Date.now();
    try { r.start(); } catch { timer = setTimeout(run, 3000); }
  };
  run();
  return stop;
}
