// Voice of the watch dog: the Russian voice built into the phone / computer (free). Only voices that work
// on the device itself: online ones («Google русский») would send client codes to an outside server.
export interface Phrase { text: string; /** finding being read, to highlight it */ id?: string }

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

let turn = 0;
let keep: SpeechSynthesisUtterance[] = []; // browsers may drop (and cut off) phrases nobody holds

/** Best Russian voice of this device: the natural-sounding ones first. */
export function russianVoice(): SpeechSynthesisVoice | null {
  if (!canSpeak()) return null;
  const score = (v: SpeechSynthesisVoice) => (/premium|natural|neural/i.test(v.name) ? 4 : /enhanced|улучш/i.test(v.name) ? 3 : /siri/i.test(v.name) ? 2 : /milena|милена/i.test(v.name) ? 1 : 0);
  return speechSynthesis.getVoices().filter(v => v.localService && /^ru/i.test(v.lang)).sort((a, b) => score(b) - score(a))[0] ?? null;
}

export function stopSpeaking() {
  turn++;
  keep = [];
  if (canSpeak()) speechSynthesis.cancel();
}

/** Says the phrases one after another. onPhrase: a phrase started; onEnd: finished or failed (not called after stopSpeaking). */
export function speak(phrases: Phrase[], onPhrase: (p: Phrase) => void, onEnd: (failed: boolean) => void) {
  stopSpeaking();
  if (!canSpeak() || !phrases.length) { onEnd(!canSpeak()); return; }
  const mine = turn;
  const voice = russianVoice();
  if (!voice && speechSynthesis.getVoices().length) { onEnd(true); return; } // no Russian voice here
  let started = false;
  keep = phrases.map((p, i) => {
    const u = new SpeechSynthesisUtterance(p.text);
    u.lang = 'ru-RU';
    if (voice) u.voice = voice;
    u.pitch = 1.25;
    u.rate = 1.05;
    u.onstart = () => { if (turn === mine) { started = true; onPhrase(p); } };
    u.onend = () => { if (turn === mine && i === phrases.length - 1) onEnd(!started); }; // some windows end every phrase without a sound
    u.onerror = () => { if (turn === mine) { stopSpeaking(); onEnd(true); } };
    return u;
  });
  keep.forEach(u => speechSynthesis.speak(u));
}
