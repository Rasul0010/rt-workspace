import { useEffect, useId, useRef } from 'react';
import { BackThings, FrontThings, HeadThings, PLAYS, type Play } from './dogPlays';

// Джорджик, drawn and moved like a puppet: every part (head, ears, tail, paws, mouth) is on its own
// spring, so one movement flows into another and the ears come a little after the head.
// Between his small actions the clock is stopped: an endless animation made Safari slow.

export type DogMood = 'calm' | 'happy' | 'alarm';
/** listen: to the user; think: over the answer; check: walks over the data with a magnifier; carry: dragged by the user */
export type DogState = 'idle' | 'listen' | 'think' | 'talk' | 'check' | 'sleep' | 'carry';

const REST = {
  pop: 1, y: 0, sq: 0, lean: 0, // whole body: size, jump, squash, swing
  hx: 0, hy: 0, hr: 0, // head
  fx: 0, fy: 0, // where the face is turned, -1…1
  el: 0, er: 0, perk: 0, // ears
  tail: 0, lid: 1, wide: 0, brow: 0, smile: 0, mouth: 0, tongue: 0, pl: 0, pr: 0, glass: 0, gx: 0,
};
type Part = keyof typeof REST;
type Pose = Record<Part, number>;
const PARTS = Object.keys(REST) as Part[];
/** stiffness and damping: low damping swings longer */
const SPRING: Partial<Record<Part, [number, number]>> = {
  pop: [190, 13], y: [260, 15], sq: [300, 13], lean: [70, 5.5], hr: [110, 12], el: [150, 8], er: [150, 8], tail: [320, 14],
  lid: [1400, 70], mouth: [900, 46], fx: [90, 15], fy: [90, 15], gx: [60, 14], pl: [170, 15], pr: [170, 15],
};
const USUAL: [number, number] = [140, 16];

type Act = Partial<Pick<Play, 'go' | 'things'>> & { name: string; ms: number; /** p: 0…1, s: seconds since its start */ pose: (t: Pose, p: number, s: number) => void };
const hump = (p: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, p)));
const hold = (p: number) => Math.min(1, p * 5, (1 - p) * 5);
const blink: Act = { name: 'blink', ms: 170, pose: t => { t.lid = 0; } };
const breath: Act = { name: 'breath', ms: 2600, pose: (t, p) => { t.sq = -0.028 * hump(p); t.hy -= 1.3 * hump(p); } };
const IDLE: Act[] = [
  blink, breath, blink, breath,
  { name: 'wag', ms: 1700, pose: (t, p, s) => { t.tail = Math.sin(s * 17) * 17 * hold(p); t.smile = 1; } },
  { name: 'look', ms: 2600, pose: (t, p) => { t.fx = p < 0.5 ? -0.9 : 0.9; t.hr = t.fx * 4; if (p > 0.46 && p < 0.53) t.lid = 0; } },
  { name: 'tilt', ms: 1900, pose: (t, p) => { t.hr = 15 * hold(p); t.perk = 0.6; t.brow = 1; } },
  { name: 'flick', ms: 620, pose: (t, _p, s) => { t.el = Math.sin(s * 38) * 13; } },
  { name: 'lick', ms: 1300, pose: (t, p) => { t.tongue = hold(p); t.fy = -0.25; t.smile = 1; } },
  { name: 'yawn', ms: 1900, pose: (t, p) => { const k = hump(p); t.mouth = k * 1.15; t.lid = 1 - k; t.fy = -0.7 * k; t.hy -= 3 * k; t.el = -14 * k; t.er = 14 * k; } },
  { name: 'stretch', ms: 1500, pose: (t, p) => { const k = hump(p); t.sq = 0.13 * k; t.hy += 5 * k; t.lid = 1 - 0.8 * k; t.tail = Math.sin(p * 40) * 9; } },
];
const ALERT: Act[] = [blink, breath, blink,
  { name: 'tap', ms: 1000, pose: (t, _p, s) => { t.pr = Math.max(0, Math.sin(s * 16)) * 7; t.brow = 1; } },
  { name: 'hop', ms: 620, pose: (t, p) => { t.y = -9 * hump(p); t.perk = 1; } },
];
const LOVE: Act = { name: 'love', ms: 1700, pose: (t, p, s) => { t.lid = 0; t.smile = 1; t.hy -= 3; t.hr = Math.sin(s * 9) * 6; t.tail = Math.sin(s * 30) * 24; t.el = -18; t.er = 18; t.y = -5 * Math.abs(Math.sin(s * 9)) * hold(p); t.tongue = 0.8; } };
const SLEEP_AFTER = 5 * 60 * 1000;
const PLAY_EVERY = 14000; // the rest between two games

export default function DogFace({ mood, state = 'idle', pet = 0, plays = false, walk = 0, className = '' }: { mood: DogMood; state?: DogState; /** grows with every pat */ pet?: number; /** plays by himself while nobody needs him */ plays?: boolean; /** he goes left (−1) or right (1) */ walk?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const svg = useRef<SVGSVGElement>(null);
  const want = useRef({ mood, state, plays, walk });
  want.current = { mood, state, plays, walk };
  const rig = useRef<{ wake: () => void; play: (a: Act) => void } | null>(null);

  useEffect(() => {
    const el = svg.current!;
    const part = Object.fromEntries([...el.querySelectorAll<SVGElement>('[data-p]')].map(e => [e.dataset.p!, e]));
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now: Pose = { ...REST, pop: still ? 1 : 0.3 }, speed = Object.fromEntries(PARTS.map(p => [p, 0])) as Pose;
    const things = [...el.querySelectorAll<SVGElement>('[data-s]')], go = [0, 0, 0, 1];
    let shownFor = '', queue: Play[] = [], played = performance.now() - PLAY_EVERY + 6000;
    const look = { x: 0, y: 0 };
    let act: { a: Act; at: number } | null = null, frame = 0, last = 0, since = performance.now(), was: DogState = want.current.state;
    let asleep = false, swing = 0, sayAt = 0, open = 0, accent = 0, left = 7;

    /** Where every part wants to be now; true: something goes on, the clock must not stop. */
    const aim = (t: Pose, ms: number): boolean => {
      const { mood: m, state: st } = want.current, s = (ms - since) / 1000;
      t.fx = look.x; t.fy = look.y; t.hr = look.x * 4;
      if (m === 'alarm') { t.perk = 0.8; t.brow = 0.7; } else if (m === 'happy') t.smile = 1;
      if (st === 'carry') { t.lean = Math.max(-38, Math.min(38, -swing * 1.5)); swing *= 0.9; t.sq = -0.09; t.pl = t.pr = -4; t.wide = 1; t.brow = 1; t.fx = t.fy = 0; t.el = -8; t.er = 8; t.tail = 24; return true; }
      if (st === 'sleep' || (asleep && st === 'idle')) { t.lid = 0; t.hy = 15; t.hr = 5; t.fx = t.fy = 0; t.el = -20; t.er = 20; t.perk = 0; t.brow = 0; t.tail = -14; t.sq = 0.05; t.smile = 0; }
      else if (st === 'talk') {
        if (ms > sayAt) { // the next syllable, and a breath after a few words
          left--; const rest = left < 0; if (rest) left = 5 + Math.random() * 8;
          open = rest ? 0 : 0.25 + Math.random() * 0.75; accent = open > 0.8 ? 1 : accent * 0.6; sayAt = ms + (rest ? 260 : 85 + Math.random() * 85);
        }
        t.mouth = open; t.brow = accent; t.hy += accent * -2; t.hr = Math.sin(s * 1.7) * 5; t.fx = look.x * 0.5 + Math.sin(s * 0.9) * 0.3; t.tail = Math.sin(s * 9) * 10;
        t.pr = Math.max(0, Math.sin(s * 1.1) - 0.45) * 26; // explains with a paw
        if (s % 3.4 < 0.13) t.lid = 0;
        return true;
      } else if (st === 'listen') { t.hr = 13 + Math.sin(s * 1.6) * 2; t.perk = 1; t.brow = 1; t.wide = 0.6; t.er = Math.sin(s * 5) * 3; t.hx = 2; t.tail = Math.sin(s * 5) * 6; if (s % 3 < 0.13) t.lid = 0; return true; }
      else if (st === 'think') { t.fx = 0.75 + Math.sin(s * 1.3) * 0.2; t.fy = -1; t.hr = -7; t.brow = 0.6; t.pl = 13; t.el = Math.sin(s * 3) * 4; t.tail = Math.sin(s * 2.5) * 8; if (s % 2.6 < 0.13) t.lid = 0; return true; }
      else if (st === 'check') { const x = Math.sin(s * 1.9); t.glass = 1; t.gx = x; t.fx = x * 0.9; t.fy = 0.35; t.hr = x * 6; t.pr = 14; t.perk = 0.5; t.tail = Math.sin(s * 8) * 9; return true; }
      if (want.current.walk && st === 'idle') { const step = Math.sin(s * 11), d = want.current.walk; act = null; t.y = -5 * Math.abs(step); t.pl = Math.max(0, step) * 15; t.pr = Math.max(0, -step) * 15; t.lean = d * -3 + step * 3; t.fx = d * 0.95; t.fy = 0; t.hr = d * 4 + step * 3; t.el = step * 7; t.er = step * 7; t.tail = Math.sin(s * 14) * 15; t.smile = 1; if (s % 2.7 < 0.13) t.lid = 0; return true; }
      if (act) { const p = (ms - act.at) / act.a.ms; if (p >= 1) act = null; else act.a.pose(t, p, (ms - act.at) / 1000); }
      return !!act;
    };

    const draw = () => {
      const n = now, set = (p: string, v: string) => part[p]?.setAttribute('transform', v), f = (v: number) => v.toFixed(2);
      const sx = n.pop * (1 + n.sq * 0.7), sy = n.pop * (1 - n.sq);
      const [gx, gy, spin, flip] = go, away = `translate(${f(gx)} ${f(gy)}) rotate(${f(spin)} 60 70) translate(60 0) scale(${f(Math.abs(flip) < 0.12 ? 0.12 : flip)} 1) translate(-60 0) `;
      set('all', `${gx || gy || spin || flip !== 1 ? away : ''}rotate(${f(n.lean)} 60 14) translate(60 ${f(112 + n.y)}) scale(${f(sx)} ${f(sy)}) translate(-60 -112)`);
      const air = Math.max(0.35, 1 + (n.y + gy) / 34) * n.pop;
      set('shade', `translate(${f(60 + gx)} 113) scale(${f(air)}) translate(-60 -113)`);
      set('tail', `rotate(${f(n.tail)} 80 101)`);
      set('head', `translate(${f(n.hx + n.fx * 2)} ${f(n.hy + n.fy * 1.6)}) rotate(${f(n.hr)} 60 72)`);
      // The far ear hides behind the head, the face goes further than the head: it looks turned, not moved.
      set('el', `translate(${f(-n.fx * 2)} ${f(-n.fy * 1.6)}) rotate(${f(n.el - n.perk * 5)} 39 33) translate(39 33) scale(1 ${f(1 + n.perk * 0.12)}) translate(-39 -33)`);
      set('er', `translate(${f(-n.fx * 2)} ${f(-n.fy * 1.6)}) rotate(${f(n.er + n.perk * 5)} 81 33) translate(81 33) scale(1 ${f(1 + n.perk * 0.12)}) translate(-81 -33)`);
      set('face', `translate(${f(n.fx * 3.6)} ${f(n.fy * 2.8)})`);
      set('snout', `translate(${f(n.fx * 1.8)} ${f(n.fy * 1.2)})`);
      const shut = n.lid < 0.2;
      for (const [k, x] of [['l', 43.5], ['r', 76.5]] as const) {
        const near = n.glass * Math.max(0, 1 - Math.abs(60 + n.gx * 17 - x) / 14), big = 1 + n.wide * 0.12 + near * 0.35;
        set(`e${k}o`, `translate(${x} 47) scale(${f(big)} ${f(big * Math.max(0.08, n.lid))}) translate(${-x} -47)`);
        part[`e${k}o`]?.setAttribute('opacity', shut ? '0' : '1'); part[`e${k}c`]?.setAttribute('opacity', shut ? '1' : '0');
        set(`e${k}p`, `translate(${f(n.fx * 1.3)} ${f(n.fy * 1.5)})`);
      }
      part.elc?.setAttribute('d', n.smile > 0.5 ? 'M37.5 49 Q43.5 41.5 49.5 49' : 'M37.5 46.5 Q43.5 51.5 49.5 46.5'); part.erc?.setAttribute('d', n.smile > 0.5 ? 'M70.5 49 Q76.5 41.5 82.5 49' : 'M70.5 46.5 Q76.5 51.5 82.5 46.5');
      set('bl', `translate(0 ${f(-n.brow * 2.4)}) rotate(${f(-n.brow * 6)} 43 36)`); set('br', `translate(0 ${f(-n.brow * 2.4)}) rotate(${f(n.brow * 6)} 77 36)`);
      const o = Math.max(0, n.mouth), w = 7.5 + n.smile * 1.5 - o, c = 0.6 + n.smile * 2.2;
      part.lip?.setAttribute('d', `M${f(60 - w - 1.5)} ${f(63.5 - c * 0.6)} Q${f(60 - w / 2)} ${f(66 + c * 0.5)} 60 62.5 Q${f(60 + w / 2)} ${f(66 + c * 0.5)} ${f(60 + w + 1.5)} ${f(63.5 - c * 0.6)}`);
      part.hole?.setAttribute('d', `M${f(60 - w)} 64 Q60 62 ${f(60 + w)} 64 C${f(60 + w)} ${f(64 + o * 14)} ${f(60 - w)} ${f(64 + o * 14)} ${f(60 - w)} 64Z`);
      part.hole?.setAttribute('opacity', o > 0.06 ? '1' : '0');
      const g = Math.max(n.tongue, 0);
      set('tongue', o > 0.06 ? `translate(60 ${f(65.5 + o * 5)}) scale(0.85 ${f(o * 0.42)}) translate(-60 -64)` : `translate(60 64.5) scale(1 ${f(g)}) translate(-60 -64)`);
      part.tongue?.setAttribute('opacity', o > 0.25 || g > 0.05 ? '1' : '0');
      set('pl', `translate(0 ${f(-n.pl)}) rotate(${f(n.pl * 1.2)} 50 90)`); set('pr', `translate(0 ${f(-n.pr)}) rotate(${f(-n.pr * 1.2)} 70 90)`);
      set('glass', `translate(${f(60 + n.gx * 17 + n.fx * 5)} ${f(49 + (1 - n.glass) * 30)}) scale(${f(Math.max(0, n.glass))})`);
    };

    const tick = (ms: number) => {
      const dt = Math.min(0.034, last ? (ms - last) / 1000 : 0.016) / 2;
      last = ms;
      const st = want.current.state;
      if (st !== was) { if (was === 'carry') speed.sq += 3.2; else if (st === 'listen') speed.hy -= 60; was = st; since = ms; act = null; sayAt = 0; }
      const t: Pose = { ...REST }, busy = aim(t, ms), a = act as { a: Act; at: number } | null;
      // The things of a game are seen only while it goes on.
      const game = a?.a.things ? a.a.name : '';
      if (game !== shownFor) { shownFor = game; if (!game) played = ms; el.dataset.play = game; for (const x of things) x.setAttribute('display', game && x.dataset.s!.split(' ').includes(game) ? 'inline' : 'none'); }
      if (a?.a.go) { const g = a.a.go((ms - a.at) / a.a.ms, (ms - a.at) / 1000); for (let i = 0; i < 4; i++) go[i] = g[i]; }
      else for (let i = 0; i < 4; i++) { const home = i === 3 ? 1 : 0; go[i] += (home - go[i]) * 0.16; if (Math.abs(home - go[i]) < 0.02) go[i] = home; }
      a?.a.things?.((name, transform, opacity) => { const x = part[name]; if (!x) return; x.setAttribute('transform', transform); if (opacity !== undefined) x.setAttribute('opacity', Math.max(0, Math.min(1, opacity)).toFixed(2)); }, (ms - a.at) / a.a.ms, (ms - a.at) / 1000);
      t.el -= speed.hr * 0.05 + speed.fx * 1.2; t.er -= speed.hr * 0.05 + speed.fx * 1.2; // ears come after the head
      if (st !== 'carry') { t.el += speed.y * 0.03; t.er -= speed.y * 0.03; }
      let moving = busy || go[0] !== 0 || go[1] !== 0 || go[2] !== 0 || go[3] !== 1;
      for (let i = 0; i < 2; i++) for (const p of PARTS) { const [k, c] = SPRING[p] ?? USUAL; speed[p] += ((t[p] - now[p]) * k - speed[p] * c) * dt; now[p] += speed[p] * dt; }
      if (still) for (const p of PARTS) { now[p] = p === 'mouth' || p === 'lean' ? 0 : t[p]; speed[p] = 0; }
      else for (const p of PARTS) if (Math.abs(speed[p]) > 0.15 || Math.abs(t[p] - now[p]) > 0.05) moving = true;
      draw();
      if (moving && !still) frame = requestAnimationFrame(tick); else { frame = 0; last = 0; }
    };
    const wake = () => { if (!frame) { last = 0; frame = requestAnimationFrame(tick); } };
    const play = (a: Act) => { act = { a, at: performance.now() }; wake(); };
    rig.current = { wake, play };
    wake();

    // The eyes and the head follow the pointer; nothing moves for two minutes: he falls asleep.
    const doze = () => { asleep = true; el.dataset.asleep = ''; wake(); };
    let sleep = setTimeout(doze, SLEEP_AFTER), at = 0, box: DOMRect | null = null;
    const move = (e: PointerEvent) => {
      if (want.current.state === 'carry') { swing = Math.max(-26, Math.min(26, swing * 0.6 + e.movementX)); wake(); return; }
      if (e.timeStamp - at < 90) return;
      if (!box || e.timeStamp - at > 700) box = el.parentElement!.getBoundingClientRect();
      at = e.timeStamp;
      const dx = e.clientX - (box.left + box.width / 2), dy = e.clientY - (box.top + box.height * 0.4), far = Math.hypot(dx, dy) || 1, k = Math.min(1, far / 200);
      look.x = (dx / far) * k; look.y = (dy / far) * k;
      clearTimeout(sleep); sleep = setTimeout(doze, SLEEP_AFTER);
      if (asleep) { asleep = false; delete el.dataset.asleep; speed.y -= 50; }
      wake();
    };
    addEventListener('pointermove', move, { passive: true }); addEventListener('pointerdown', move, { passive: true });
    /** Every game once, in a new order each time; those that need space only where there is some. */
    const game = (): Play => {
      if (!queue.length) queue = [...PLAYS].sort(() => Math.random() - 0.5);
      const free = el.parentElement!.getBoundingClientRect().left > 112, i = queue.findIndex(x => free || !x.wide);
      if (i < 0) { const alone = PLAYS.filter(x => !x.wide); return alone[Math.floor(Math.random() * alone.length)]; } // no room for the other dog here
      return queue.splice(i, 1)[0];
    };
    let idle = 0;
    const next = () => { idle = window.setTimeout(() => {
      const { mood: m, state: st } = want.current;
      if (document.visibilityState === 'visible' && !still && !act) { if (st === 'sleep' || asleep) play(breath); else if (st === 'idle' && want.current.plays && performance.now() - played > PLAY_EVERY) play(game()); else if (st === 'idle') { const l = m === 'alarm' ? ALERT : IDLE; play(l[Math.floor(Math.random() * l.length)]); } }
      next();
    }, 4000 + Math.random() * 5000); };
    next();
    return () => { cancelAnimationFrame(frame); clearTimeout(sleep); clearTimeout(idle); removeEventListener('pointermove', move); removeEventListener('pointerdown', move); rig.current = null; };
  }, []);

  useEffect(() => { rig.current?.wake(); }, [mood, state, walk]);
  useEffect(() => { if (pet) rig.current?.play(LOVE); }, [pet]);

  const f = (n: string) => `url(#${id}${n})`;
  const eye = (k: 'l' | 'r', x: number) => (
    <g>
      <g data-p={`e${k}o`}><ellipse cx={x} cy="47" rx="6" ry="6.8" fill="#23150e" /><g data-p={`e${k}p`}><circle cx={x} cy="47.4" r="4.4" fill="#5e3419" /><circle cx={x} cy="47.4" r="2.8" fill="#100804" /><circle cx={x - 1.8} cy="44.4" r="2" fill="#fff" /><circle cx={x + 1.9} cy="49.6" r="0.9" fill="#fff" opacity="0.7" /></g></g>
      <path data-p={`e${k}c`} fill="none" stroke="#23150e" strokeWidth="2.7" strokeLinecap="round" opacity="0" />
    </g>
  );
  return (
    // The picture is larger than he is: the other dog, the car and the balloons fit inside it. What a browser draws
    // outside of a picture may be cut off (Safari does it while the picture moves).
    <span className={`relative block ${className}`}>
    <svg ref={svg} viewBox="-150 -120 310 255" data-state={state} className="dog pointer-events-none absolute max-w-none" style={{ left: '-125%', top: '-100%', width: '258.3333%', height: '212.5%' }} aria-hidden="true">
      <defs>
        <radialGradient id={`${id}fur`} cx="0.4" cy="0.2" r="0.95"><stop offset="0" stopColor="#ffc983" /><stop offset="0.55" stopColor="#ee9e50" /><stop offset="1" stopColor="#cf7a33" /></radialGradient>
        <linearGradient id={`${id}ear`} x1="0.3" y1="0" x2="0.6" y2="1"><stop offset="0" stopColor="#9c5223" /><stop offset="1" stopColor="#d98740" /></linearGradient>
        <radialGradient id={`${id}cream`} cx="0.5" cy="0.2" r="0.95"><stop offset="0" stopColor="#fffefb" /><stop offset="1" stopColor="#f6e2c8" /></radialGradient>
      </defs>
      <BackThings />
      <g data-p="shade"><ellipse cx="60" cy="113" rx="32" ry="4" fill="#000" opacity="0.13" /></g>
      <g data-p="all">
        <g data-p="tail"><path d="M79 101 C96 103 107 92 103 76" fill="none" stroke="#e08f44" strokeWidth="11.5" strokeLinecap="round" /><path d="M104 83 C104.6 80 104 77.5 103 75.5" fill="none" stroke="#fff4e4" strokeWidth="9.5" strokeLinecap="round" /></g>
        <ellipse cx="38.5" cy="101" rx="13" ry="11" fill={f('fur')} /><ellipse cx="81.5" cy="101" rx="13" ry="11" fill={f('fur')} />
        <path d="M60 62 C43 62 36 82 37 98 C38 111 82 111 83 98 C84 82 77 62 60 62Z" fill={f('fur')} />
        <path d="M60 66 C49.5 67 46.5 80 48 91 C50 101 70 101 72 91 C73.5 80 70.5 67 60 66Z" fill={f('cream')} />
        <ellipse cx="33" cy="110" rx="8.5" ry="4.6" fill={f('cream')} /><ellipse cx="87" cy="110" rx="8.5" ry="4.6" fill={f('cream')} />
        <g data-p="pl"><path d="M44.5 88 C43.5 97 44.5 105 44.5 109 H56.5 C57.5 102 57.5 95 56.5 88Z" fill="#e59549" /><ellipse cx="50.5" cy="109.5" rx="8.2" ry="5" fill={f('cream')} /><path d="M48 109.5v3M53 109.5v3" stroke="#d3b28a" strokeWidth="1.1" strokeLinecap="round" /></g>

        <g data-p="head">
          <g data-p="el"><path d="M29 41 C20 27 19 12 25 6 C36 8 48 18 52 30Z" fill={f('ear')} /><path d="M31.5 35 C26 26 25 17 28 12.5 C35 15 42 21 45.5 28Z" fill="#f4bea6" /></g>
          {/* The other ear is folded at the tip */}
          <g data-p="er"><path d="M91 41 C100 28 101 17 97 10 C87 10 73 18 68 30Z" fill={f('ear')} /><path d="M97.5 10 C104 14 108 22 106 29 C101 27 93 21 90 13.5 C92 11 95 9.6 97.5 10Z" fill="#8f4a1f" /></g>
          <path d="M60 17 C37 17 25 32 25 50 C25 57 21 61 22 63.5 C26 64.5 29 63.5 31 63.5 C38 72.5 49 76 60 76 C71 76 82 72.5 89 63.5 C91 63.5 94 64.5 98 63.5 C99 61 95 57 95 50 C95 32 83 17 60 17Z" fill={f('fur')} />
          <path d="M54 19.5 C55.5 15 58 13 60.5 11.5 C60.3 14 61 15.5 62.5 16.5 C64 15 65.5 14.5 67.5 14.5 C66.5 16.5 66.3 18 66.5 20Z" fill="#ffc27a" />
          <g data-p="face">
            <path d="M60 25 C56.5 33 56 41 52 47 C43 51 33 52.5 31 60 C36 70 49 74 60 74 C71 74 84 70 89 60 C87 52.5 77 51 68 47 C64 41 63.5 33 60 25Z" fill={f('cream')} />
            <g data-p="bl"><ellipse cx="43" cy="36" rx="4.6" ry="2.5" fill="#fff3e0" transform="rotate(-12 43 36)" /></g><g data-p="br"><ellipse cx="77" cy="36" rx="4.6" ry="2.5" fill="#fff3e0" transform="rotate(12 77 36)" /></g>
            {eye('l', 43.5)}{eye('r', 76.5)}
            <g fill="#f5a08c" opacity="0.38"><ellipse cx="35.5" cy="57.5" rx="5" ry="3" /><ellipse cx="84.5" cy="57.5" rx="5" ry="3" /></g>
            <g data-p="snout">
              <path data-p="hole" fill="#5a1e1b" opacity="0" />
              <g data-p="tongue" opacity="0"><path d="M54.8 64 H65.2 V71 Q65.2 77.5 60 77.5 Q54.8 77.5 54.8 71Z" fill="#f0828a" /><path d="M60 65v8" stroke="#d6626c" strokeWidth="1.2" strokeLinecap="round" /></g>
              <path d="M60 58 V62.5" stroke="#4a2c1b" strokeWidth="1.9" strokeLinecap="round" /><path data-p="lip" fill="none" stroke="#4a2c1b" strokeWidth="1.9" strokeLinecap="round" />
              <path d="M52 53.2 C52 48.8 68 48.8 68 53.2 C68 57 63.5 59.8 60 59.8 C56.5 59.8 52 57 52 53.2Z" fill="#231612" /><ellipse cx="57.2" cy="52.3" rx="2.8" ry="1.2" fill="#fff" opacity="0.55" />
            </g>
          </g>
          <HeadThings />
        </g>
        <path d="M43 76.5 Q60 87 77 76.5" fill="none" stroke="rgb(var(--ac-600))" strokeWidth="5" strokeLinecap="round" />
        <circle cx="60" cy="85.5" r="4.4" fill="#ffd257" stroke="#dba022" strokeWidth="1" />
        <g data-p="pr"><path d="M75.5 88 C76.5 97 75.5 105 75.5 109 H63.5 C62.5 102 62.5 95 63.5 88Z" fill="#e59549" /><ellipse cx="69.5" cy="109.5" rx="8.2" ry="5" fill={f('cream')} /><path d="M67 109.5v3M72 109.5v3" stroke="#d3b28a" strokeWidth="1.1" strokeLinecap="round" /></g>
        <g data-p="glass" transform="scale(0)"><path d="M8.5 10 L17 21" stroke="#7a4a26" strokeWidth="5" strokeLinecap="round" /><circle r="12.5" fill="#dff1ff" fillOpacity="0.32" stroke="rgb(var(--ac-600))" strokeWidth="3" /><path d="M-7 -4 Q-4.5 -8 0 -8.4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" /></g>
      </g>
      <FrontThings />
      {state === 'listen' && <g className="dog-waves" fill="none" stroke="rgb(var(--ac-600))" strokeWidth="2.6" strokeLinecap="round"><path d="M109 40 Q114 47 109 54" /><path d="M114 35 Q121 47 114 59" /></g>}
      {state === 'think' && <g className="dog-dots" fill="rgb(var(--ac-600))"><circle cx="103" cy="14" r="2.2" /><circle cx="109" cy="8" r="2.8" /><circle cx="115.5" cy="3" r="3.4" /></g>}
      <g className="dog-zzz" fill="none" stroke="#8b8b95" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M100 30 h7 l-7 8 h7" /><path d="M110 19 h5 l-5 6 h5" /></g>
      {pet > 0 && <g key={pet} className="dog-hearts" fill="#ef5a6f">{[[96, 30, 1], [22, 26, 0.75], [106, 48, 0.6]].map(([x, y, k]) => <g key={x} transform={`translate(${x} ${y}) scale(${k})`}><path d="M0 0 C-4 -7 -13 -3 -10 4 C-8 8 -3 11 0 14 C3 11 8 8 10 4 C13 -3 4 -7 0 0Z" /></g>)}</g>}
    </svg></span>
  );
}
