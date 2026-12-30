import { useEffect, useState } from 'react';
import { Volume2, Square } from 'lucide-react';
import { canSpeak, isMale, russianVoices, saveVoiceChoice, speak, stopSpeaking, voiceChoice, type VoiceChoice } from '../lib/dogVoice';

import { lang } from '../lib/lang';
import { toEn } from '../lib/dogEn';

const SAMPLE = 'Здравствуйте. Вот так я теперь говорю. Сегодня получили две оплаты, и три клиента ждут ответа.'; // without his name: he would hear it and answer
const PHONE = /iphone|ipad|android/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const nameOf = (v: SpeechSynthesisVoice) => `${v.name.replace(/\s*\((?:русский|russian|english|английский)[^)]*\)+/i, '').trim()}${isMale(v) ? toEn(', мужской') : ''}`;

/** Настройки → Голос Джорджика: only the free voices of this device, so nothing he says leaves it. */
export default function VoiceCard() {
  const [like, setLike] = useState<VoiceChoice>(voiceChoice);
  const [voices, setVoices] = useState(russianVoices);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!canSpeak()) return;
    const load = () => setVoices(russianVoices());
    load();
    const late = setTimeout(load, 1000); // Safari does not always say that the list is ready
    speechSynthesis.addEventListener?.('voiceschanged', load);
    return () => { clearTimeout(late); speechSynthesis.removeEventListener?.('voiceschanged', load); stopSpeaking(); };
  }, []);

  const play = () => {
    setNote(''); setPlaying(true);
    speak(SAMPLE.split(/(?<=[.!])\s/).map(text => ({ text: toEn(text) })), () => undefined, failed => { setPlaying(false); if (failed) setNote('Голос здесь не прозвучал. Проверьте звук и нажмите ещё раз'); });
  };
  const set = (c: Partial<VoiceChoice>) => { const next = { ...like, ...c }; setLike(next); saveVoiceChoice(next); play(); };
  const chosen = voices.find(v => v.voiceURI === like.voice) ?? voices[0];

  return (
    <div className="mt-6 overflow-hidden rounded-[18px] bg-white px-4 py-4 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
      <div className="flex items-center gap-3.5">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white"><Volume2 size={16} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-medium text-zinc-900">Голос Джорджика</p>
          <p className="text-[12.5px] text-zinc-500">Сохраняется на этом устройстве</p>
        </div>
        {voices.length > 0 && (
          <button type="button" onClick={() => { if (playing) { stopSpeaking(); setPlaying(false); } else play(); }} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-zinc-100 px-3.5 text-[12.5px] font-medium text-zinc-800 hover:bg-zinc-200">
            {playing ? <><Square size={11} />Стоп</> : 'Послушать'}
          </button>
        )}
      </div>
      {voices.length > 0 && (
        <div className="mt-4 space-y-3 border-t border-zinc-100 pt-4">
          <Row label="Голос">
            <select value={chosen?.voiceURI ?? ''} onChange={e => set({ voice: e.target.value })} aria-label="Голос"
              className="h-9 min-w-0 max-w-full rounded-xl border border-zinc-200 bg-white px-3 text-[13.5px] text-zinc-900 outline-none focus:border-accent-500 sm:min-w-[220px]">
              {voices.map(v => <option key={v.voiceURI} value={v.voiceURI}>{nameOf(v)}</option>)}
            </select>
          </Row>
          <Row label="Тон"><Pick value={like.tone} onPick={tone => set({ tone })} list={[['low', 'Ниже'], ['usual', 'Обычный'], ['high', 'Выше']]} /></Row>
          <Row label="Скорость"><Pick value={like.speed} onPick={speed => set({ speed })} list={[['slow', 'Медленно'], ['usual', 'Обычно'], ['fast', 'Быстро']]} /></Row>
        </div>
      )}
      {lang === 'ru' && !voices.some(isMale) && (
        <p className="mt-3 text-[12.5px] text-zinc-500">
          Мужского голоса на этом устройстве пока нет. Скачайте Yuri бесплатно: {PHONE ? 'Настройки' : 'Системные настройки'} → Универсальный доступ → {PHONE ? 'Устный контент → Голоса → Русский' : 'Устный контент → Системный голос → Русский'}. Потом откройте сайт заново.
        </p>
      )}
      {note && <p className="mt-2 text-[12.5px] text-red-600">{toEn(note)}</p>}
    </div>
  );
}

function Pick<T extends string>({ value, list, onPick }: { value: T; list: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="flex w-fit rounded-full bg-zinc-100 p-0.5">
      {list.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onPick(id)}
          className={`rounded-full px-3.5 py-1.5 text-[12.5px] transition-colors ${value === id ? 'bg-white font-medium text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-800'}`}>{label}</button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-center gap-3"><p className="w-16 flex-shrink-0 text-[12.5px] text-zinc-500">{label}</p><div className="min-w-0 flex-1">{children}</div></div>;
}
