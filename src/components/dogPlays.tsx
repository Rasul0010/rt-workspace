// The games of Джорджик while nobody needs him. Each one is short and has its own things around him; between
// the games the clock of DogFace stands still. Units are those of his drawing (120 × 120, the ground at 113).

type Pose = Record<'y' | 'sq' | 'lean' | 'hx' | 'hy' | 'hr' | 'fx' | 'fy' | 'el' | 'er' | 'perk' | 'tail' | 'lid' | 'wide' | 'brow' | 'smile' | 'mouth' | 'tongue' | 'pl' | 'pr', number>;
type Put = (part: string, transform: string, opacity?: number) => void;
export interface Play {
  name: string; ms: number;
  /** needs free space at his left side */ wide?: boolean;
  /** p: 0…1, s: seconds since its start */
  pose: (t: Pose, p: number, s: number) => void;
  /** the whole dog: x, y, turn in degrees, width (−1 is seen from the back side) */
  go?: (p: number, s: number) => [number, number, number, number];
  things: (put: Put, p: number, s: number) => void;
}

const { sin, cos, abs, max, min, PI } = Math;
const hump = (p: number) => sin(PI * min(1, max(0, p)));
/** appears and leaves softly */
const soft = (p: number, k = 8) => min(1, p * k, (1 - p) * k);
const ease = (p: number) => { const x = min(1, max(0, p)); return x * x * (3 - 2 * x); };
const at = (x: number, y: number, k = 1, r = 0) => `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${r.toFixed(1)}) scale(${max(0.001, k).toFixed(3)})`;
const wag = (s: number) => sin(s * 18) * 18;

/** a body in the air: 0 on the ground, 1 at the top */
const arc = (u: number) => 4 * u * (1 - u);
/** wide and flat at the moment it touches something, a little long while it is fast */
const ballLook = (x: number, y: number, u: number, k: number, r: number) => { const hit = max(0, 1 - min(u, 1 - u) * 14), fast = abs(1 - 2 * u) * 0.07; return `translate(${x.toFixed(1)} ${(y + hit * 2.4).toFixed(1)}) scale(${(max(0.001, k) * (1 + hit * 0.24 - fast)).toFixed(3)} ${(max(0.001, k) * (1 - hit * 0.28 + fast)).toFixed(3)}) rotate(${r.toFixed(0)})`; };
const ballAt = (s: number) => { const n = s / 0.74, u = n % 1, i = Math.floor(n), spot = (j: number) => 60 + sin(j * 1.9) * 33; return { u, x: spot(i) + (spot(i + 1) - spot(i)) * u, y: 103 - arc(u) * 46, turn: s * (spot(i + 1) > spot(i) ? 210 : -210) }; };
const flyAt = (p: number, s: number) => { const k = ease((p - 0.55) * 8) * (1 - ease((p - 0.8) * 8)); return { x: (60 + sin(s * 1.2) * 48) * (1 - k) + 60 * k, y: (22 + sin(s * 2.6) * 15) * (1 - k) + 49 * k, k }; };
/** The other dog runs in, stands from here to there, and runs away. */
const friendAt = (put: Put, p: number, s: number, stand: number, look: { hop?: number; lean?: number; head?: number; tail?: number } = {}) => {
  const come = ease(p / 0.16), leave = ease((p - 0.86) / 0.14), away = -112 - stand, x = stand + away * (1 - come) + away * leave, run = p < 0.155 || p > 0.865;
  const u = (s * 3.1) % 1, y = run ? -arc(u) * 9 : -(look.hop ?? 0), flat = run ? max(0, 1 - min(u, 1 - u) * 7) * 0.1 : 0, back = p > 0.865 ? -1 : 1;
  put('friend', `translate(${x.toFixed(1)} ${(113 + y).toFixed(1)}) rotate(${(run ? back * 7 * (1 - 2 * u) : look.lean ?? 0).toFixed(1)}) scale(${(1 + flat).toFixed(3)} ${(1 - flat).toFixed(3)})`);
  put('friendShade', `scale(${(1 + y / 40).toFixed(2)} 1) translate(0 ${(-y).toFixed(1)})`);
  put('friendTail', `rotate(${(look.tail ?? sin(s * 17) * 18).toFixed(1)} -14 -12)`); put('friendHead', `rotate(${(run ? sin(s * 19) * 3 : look.head ?? sin(s * 3) * 6).toFixed(1)} 0 -30)`);
  put('friendPawL', `translate(0 ${run ? (-max(0, sin(s * 19)) * 6).toFixed(1) : 0})`); put('friendPawR', `translate(0 ${run ? (-max(0, -sin(s * 19)) * 6).toFixed(1) : 0})`);
};
const on = (p: number, a: number, b: number) => ease((p - a) / 0.03) * (1 - ease((p - b) / 0.03));
const PASS = 0.95;
const passAt = (s: number) => { const n = s / PASS, u = n % 1, there = Math.floor(n) % 2 === 0, k = there ? u : 1 - u; return { u, there, x: -14 + 52 * k, y: 101 - arc(u) * 50, near: k }; };
/** A shuttlecock is fast at first, then the air stops it and it falls steeper than it rose. */
const RALLY = 1.15;
const shuttle = (s: number) => {
  const n = s / RALLY, u = n % 1, away = Math.floor(n) % 2 === 0, pos = (v: number) => { const far = (1 - Math.exp(-2.6 * v)) / (1 - Math.exp(-2.6)); return { x: away ? 26 - 74 * far : -48 + 74 * far, y: 62 - 70 * v ** 0.75 * (1 - v ** 2.4) * 1.45 }; };
  const a = pos(u), b = pos(min(1, u + 0.02)); return { u, away, x: a.x, y: a.y, turn: Math.atan2(b.y - a.y, b.x - a.x) * 180 / PI };
};
/** the racket goes back, then hits through: h is the time around the hit, 0 at the hit */
const swing = (h: number) => (h < -0.32 ? 0 : h < -0.1 ? -46 * ease((h + 0.32) / 0.22) : h < 0.08 ? -46 + 116 * ease((h + 0.1) / 0.18) : 70 * (1 - ease((h - 0.08) / 0.4)));
const swimX = (p: number) => -9 * soft(p, 6) - 21 * sin(p * PI * 2);
const tugAt = (s: number) => sin(s * 1.5) * 5 + sin(s * 11) * 0.8;
/** he starts slowly, drives away, brakes, turns round and comes back */
const driveX = (p: number) => (p < 0.46 ? -84 * ease(p / 0.44) : p < 0.54 ? -84 : -84 + 84 * ease((p - 0.54) / 0.44));
const driveSpeed = (p: number) => (driveX(min(1, p + 0.01)) - driveX(max(0, p - 0.01))) / 0.02 / 80; // about −2…2
const driveTurn = (p: number) => 1 - 2 * ease((p - 0.46) / 0.08);
const floatY = (p: number) => -40 * ease(p * 3) * (1 - ease((p - 0.72) / 0.28));
const beat = (s: number) => abs(sin(s * 6.5));
const ropeAt = (s: number) => cos(s * 7);

export const PLAYS: Play[] = [
  { name: 'ball', ms: 6600, pose: (t, _p, s) => { const b = ballAt(s), side = (b.x - 60) / 33, soon = b.u > 0.8 || b.u < 0.12; t.fx = side; t.fy = (b.y - 72) / 34; t.hr = side * 9; t.pl = soon && side <= 0 ? 17 : 0; t.pr = soon && side > 0 ? 17 : 0; t.sq = soon ? 0.04 : 0; t.smile = 1; t.tail = wag(s); t.tongue = 0.7; },
    things: (put, p, s) => { const b = ballAt(s); put('ball', ballLook(b.x, b.y, b.u, soft(p), b.turn)); put('ballShade', `translate(${b.x.toFixed(1)} 113) scale(${(1 - arc(b.u) * 0.55).toFixed(2)})`, (1 - arc(b.u) * 0.7) * soft(p)); } },
  { name: 'header', ms: 5600, pose: (t, _p, s) => { const u = (s / 0.72) % 1, near = max(0, 1 - min(u, 1 - u) * 6); t.fy = -0.9; t.fx = sin(s * 2) * 0.25; t.hy = u > 0.8 ? 5 : u < 0.12 ? -6 : 0; t.sq = u > 0.8 ? 0.08 : u < 0.12 ? -0.06 : 0; t.hr = sin(s * 2) * 5; t.smile = 1; t.brow = near; t.tail = wag(s) * 0.6; },
    things: (put, p, s) => { const u = (s / 0.72) % 1; put('ball', ballLook(60 + sin(s * 2) * 5, 5 - arc(u) * 42, u, soft(p), s * 200)); put('ballShade', at(0, 0, 0), 0); } },
  { name: 'friend', ms: 8000, wide: true, pose: (t, p, s) => { const u = (s * 1.9) % 1; t.fx = -0.9; t.hr = -5 + sin(s * 3) * 4; t.smile = 1; t.tail = wag(s); if (p < 0.12) { t.mouth = max(0, sin(s * 16)); t.perk = 1; t.hy = -3 * max(0, sin(s * 16)); } if (p > 0.3 && p < 0.72) { t.y = -arc(u) * 11; t.sq = u < 0.12 || u > 0.88 ? 0.09 : -0.03; t.tongue = 0.8; } if (p > 0.85) { t.pl = 24 + sin(s * 14) * 6; t.lean = 2; } },
    things: (put, p, s) => { friendAt(put, p, s, -14, p > 0.3 && p < 0.72 ? { hop: arc((s * 1.9 + 0.5) % 1) * 11, head: sin(s * 6) * 8 } : { head: 5 }); const k = (p - 0.34) / 0.36; put('heart', at(20 + sin(k * 9) * 4, 34 - k * 34, soft(k, 4)), k > 0 && k < 1 ? soft(k, 3) : 0); } },
  { name: 'pass', ms: 8600, wide: true, pose: (t, p, s) => { const b = passAt(s), go = p > 0.17 && p < 0.84; t.fx = -0.9; t.fy = go ? (b.y - 75) / 34 : 0; t.smile = 1; t.tail = wag(s); if (go && b.there && b.u > 0.72) { t.pl = 20; t.lean = 3; t.hr = -3; } else if (go && !b.there && b.u < 0.14) { t.pl = 10; t.lean = -5; t.hr = -9; t.sq = 0.05; } },
    things: (put, p, s) => { const b = passAt(s), go = on(p, 0.17, 0.84); friendAt(put, p, s, -36, go > 0.5 ? { head: b.near * -6 + (!b.there && b.u > 0.75 ? -10 : b.there && b.u < 0.15 ? 14 : 0), lean: b.there && b.u < 0.15 ? 7 : !b.there && b.u > 0.75 ? -4 : 0, hop: !b.there && b.u > 0.8 ? 2 : 0 } : {}); put('ball', ballLook(b.x, b.y, b.u, 0.85, s * (b.there ? 260 : -260)), go); put('ballShade', `translate(${b.x.toFixed(1)} 113) scale(${(0.85 - arc(b.u) * 0.45).toFixed(2)})`, go * (1 - arc(b.u) * 0.7)); put('heart', at(0, 0, 0), 0); } },
  { name: 'car', ms: 8600, wide: true, go: (p, s) => [driveX(p), sin(s * 31) * 0.35 * (1 + abs(driveSpeed(p))) - 3, 0, 1], pose: (t, p, s) => { const v = driveSpeed(p), pull = (driveSpeed(min(1, p + 0.03)) - driveSpeed(max(0, p - 0.03))) * 5; t.fx = driveTurn(p) * -0.9; t.lean = max(-9, min(9, -pull)); t.hr = max(-10, min(10, pull * 1.3)); t.el = v * 9 + sin(s * 27) * 2.5 * abs(v); t.er = v * 9 + sin(s * 24) * 2.5 * abs(v); t.smile = 1; t.tongue = min(1, abs(v)); t.tail = 8; t.pl = 11 + sin(s * 3) * 2; t.pr = 11 - sin(s * 3) * 2; if (s < 0.5) t.brow = 1; },
    things: (put, p, s) => { const x = driveX(p), turn = driveTurn(p), v = driveSpeed(p), pull = (driveSpeed(min(1, p + 0.03)) - driveSpeed(max(0, p - 0.03))) * 1.6; put('car', `translate(${(60 + x).toFixed(1)} 113) scale(${(abs(turn) < 0.16 ? 0.16 : turn).toFixed(2)} 1)`, soft(p, 14)); put('hull', `translate(0 ${(sin(s * 31) * 0.35 * (1 + abs(v))).toFixed(2)}) rotate(${max(-3.5, min(3.5, pull * (turn > 0 ? 1 : -1))).toFixed(2)} 0 -10)`);
      for (const [w, wx] of [['wheelA', -29], ['wheelB', 29]] as const) put(w, `translate(${wx} -9) rotate(${(x * (turn > 0 ? 1 : -1) * 5.73).toFixed(0)})`);
      for (let i = 0; i < 3; i++) { const k = (s * 1.5 + i / 3) % 1; put(`smoke${i}`, at(53 + k * 20, -9 - k * 11, 0.35 + k * 0.9), (1 - k) * 0.6 * min(1, abs(v) + 0.25)); } } },
  { name: 'badminton', ms: 9800, wide: true, pose: (t, p, s) => { const go = p > 0.17 && p < 0.84, b = shuttle(s), h = b.away ? b.u * RALLY : (b.u - 1) * RALLY; t.fx = -0.85; t.smile = 1; t.brow = 1; t.pl = 19; t.tail = sin(s * 9) * 11; if (!go) return; t.fy = max(-1, (b.y - 52) / 45); t.hr = -4 + (b.x + 10) / 14; if (h > -0.3 && h < -0.08) { t.lean = 5; t.sq = 0.08; t.pl = 24; } else if (h >= -0.08 && h < 0.2) { t.y = -9; t.lean = -8; t.pl = 30; t.sq = -0.05; } },
    things: (put, p, s) => { const go = on(p, 0.17, 0.84), b = shuttle(s), mine = b.away ? b.u * RALLY : (b.u - 1) * RALLY, theirs = b.away ? (b.u - 1) * RALLY : b.u * RALLY, a = go > 0.5 ? swing(mine) : 0, c = go > 0.5 ? swing(theirs) : 0, leap = mine >= -0.08 && mine < 0.24 ? -9 * hump((mine + 0.08) / 0.32) : 0;
      friendAt(put, p, s, -66, go > 0.5 ? { hop: theirs > -0.1 && theirs < 0.24 ? 10 * hump((theirs + 0.1) / 0.34) : 0, lean: theirs > -0.3 && theirs < -0.1 ? -6 : theirs >= -0.1 && theirs < 0.2 ? 8 : 0, head: max(-12, min(12, -b.y / 6 + 3)) } : {});
      put('racketA', `translate(43 ${(80 + leap).toFixed(1)}) rotate(${(-24 - a).toFixed(1)})`, soft(p, 12)); put('racketB', `translate(12 -18) rotate(${(24 + c).toFixed(1)}) scale(0.86)`, 1); put('birdie', at(b.x, b.y, 1, b.turn), go); } },
  { name: 'tug', ms: 8200, wide: true, go: (p, s) => [p > 0.2 && p < 0.82 ? tugAt(s) : 0, 0, 0, 1], pose: (t, p, s) => { const go = p > 0.2 && p < 0.82; t.fx = -0.8; t.tail = wag(s); if (go) { const pull = cos(s * 1.5); t.lean = 5 + pull * 4; t.hr = 7 + pull * 5 + sin(s * 11) * 1.5; t.hy = 5; t.lid = pull > 0.2 ? 0.4 : 1; t.brow = 0; t.mouth = 0.22; t.sq = 0.06; t.pl = pull > 0 ? 0 : 3; t.pr = pull > 0 ? 4 : 0; t.el = -8; t.er = -8; } else { t.smile = 1; t.tongue = p > 0.82 ? 1 : 0; } },
    things: (put, p, s) => { const go = on(p, 0.19, 0.82), pull = go > 0.5 ? tugAt(s) : 0; friendAt(put, p, s, -34 + pull, go > 0.5 ? { lean: -9 + cos(s * 1.5) * 4, head: -9 + sin(s * 11) * 2 } : {}); put('tug', `translate(${(pull + 1).toFixed(1)} ${(73 + sin(s * 23) * 0.5).toFixed(1)}) rotate(${(sin(s * 1.5) * 1.5).toFixed(1)})`, go); } },
  { name: 'swim', ms: 9000, wide: true, go: (p, s) => [swimX(p), 9 * soft(p, 7) + sin(s * 2.4) * 2.2, sin(s * 2.4 + 0.7) * 2.5, 1], pose: (t, p, s) => { const d = cos(p * PI * 2) > 0 ? -1 : 1, k = s * 7.5; t.fx = d * 0.85; t.fy = -0.45; t.hr = d * 4 + sin(s * 2.4) * 3; t.pl = 13 + sin(k) * 15; t.pr = 13 - sin(k) * 15; t.smile = 1; t.el = 6 + sin(s * 2.4) * 5; t.er = -6 + sin(s * 2.4) * 5; t.tail = sin(s * 6) * 16; t.tongue = s % 3 < 1.2 ? 0.8 : 0; if (s % 2.4 < 0.14) t.lid = 0; },
    things: (put, p, s) => { const x = swimX(p), k = soft(p, 8); put('water', `translate(52 ${(118 - 26 * k).toFixed(1)}) scale(${(0.6 + 0.4 * k).toFixed(2)} ${k.toFixed(2)})`, k); put('waveA', `translate(${(-(s * 13) % 24).toFixed(1)} ${(sin(s * 2.4) * 1.2).toFixed(1)})`); put('waveB', `translate(${((s * 9) % 24 - 24).toFixed(1)} ${(sin(s * 2.4 + 2) * 1.2).toFixed(1)})`); put('ripple', `translate(${(x + 60).toFixed(1)} ${(118 - 24 * k).toFixed(1)}) scale(${(1 + sin(s * 7.5) * 0.06).toFixed(2)} 1)`, k);
      for (let i = 0; i < 4; i++) { const u = (s * 2.2 + i / 4) % 1, side = i % 2 ? 1 : -1; put(`splash${i}`, at(60 + x + side * (17 + u * 17), 93 - arc(u) * 15, 1 - u * 0.5), k * (u < 0.9 ? 0.95 : 0)); } put('duck', at(-14 + sin(s * 0.8) * 4, 92 + sin(s * 2.4 + 1.6) * 2, k, sin(s * 2.4 + 2.2) * 7), k); } },
  { name: 'butterfly', ms: 7500, pose: (t, p, s) => { const b = flyAt(p, s); t.fx = (b.x - 60) / 50; t.fy = b.k > 0.5 ? 0.3 : (b.y - 50) / 45; t.hr = t.fx * 9; t.perk = 0.8; t.brow = 1; t.wide = b.k; if (b.k < 0.2 && s % 1.5 < 0.35) t.pr = 24; if (p > 0.83 && p < 0.88) { t.lid = 0; t.sq = 0.12; t.hy = 6; t.mouth = 0.8; } },
    things: (put, p, s) => { const b = flyAt(p, s); put('fly', at(b.x, b.y, 1, sin(s * 2) * 14), soft(p)); put('wings', `scale(${(0.25 + 0.75 * abs(cos(s * (b.k > 0.8 ? 5 : 17)))).toFixed(2)} 1)`); } },
  { name: 'bone', ms: 5500, pose: (t, _p, s) => { t.pl = 17; t.pr = 17; t.fy = 0.7; t.hy = 3 + sin(s * 9) * 1.5; t.hr = sin(s * 2.4) * 8; t.mouth = 0.25 + 0.2 * sin(s * 9); t.smile = 1; t.lid = s % 2 < 0.9 ? 0 : 1; t.tail = wag(s) * 0.7; },
    things: (put, p, s) => put('bone', at(60 + sin(s * 2.4), 77 + sin(s * 9) * 1.2, soft(p), sin(s * 2.4) * 10)) },
  { name: 'tail', ms: 4600, go: p => { const k = ease(p / 0.72); return [sin(k * PI * 6) * 5, -abs(sin(k * PI * 6)) * 7, 0, cos(k * PI * 6)]; }, pose: (t, p, s) => { t.tail = p < 0.72 ? 24 : 4; t.smile = 1; t.tongue = p < 0.72 ? 0.6 : 1; if (p > 0.72) { t.hr = sin(s * 9) * 10 * (1 - p) * 3.5; t.lid = 0.45; } }, things: (put, p, s) => { const k = p > 0.74 ? soft((p - 0.74) / 0.26, 5) : 0; put('stars', at(60, 14, 1), k); put('star1', at(cos(s * 6) * 30, sin(s * 6) * 7)); put('star2', at(cos(s * 6 + 2.1) * 30, sin(s * 6 + 2.1) * 7)); put('star3', at(cos(s * 6 + 4.2) * 30, sin(s * 6 + 4.2) * 7)); } },
  { name: 'bubbles', ms: 7000, pose: (t, p, s) => { t.fx = sin(s * 1.3) * 0.8; t.fy = -0.7; t.brow = 1; t.smile = 1; t.tail = wag(s) * 0.5; if (s % 1.6 < 0.4) t.pl = 26; else if (s % 1.6 > 0.8 && s % 1.6 < 1.2) t.pr = 26; },
    things: (put, p, s) => { for (let i = 0; i < 5; i++) { const k = (s * 0.32 + i * 0.21) % 1, pop = k > 0.9 ? 1 + (k - 0.9) * 7 : 1; put(`bubble${i}`, at(8 + i * 26 + sin(s * 2 + i * 2) * 6, 104 - k * 118, (0.55 + (i % 3) * 0.25) * min(1, k * 6) * pop), (k > 0.9 ? (1 - k) * 10 : 1) * soft(p)); } } },
  { name: 'dance', ms: 6500, pose: (t, _p, s) => { const b = beat(s), side = sin(s * 6.5) > 0 ? 1 : -1; t.y = -5 * b; t.sq = 0.06 * (1 - b); t.lean = side * 5; t.hr = side * 10; t.pl = side < 0 ? 17 : 0; t.pr = side > 0 ? 17 : 0; t.lid = 0; t.smile = 1; t.tail = wag(s); },
    things: (put, p, s) => { put('phones', '', soft(p)); for (let i = 0; i < 3; i++) { const k = (s * 0.55 + i / 3) % 1; put(`note${i}`, at((i % 2 ? 4 : 104) + sin(s * 3 + i) * 5, 52 - k * 56, 0.95, sin(s * 4 + i) * 14), hump(k) * soft(p)); } } },
  { name: 'glasses', ms: 5500, pose: (t, p, s) => { t.hr = p > 0.15 ? -7 + sin(s * 3.2) * 3 : 0; t.smile = 1; t.fx = p > 0.55 ? 0.7 : -0.5; if (p < 0.16) t.fy = -0.8; t.hy = p > 0.3 && s % 1 < 0.25 ? 3 : 0; t.tail = sin(s * 6) * 8; },
    things: (put, p) => { const k = ease(p * 7) * (1 - ease((p - 0.88) / 0.12)); put('shades', `translate(0 ${(-46 * (1 - k)).toFixed(1)})`, k); const g = (p - 0.32) / 0.14; put('glint', at(82, 40, hump(g) * 1.2, g * 120), g > 0 && g < 1 ? 1 : 0); } },
  { name: 'frisbee', ms: 5200, wide: true, go: p => [0, p > 0.26 && p < 0.52 ? -26 * hump((p - 0.26) / 0.26) : 0, 0, 1], pose: (t, p, s) => { const fly = p < 0.4; t.fx = fly ? -0.9 + p * 2 : 0; t.fy = fly ? -0.5 : 0; t.brow = 1; t.perk = fly ? 1 : 0; if (p < 0.26) t.sq = 0.07; if (p > 0.26 && p < 0.5) { t.pl = t.pr = 16; } if (!fly) { t.smile = 1; t.tail = wag(s); t.hr = sin(s * 5) * 7; } },
    things: (put, p, s) => { const k = min(1, p / 0.39), jump = p > 0.26 && p < 0.52 ? -26 * hump((p - 0.26) / 0.26) : 0; put('disc', at(-95 + 155 * k, k < 1 ? 40 - sin(PI * k) * 34 * (1 - k * 0.6) : 67 + jump, 1, k < 1 ? -8 : sin(s * 5) * 7), min(1, (1 - p) * 10)); } },
  { name: 'rope', ms: 6000, go: (_p, s) => [0, -13 * max(0, ropeAt(s)) ** 1.5, 0, 1], pose: (t, _p, s) => { t.pl = t.pr = 12 + 3 * ropeAt(s); t.smile = 1; t.tongue = 0.6; t.el = -9 * ropeAt(s); t.er = 9 * ropeAt(s); t.sq = ropeAt(s) < -0.5 ? 0.06 : -0.04; t.tail = 8; },
    things: (put, p, s) => { const c = ropeAt(s); put('rope', `translate(60 78) scale(1 ${(c > 0 ? c : c * 2.3).toFixed(2)})`, soft(p)); } },
  { name: 'rain', ms: 7000, pose: (t, p, s) => { t.fy = p < 0.25 ? -1 : -0.2; t.fx = sin(s * 1.4) * 0.6; t.brow = 1; t.hr = sin(s * 2) * 6; if (p > 0.25) { t.smile = 1; t.tail = wag(s) * 0.6; t.pr = s % 1.4 < 0.4 ? 18 : 0; } else { t.el = -12; t.er = 12; } },
    things: (put, p, s) => { put('cloud', at(60 + sin(s) * 5, -48, soft(p))); put('brolly', at(60, 14, ease((p - 0.2) * 9) * soft(p)), p > 0.2 ? 1 : 0); for (let i = 0; i < 6; i++) { const k = (s * 1.3 + i * 0.37) % 1, y = -34 + k * 146; put(`drop${i}`, at(10 + i * 20, y), (p > 0.24 && i > 0 && i < 5 && y > -22 ? 0 : 1) * soft(p, 6)); } } },
  { name: 'balloons', ms: 8000, go: (p, s) => [sin(s * 1.5) * 5 * soft(p, 4), floatY(p), sin(s * 1.5) * 4 * soft(p, 4), 1], pose: (t, p, s) => { t.fx = sin(s * 1.1) * 0.8; t.fy = p > 0.25 && p < 0.7 ? 0.7 : -0.8; t.brow = 1; t.wide = p < 0.3 ? 0.8 : 0; t.smile = 1; t.pl = 6 + sin(s * 5) * 5; t.pr = 6 - sin(s * 5) * 5; t.tail = wag(s) * 0.7; },
    things: (put, p, s) => put('balloons', `translate(${(sin(s * 1.5) * 5 * soft(p, 4)).toFixed(1)} ${floatY(p).toFixed(1)}) rotate(${(sin(s * 1.5 + 0.5) * 5).toFixed(1)} 60 70)`, soft(p, 9)) },
];

const in_ = (names: string) => ({ 'data-s': names, display: 'none', pointerEvents: 'none' as const });
const Racket = ({ c }: { c: string }) => <><path d="M0 4 V-15" stroke="#33333d" strokeWidth="3.6" strokeLinecap="round" /><path d="M0 -15 V-23" stroke="#c9ccd6" strokeWidth="2" /><ellipse cy="-35" rx="9.5" ry="12.5" fill="#fff" fillOpacity="0.55" stroke={c} strokeWidth="2.6" /><path d="M-5 -44 V-26 M0 -47 V-23 M5 -44 V-26 M-8 -40 H8 M-9 -35 H9 M-8 -30 H8" stroke="#aab0bd" strokeWidth="0.8" /></>;
const WAVE = `M-120 0 q6 -5 12 0${' t12 0'.repeat(21)}`;
const ACCENT = 'rgb(var(--ac-600))';

/** behind the dog */
export const BackThings = () => (
  <g {...in_('balloons')}><g data-p="balloons">
    <path d="M60 78 C50 40 40 20 34 -8 M60 78 C60 40 61 10 60 -22 M60 78 C70 40 80 20 86 -8" fill="none" stroke="#9a9aa5" strokeWidth="1.4" />
    {[[34, -22, '#ef5a6f'], [86, -22, '#4aa3e8'], [60, -38, '#ffc93d']].map(([x, y, c]) => <g key={c}><ellipse cx={x} cy={y} rx="14" ry="17" fill={c as string} /><path d={`M${Number(x) - 7} ${Number(y) - 7} q2 -5 6 -6`} fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity="0.7" /></g>)}
  </g></g>
);

/** on his head, moves with it */
export const HeadThings = () => (<>
  <g {...in_('dance')}><g data-p="phones"><path d="M26 47 C24 4 96 4 94 47" fill="none" stroke="#2c2c34" strokeWidth="5.5" strokeLinecap="round" /><rect x="18" y="40" width="14" height="23" rx="6.5" fill={ACCENT} /><rect x="88" y="40" width="14" height="23" rx="6.5" fill={ACCENT} /></g></g>
  <g {...in_('glasses')}><g data-p="shades"><path d="M27 43 L33 41 M87 41 L93 43 M56 43 Q60 40 64 43" fill="none" stroke="#17171c" strokeWidth="3.2" strokeLinecap="round" /><path d="M31 39 H57 V46 C57 54 51 57 45 57 C37 57 31 53 31 45Z M63 39 H89 V45 C89 53 83 57 75 57 C69 57 63 54 63 46Z" fill="#17171c" /><path d="M36 43 l5 0 M68 43 l5 0" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity="0.55" /></g><path data-p="glint" d="M0 -8 L1.8 -1.8 L8 0 L1.8 1.8 L0 8 L-1.8 1.8 L-8 0 L-1.8 -1.8Z" fill="#fff" stroke="#ffd257" strokeWidth="0.8" /></g>
  <g {...in_('rain')}><g data-p="brolly"><path d="M0 0 V-14" stroke="#6b4a2f" strokeWidth="3" strokeLinecap="round" /><path d="M-52 -10 C-46 -46 46 -46 52 -10 Q43 -17 34.5 -10 Q26 -17 17.3 -10 Q8.5 -17 0 -10 Q-8.5 -17 -17.3 -10 Q-26 -17 -34.5 -10 Q-43 -17 -52 -10Z" fill={ACCENT} /><path d="M-17.3 -10 C-15 -26 -7 -36 0 -37 C7 -36 15 -26 17.3 -10 Q8.5 -17 0 -10 Q-8.5 -17 -17.3 -10Z" fill="#fff" opacity="0.3" /><circle cy="-38" r="2.4" fill="#6b4a2f" /></g></g>
</>);

/** before the dog */
export const FrontThings = () => (<>
  <g {...in_('friend pass badminton tug')}>
    <g data-p="friend">
      <g data-p="friendShade"><ellipse rx="20" ry="3" fill="#000" opacity="0.12" /></g>
      <g data-p="friendTail"><path d="M-13 -11 C-25 -12 -29 -21 -25 -30" fill="none" stroke="#8d95a3" strokeWidth="7.5" strokeLinecap="round" /></g>
      <path d="M0 -36 C-13 -36 -17 -18 -16 -6 C-15 1 15 1 16 -6 C17 -18 13 -36 0 -36Z" fill="#a9b0bd" /><path d="M0 -32 C-8 -31 -9 -18 -8 -10 C-7 -4 7 -4 8 -10 C9 -18 8 -31 0 -32Z" fill="#fff" />
      <g data-p="friendPawL"><path d="M-9 -12 V-4" stroke="#98a0ae" strokeWidth="8" strokeLinecap="round" /><ellipse cx="-9" cy="-2.5" rx="6.5" ry="4" fill="#fff" /></g><g data-p="friendPawR"><path d="M9 -12 V-4" stroke="#98a0ae" strokeWidth="8" strokeLinecap="round" /><ellipse cx="9" cy="-2.5" rx="6.5" ry="4" fill="#fff" /></g>
      <g data-p="friendHead">
        <path d="M-19 -55 C-29 -58 -31 -42 -25 -33 C-20 -34 -17 -42 -16 -48Z M19 -55 C29 -58 31 -42 25 -33 C20 -34 17 -42 16 -48Z" fill="#6f7786" />
        <path d="M0 -67 C-15 -67 -22 -57 -22 -46 C-22 -34 -11 -29 0 -29 C11 -29 22 -34 22 -46 C22 -57 15 -67 0 -67Z" fill="#a9b0bd" />
        <path d="M0 -62 C-3 -54 -4 -50 -9 -46 C-15 -43 -15 -30 0 -30 C15 -30 15 -43 9 -46 C4 -50 3 -54 0 -62Z" fill="#fff" />
        <circle cx="-10.5" cy="-49" r="3.6" fill="#1d1d26" /><circle cx="10.5" cy="-49" r="3.6" fill="#1d1d26" /><circle cx="-11.6" cy="-50.4" r="1.2" fill="#fff" /><circle cx="9.4" cy="-50.4" r="1.2" fill="#fff" />
        <ellipse cy="-42.5" rx="4" ry="2.8" fill="#23232c" /><path d="M-6 -37.5 Q-3 -34.5 0 -38 Q3 -34.5 6 -37.5" fill="none" stroke="#3b3b46" strokeWidth="1.6" strokeLinecap="round" /><path d="M-2.8 -35.8 h5.6 v2.6 a2.8 2.8 0 0 1 -5.6 0Z" fill="#f0828a" />
      </g>
      <path d="M-11 -28.5 Q0 -23 11 -28.5" fill="none" stroke="#ef5a6f" strokeWidth="3.6" strokeLinecap="round" /><circle cy="-24" r="2.6" fill="#ffd257" />
      <g {...in_('badminton')}><g data-p="racketB"><Racket c="#ef5a6f" /></g></g>
    </g>
    <g data-p="heart" opacity="0"><path d="M0 0 C-4 -7 -13 -3 -10 4 C-8 8 -3 11 0 14 C3 11 8 8 10 4 C13 -3 4 -7 0 0Z" fill="#ef5a6f" /></g>
  </g>
  <g {...in_('ball header pass')}><g data-p="ballShade"><ellipse rx="10" ry="2.2" fill="#000" opacity="0.18" /></g><g data-p="ball"><circle r="10" fill="#ef5a4c" /><path d="M-9.6 -2.6 Q0 3 9.6 -2.6 M-7.4 6.6 Q0 -0.6 7.4 6.6" fill="none" stroke="#fff" strokeWidth="2.6" /><circle cx="-3.4" cy="-4.8" r="2" fill="#fff" opacity="0.7" /></g></g>
  <g {...in_('car')}><g data-p="car">
    <ellipse cy="1" rx="50" ry="3.5" fill="#000" opacity="0.13" />
    {[0, 1, 2].map(i => <circle key={i} data-p={`smoke${i}`} r="6" fill="#b4b7c2" />)}
    <g data-p="hull"><path d="M-50 -10 C-52 -25 -42 -30 -28 -31 H34 C46 -31 51 -24 50 -10 C50 -6 48 -5 45 -5 H-45 C-48 -5 -50 -6 -50 -10Z" fill={ACCENT} /><path d="M-44 -20 H46" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity="0.45" />
    <circle cx="-45.5" cy="-18" r="4" fill="#ffe28a" /><rect x="46" y="-21" width="4" height="7" rx="2" fill="#e5484d" /><path d="M-30 -31 L-37 -45" stroke="#cfe6fa" strokeWidth="3.4" strokeLinecap="round" /></g>
    {['wheelA', 'wheelB'].map(w => <g key={w} data-p={w}><circle r="10" fill="#26262e" /><circle r="4.8" fill="#d9dbe2" /><path d="M0 -4.4 V4.4 M-4.4 0 H4.4" stroke="#8a8d98" strokeWidth="1.6" /></g>)}
  </g></g>
  <g {...in_('badminton')}><g data-p="racketA"><Racket c={ACCENT} /></g><g data-p="birdie"><path d="M-2 -2.4 L-14 -6 V6 L-2 2.4Z" fill="#fff" stroke="#b9bfcc" strokeWidth="1" strokeLinejoin="round" /><path d="M-3 0 H-14 M-8 -4.2 V4.2" stroke="#b9bfcc" strokeWidth="0.8" /><path d="M-2.4 -3 A3 3 0 0 1 -2.4 3Z" fill="#ef5a4c" stroke="#ef5a4c" strokeWidth="1.6" /></g></g>
  <g {...in_('tug')}><g data-p="tug"><path d="M-37 1 Q-6 4 47 -6" fill="none" stroke="#c98f4e" strokeWidth="5.5" strokeLinecap="round" /><path d="M-37 1 Q-6 4 47 -6" fill="none" stroke="#f0cf9d" strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" /><circle cx="-39" cy="1" r="5" fill="#ef5a6f" /><circle cx="50" cy="-7" r="5" fill="#ef5a6f" /></g></g>
  <g {...in_('swim')}><g data-p="water"><clipPath id="dog-pool"><path d="M-88 -8 H88 V16 C88 27 70 30 40 30 H-40 C-70 30 -88 27 -88 16Z" /></clipPath><g clipPath="url(#dog-pool)"><path data-p="waveA" d={`${WAVE} V40 H-120Z`} fill="#4db4ee" opacity="0.55" /><path data-p="waveB" d={`${WAVE} V40 H-120Z`} fill="#2f8fd6" opacity="0.5" transform="translate(0 5)" /><path d="M-60 14 h14 M-10 20 h18 M36 12 h16" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity="0.5" /></g></g>
    <g data-p="ripple"><path d="M-31 1 Q-24 6 -13 6 M31 1 Q24 6 13 6 M-41 5 Q-30 13 -14 13 M41 5 Q30 13 14 13" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity="0.85" /></g>
    {[0, 1, 2, 3].map(i => <path key={i} data-p={`splash${i}`} d="M0 -4.4 C2.6 0 3 3.6 0 3.6 C-3 3.6 -2.6 0 0 -4.4Z" fill="#7fd0fa" />)}
    <g data-p="duck"><path d="M-13 -3 C-12 6 11 6 12 -4 C8 -2 5 -4 3 -7 H-3 C-6 -3 -10 -2 -13 -3Z" fill="#ffd02e" /><circle cx="-3" cy="-12" r="6.5" fill="#ffd02e" /><path d="M-9 -12 L-14.5 -10.5 L-9 -9Z" fill="#f28a2e" /><circle cx="-5" cy="-13.5" r="1.2" fill="#23232c" /></g></g>
  <g {...in_('butterfly')}><g data-p="fly"><g data-p="wings"><path d="M0 -1 C-4 -13 -17 -12 -14 -2 C-12 4 -4 3 0 1 C-6 3 -11 9 -6 12 C-2 13 0 6 0 3 C0 6 2 13 6 12 C11 9 6 3 0 1 C4 3 12 4 14 -2 C17 -12 4 -13 0 -1Z" fill="#7c6cf0" /><circle cx="-8.5" cy="-4.5" r="2.4" fill="#ffd257" /><circle cx="8.5" cy="-4.5" r="2.4" fill="#ffd257" /></g><path d="M0 -4 V7 M0 -4 L-3 -9 M0 -4 L3 -9" stroke="#33303f" strokeWidth="1.8" strokeLinecap="round" fill="none" /></g></g>
  <g {...in_('bone')}><g data-p="bone"><path d="M-17 -3.4 C-20 -9 -28 -6 -25 0 C-28 6 -20 9 -17 3.4 H17 C20 9 28 6 25 0 C28 -6 20 -9 17 -3.4Z" fill="#fffaf0" stroke="#d9c7a6" strokeWidth="1.4" /></g></g>
  <g {...in_('tail')}><g data-p="stars">{[1, 2, 3].map(i => <path key={i} data-p={`star${i}`} d="M0 -6 L1.8 -1.9 L6 -1.5 L2.8 1.3 L3.8 5.6 L0 3.3 L-3.8 5.6 L-2.8 1.3 L-6 -1.5 L-1.8 -1.9Z" fill="#ffc93d" stroke="#dba022" strokeWidth="0.6" />)}</g></g>
  <g {...in_('bubbles')}>{[0, 1, 2, 3, 4].map(i => <g key={i} data-p={`bubble${i}`}><circle r="11" fill="#bfe6ff" fillOpacity="0.4" stroke="#6bb8ea" strokeWidth="1.5" /><path d="M-6 -3 Q-5 -7 -1 -7.5" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" /></g>)}</g>
  <g {...in_('dance')}>{[0, 1, 2].map(i => <g key={i} data-p={`note${i}`}><path d="M-3 7 V-8 L7 -10 V5" fill="none" stroke={ACCENT} strokeWidth="2.6" strokeLinejoin="round" /><ellipse cx="-6" cy="7" rx="3.8" ry="3" fill={ACCENT} /><ellipse cx="4" cy="5" rx="3.8" ry="3" fill={ACCENT} /></g>)}</g>
  <g {...in_('frisbee')}><g data-p="disc"><ellipse rx="18" ry="5.5" fill="#35b889" /><ellipse cy="-1.4" rx="11" ry="2.6" fill="#8fe3c4" /></g></g>
  <g {...in_('rope')}><path data-p="rope" d="M-42 0 C-38 46 38 46 42 0" fill="none" stroke="#e5484d" strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></g>
  <g {...in_('rain')}>{[0, 1, 2, 3, 4, 5].map(i => <path key={i} data-p={`drop${i}`} d="M0 -5 C3 0 3.4 4 0 4 C-3.4 4 -3 0 0 -5Z" fill="#59aee6" />)}<g data-p="cloud"><path d="M-30 12 C-46 12 -46 -7 -31 -7 C-29 -22 -7 -24 -1 -13 C8 -21 27 -16 26 -4 C42 -4 42 12 28 12Z" fill="#b9c3d1" /></g></g>
</>);
