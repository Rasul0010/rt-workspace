// Voice of the watch dog: the Russian voice built into the phone / computer (free). Only voices that work
// on the device itself: online ones («Google русский») would send client codes to an outside server.
import { lang } from './lang';
import { SPEECH } from './dogEn';
export interface Phrase { text: string; /** finding being read, to highlight it */ id?: string }

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

let turn = 0;
let keep: SpeechSynthesisUtterance[] = []; // browsers may drop (and cut off) phrases nobody holds

/** What the user chose in Настройки → Голос Джорджика; kept on this device, each device has its own voices. */
export interface VoiceChoice { /** voiceURI, '' = the best one by itself */ voice: string; tone: 'low' | 'usual' | 'high'; speed: 'slow' | 'usual' | 'fast' }
const EN = lang === 'en';
const CHOICE_KEY = EN ? 'rt_dog_voice_like_en' : 'rt_dog_voice_like'; // each language has its own voices
const OLD_KEY = 'rt_dog_voice'; // was shared with «voice on/off» by mistake
const USUAL: VoiceChoice = { voice: '', tone: 'usual', speed: 'usual' };
export function voiceChoice(): VoiceChoice {
  try { const old = EN ? null : JSON.parse(localStorage.getItem(OLD_KEY) ?? 'null') as unknown; return { ...USUAL, ...(JSON.parse(localStorage.getItem(CHOICE_KEY) ?? 'null') as Partial<VoiceChoice> | null ?? (old && typeof old === 'object' ? old : {})) }; } catch { return USUAL; }
}
export function saveVoiceChoice(c: VoiceChoice) { try { localStorage.setItem(CHOICE_KEY, JSON.stringify(c)); } catch { /* private window */ } }
export const isMale = (v: SpeechSynthesisVoice) => (EN ? /\b(?:daniel|alex|aaron|arthur|gordon|oliver|tom|evan|nathan|rishi|lee|jamie|david|mark|george|ryan|guy|male)\b/i : /yuri|юрий|dmitr|дмитр|pavel|павел|maxim|максим/i).test(v.name);
const TONE = { low: 0.75, usual: 1, high: 1.15 }, SPEED = { slow: 0.9, usual: 1.05, fast: 1.2 };

// Toy voices of a Mac («Bells», «Zarvox») are not offered.
const TOY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|deranged|hysterical|junior|ralph|fred|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;
/** Russian voices of this device (English ones on the English site), the best first: a male one (the user's wish), then the natural-sounding. */
export function russianVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  const score = (v: SpeechSynthesisVoice) => (isMale(v) ? 10 : 0) + (/premium|natural|neural/i.test(v.name) ? 4 : /enhanced|улучш/i.test(v.name) ? 3 : /siri/i.test(v.name) ? 2 : /milena|милена/i.test(v.name) ? 1 : 0);
  return speechSynthesis.getVoices().filter(v => v.localService && (EN ? /^en/i.test(v.lang) && !TOY.test(v.name) : /^ru/i.test(v.lang))).sort((a, b) => score(b) - score(a));
}
/** The chosen voice; when it is not on this device any more, the best one. */
export function russianVoice(): SpeechSynthesisVoice | null {
  const list = russianVoices(), chosen = voiceChoice().voice;
  return list.find(v => v.voiceURI === chosen) ?? list[0] ?? null;
}

export function stopSpeaking() {
  turn++;
  keep = [];
  if (canSpeak() && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
}

let micAt = -Infinity;
/** The microphone was just released: the sound needs a moment to come back. */
export const micReleased = () => { micAt = performance.now(); };

/** Says the phrases one after another. onPhrase: a phrase started; onEnd: finished or failed (not called after stopSpeaking). */
export function speak(phrases: Phrase[], onPhrase: (p: Phrase) => void, onEnd: (failed: boolean) => void) {
  if (!canSpeak() || !phrases.length) { stopSpeaking(); onEnd(!canSpeak()); return; }
  const cut = speechSynthesis.speaking || speechSynthesis.pending;
  stopSpeaking();
  const mine = turn;
  let attempt = 0;
  const run = () => {
    if (turn !== mine) return;
    const voice = russianVoice(), now = ++attempt, like = voiceChoice();
    if (!voice && speechSynthesis.getVoices().length) { onEnd(true); return; } // no Russian voice here
    let started = false;
    const live = () => turn === mine && now === attempt;
    const fail = () => {
      if (!live()) return;
      if (started || attempt > 1) { stopSpeaking(); onEnd(true); return; }
      attempt++; // the events of the first try no longer count
      speechSynthesis.cancel();
      setTimeout(run, 300);
    };
    keep = phrases.map((p, i) => {
      const u = new SpeechSynthesisUtterance(p.text);
      u.lang = SPEECH;
      if (voice) u.voice = voice;
      u.pitch = (voice && isMale(voice) ? 1.05 : 1.25) * TONE[like.tone];
      u.rate = SPEED[like.speed];
      u.onstart = () => { if (live()) { started = true; onPhrase(p); } };
      u.onend = () => { if (live() && i === phrases.length - 1) onEnd(!started); }; // some windows end every phrase without a sound
      u.onerror = fail;
      return u;
    });
    speechSynthesis.resume();
    keep.forEach(u => speechSynthesis.speak(u));
    setTimeout(() => { if (!started) fail(); }, 3000);
  };
  // At once when possible: phones allow the voice only right on the tap.
  const wait = Math.max(cut ? 120 : 0, (matchMedia('(pointer: fine)').matches ? 250 : 400) - (performance.now() - micAt));
  if (wait > 0) setTimeout(run, wait); else run();
}
