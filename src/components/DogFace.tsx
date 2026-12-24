import { useEffect, useId, useRef, useState } from 'react';

// The watch dog sitting and looking at you. It follows the pointer with its eyes, blinks,
// wags its tail or does something else small every few seconds and dozes off when nothing moves.

export type DogMood = 'calm' | 'happy' | 'alarm';
type Act = '' | 'blink' | 'wag' | 'tilt-l' | 'tilt-r' | 'ear' | 'lick' | 'sniff' | 'love';
const IDLE: Act[] = ['blink', 'wag', 'tilt-l', 'blink', 'tilt-r', 'wag', 'ear', 'lick', 'blink', 'sniff'];
const SLEEP_AFTER = 2 * 60 * 1000;

export default function DogFace({ mood, talking, busy, pet = 0, className = '' }: { mood: DogMood; talking: boolean; busy: boolean; /** changes on every pat */ pet?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const svg = useRef<SVGSVGElement>(null);
  const [act, setAct] = useState<Act>('');
  const [asleep, setAsleep] = useState(false);

  // Eyes and head follow the pointer; no movement for a while → asleep.
  useEffect(() => {
    let frame = 0;
    let sleep = setTimeout(() => setAsleep(true), SLEEP_AFTER), at = 0;
    const move = (e: PointerEvent) => {
      if (frame || e.timeStamp - at < 100) return; // ten looks a second are enough
      at = e.timeStamp;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const el = svg.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height * 0.4);
        const far = Math.hypot(dx, dy) || 1, k = Math.min(1, far / 160);
        el.style.setProperty('--look-x', ((dx / far) * k).toFixed(3));
        el.style.setProperty('--look-y', ((dy / far) * k).toFixed(3));
      });
      clearTimeout(sleep);
      setAsleep(false);
      sleep = setTimeout(() => setAsleep(true), SLEEP_AFTER);
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', move, { passive: true });
    return () => { cancelAnimationFrame(frame); clearTimeout(sleep); window.removeEventListener('pointermove', move); window.removeEventListener('pointerdown', move); };
  }, []);

  // A small random action every 4–9 seconds.
  useEffect(() => {
    let t = 0, end = 0;
    const next = () => {
      t = window.setTimeout(() => {
        if (document.visibilityState === 'visible') {
          setAct(a => (a === 'love' ? a : IDLE[Math.floor(Math.random() * IDLE.length)]));
          end = window.setTimeout(() => setAct(a => (a === 'love' ? a : '')), 1700);
        }
        next();
      }, 4000 + Math.random() * 5000);
    };
    next();
    return () => { clearTimeout(t); clearTimeout(end); };
  }, []);

  useEffect(() => {
    if (!pet) return;
    setAct('love');
    const t = setTimeout(() => setAct(''), 1600);
    return () => clearTimeout(t);
  }, [pet]);

  const awake = !asleep || talking || busy;
  const love = act === 'love';
  const pose = !awake ? 'is-asleep' : love ? 'is-love' : talking ? 'is-talking' : busy ? 'is-sniff' : act ? `is-${act}` : '';
  const smile = mood === 'happy' || love;
  const tongue = awake && !talking && (smile || act === 'lick');
  const f = (n: string) => `url(#${id}${n})`;

  const ear = (side: 'l' | 'r') => (
    <g className={`dog-ear-${side}`}>
      <g transform={side === 'r' ? 'translate(120 0) scale(-1 1)' : undefined}>
        <path d="M32 38 C25 24 24 11 28 5 C38 8 48 17 52 28Z" fill={f('ear')} />
        <path d="M34 33 C30 24 29 16 31 11 C37 14 43 20 46 27Z" fill="#f0b9a0" />
      </g>
    </g>
  );
  const eye = (x: number) => (
    <g>
      <ellipse cx={x} cy="44" rx="5.6" ry="6.2" fill="#2a1a12" />
      <g className="dog-look">
        <circle cx={x} cy="44" r="4.1" fill="#6b3d1e" />
        <circle cx={x} cy="44" r="2.5" fill="#120a06" />
        <circle cx={x - 1.7} cy="41.6" r="1.7" fill="#fff" />
        <circle cx={x + 1.6} cy="46" r="0.8" fill="#fff" opacity="0.75" />
      </g>
    </g>
  );

  return (
    <svg ref={svg} viewBox="0 0 120 120" className={`dog ${pose} ${mood === 'alarm' ? 'is-alarm' : ''} ${className}`} aria-hidden="true">
      <defs>
        <radialGradient id={`${id}fur`} cx="0.42" cy="0.25" r="0.85"><stop offset="0" stopColor="#f6bd74" /><stop offset="0.6" stopColor="#e2954a" /><stop offset="1" stopColor="#bf7030" /></radialGradient>
        <linearGradient id={`${id}ear`} x1="0" y1="0" x2="0.5" y2="1"><stop offset="0" stopColor="#a75b24" /><stop offset="1" stopColor="#dd8f45" /></linearGradient>
        <radialGradient id={`${id}cream`} cx="0.5" cy="0.25" r="0.9"><stop offset="0" stopColor="#fffdf8" /><stop offset="1" stopColor="#f3dfc4" /></radialGradient>
      </defs>
      <ellipse cx="60" cy="113" rx="35" ry="4.5" fill="#000" opacity="0.13" />

      <g className="dog-jump">
        <g className="dog-tail"><path d="M80 100 C98 101 108 88 102 71" fill="none" stroke="#d3853d" strokeWidth="11" strokeLinecap="round" /><path d="M103.5 80 C104.5 76 103.5 73 102 70" fill="none" stroke="#fff4e4" strokeWidth="9" strokeLinecap="round" /></g>
        {/* Body: hind legs, trunk, white chest, front paws */}
        <g className="dog-breath">
          <ellipse cx="38" cy="100" rx="14" ry="12" fill={f('fur')} /><ellipse cx="82" cy="100" rx="14" ry="12" fill={f('fur')} />
          <path d="M60 58 C41 58 34 80 35 97 C36 111 84 111 85 97 C86 80 79 58 60 58Z" fill={f('fur')} />
          <path d="M60 63 C49 64 45 78 47 88 L51 85 L54 94 L60 88 L66 94 L69 85 L73 88 C75 78 71 64 60 63Z" fill={f('cream')} />
        </g>
        <ellipse cx="31" cy="110" rx="9" ry="4.8" fill={f('cream')} /><ellipse cx="89" cy="110" rx="9" ry="4.8" fill={f('cream')} />
        <path d="M45 86 C44 96 45 106 45 109 H57 C58 102 58 94 57 87Z" fill="#dd9148" /><path d="M75 86 C76 96 75 106 75 109 H63 C62 102 62 94 63 87Z" fill="#dd9148" />
        <g stroke="#cfae86" strokeWidth="1.1" strokeLinecap="round"><ellipse cx="50.5" cy="110" rx="8.5" ry="5" fill={f('cream')} stroke="none" /><ellipse cx="69.5" cy="110" rx="8.5" ry="5" fill={f('cream')} stroke="none" /><path d="M48 110v3M53 110v3M67 110v3M72 110v3" /></g>

        <g className="dog-head"><g className="dog-turn">
          {ear('l')}{ear('r')}
          <path d="M60 17 C39 17 28 31 28 46 C28 53 23 58 24 60 C28 61 30 60 32 60 C31 63 32 65 32 65 C37 66 40 64 43 66 C48 71 72 71 77 66 C80 64 83 66 88 65 C88 65 89 63 88 60 C90 60 92 61 96 60 C97 58 92 53 92 46 C92 31 81 17 60 17Z" fill={f('fur')} />
          <path d="M56 18 L58 23 L60 15 L63 22 L65 18" fill="#e9a457" />
          {/* White cheeks and stripe on the forehead */}
          <path d="M60 25 C56 34 56 41 52 46 C44 50 34 51 32 58 C37 68 50 71 60 71 C70 71 83 68 88 58 C86 51 76 50 68 46 C64 41 64 34 60 25Z" fill={f('cream')} />
          <g className="dog-brow" fill="#fff1dc"><ellipse cx="44" cy="33.5" rx="4.5" ry="2.5" transform="rotate(-14 44 33.5)" /><ellipse cx="76" cy="33.5" rx="4.5" ry="2.5" transform="rotate(14 76 33.5)" /></g>
          {awake && !love
            ? <g className="dog-blink">{eye(44)}{eye(76)}</g>
            : <g fill="none" stroke="#2a1a12" strokeWidth="2.6" strokeLinecap="round">{love ? <path d="M38.5 46 Q44 39 49.5 46 M70.5 46 Q76 39 81.5 46" /> : <path d="M38.5 44 Q44 49 49.5 44 M70.5 44 Q76 49 81.5 44" />}</g>}
          {smile && <g fill="#f29a86" opacity="0.4"><ellipse cx="36" cy="55" rx="5" ry="3" /><ellipse cx="84" cy="55" rx="5" ry="3" /></g>}
          <g className="dog-jaw">
            {talking ? <><path d="M51 60 Q60 64 69 60 Q68 71 60 71 Q52 71 51 60Z" fill="#5c1f1c" /><path d="M54 67 Q60 62.5 66 67 Q64 71 60 71 Q56 71 54 67Z" fill="#ee7f86" /></>
              : tongue && <g className="dog-tongue"><path d="M55 61 H65 V69 Q65 75 60 75 Q55 75 55 69Z" fill="#ee7f86" /><path d="M60 62v8" stroke="#d2606a" strokeWidth="1.2" strokeLinecap="round" /></g>}
          </g>
          <path d="M60 55 V59 M60 59 Q55 64.5 49.5 60.5 M60 59 Q65 64.5 70.5 60.5" fill="none" stroke="#4a2c1b" strokeWidth="1.9" strokeLinecap="round" />
          <g className="dog-nose"><path d="M52.5 50.5 C52.5 46.5 67.5 46.5 67.5 50.5 C67.5 54 63 56.5 60 56.5 C57 56.5 52.5 54 52.5 50.5Z" fill="#241713" /><ellipse cx="57.5" cy="49.8" rx="2.6" ry="1.1" fill="#fff" opacity="0.5" /></g>
          <g fill="#b98f66"><circle cx="46" cy="58" r="0.9" /><circle cx="42.5" cy="60.5" r="0.9" /><circle cx="74" cy="58" r="0.9" /><circle cx="77.5" cy="60.5" r="0.9" /></g>
        </g></g>
        {/* Collar in the colour of the site */}
        <path d="M42 70.5 Q60 81 78 70.5" fill="none" stroke="rgb(var(--ac-600))" strokeWidth="5" strokeLinecap="round" />
        <g className="dog-tag"><circle cx="60" cy="80.5" r="4.6" fill="#f7c948" stroke="#d99a1c" strokeWidth="1" /></g>
      </g>

      {love && <path className="dog-heart" d="M98 30 C94 23 85 27 88 34 C90 38 95 41 98 44 C101 41 106 38 108 34 C111 27 102 23 98 30Z" fill="#ef5a6f" />}
      {!awake && <g className="dog-zzz" fill="#8b8b95" fontSize="13" fontWeight="700"><text x="92" y="30">z</text><text x="101" y="19" fontSize="10">z</text></g>}
    </svg>
  );
}
