import { useEffect, useState } from 'react';
import { plain } from './Logo';

// The logo of KAIDO, drawn from the owner's files: the mark (a road) and the five letters. Coordinates are those of his 1080 × 1080 picture.
const HALVES = ['M273 464V615H210Z', 'M283 464V615H345.5Z'];
const LETTERS = [
  'M386 496.5H402V582.5H386ZM460 496.5H484.5L434 539.5L484.5 582.5H460L409 539.5Z',
  'M494.5 582.5L540 496.5H557.5L603 582.5H585L548.7 513.5L512.5 582.5Z',
  'M616 496.5H632V582.5H616Z',
  'M654.5 496.5H702A43 43 0 0 1 702 582.5H654.5ZM670.5 512.5V566.5H702A27 27 0 0 0 702 512.5Z',
  'M802.5 496.5H827A43 43 0 0 1 827 582.5H802.5A43 43 0 0 1 802.5 496.5ZM802.5 512.5A27 27 0 0 0 802.5 566.5H827A27 27 0 0 0 827 512.5Z',
];

/** The mark alone. It takes the colour of the text around it. */
export function KaidoMark({ className }: { className?: string }) {
  return <svg viewBox="210 464 135.5 151" role="img" aria-label="KAIDO" fill="currentColor" className={className}>{HALVES.map(d => <path key={d} d={d} />)}</svg>;
}

/** The mark with the name; the mark stands on the same line as the letters (in his picture it hangs a little lower). `moving`: it appears as in the owner's film (index.css, «kaido-»). */
export function KaidoLogo({ className, moving }: { className?: string; moving?: boolean }) {
  return (
    <svg viewBox="210 430 660 219" role="img" aria-label="KAIDO" fill="currentColor" fillRule="evenodd" className={`block overflow-visible ${moving ? 'kaido-moving' : ''} ${className ?? ''}`}>
      <g transform="translate(0 -32.5)"><g className="kaido-mark">{HALVES.map(d => <path key={d} d={d} />)}{moving && <rect x="276.2" y="464" width="3.6" height="151" opacity="0" className="kaido-line" />}</g></g>
      {LETTERS.map((d, i) => <path key={d} d={d} className="kaido-letter" style={moving ? { animationDelay: `${1.95 + i * 0.067}s` } : undefined} />)}
    </svg>
  );
}

const SEEN = 'kaido_seen';
/** Once per start of the app, not after every refresh, not when a notification was tapped, never in the accountant's ACCO. */
function wanted(): boolean {
  if (plain || location.search.length > 1) return false;
  try { return !sessionStorage.getItem(SEEN); } catch { return false; }
}

/** White screen with the logo appearing; the site loads behind it meanwhile. A tap or a key ends it at once. */
export function KaidoIntro() {
  const [stage, setStage] = useState<'on' | 'leaving' | 'off'>(() => wanted() ? 'on' : 'off');
  useEffect(() => {
    if (stage === 'off') return;
    try { sessionStorage.setItem(SEEN, '1'); } catch { /* storage unavailable */ }
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => setStage(stage === 'on' ? 'leaving' : 'off'), stage === 'on' ? (calm ? 700 : 3000) : 350);
    const skip = () => setStage('leaving');
    if (stage === 'on') window.addEventListener('keydown', skip);
    return () => { clearTimeout(t); window.removeEventListener('keydown', skip); };
  }, [stage]);
  if (stage === 'off') return null;
  return (
    <div onPointerDown={() => setStage('leaving')} className="fixed inset-0 z-[10000] flex items-center justify-center bg-white text-[#0e3b2e] transition-opacity duration-300" style={{ opacity: stage === 'leaving' ? 0 : 1, pointerEvents: stage === 'leaving' ? 'none' : undefined }}>
      <KaidoLogo moving className="w-[min(62vw,420px)]" />
    </div>
  );
}
