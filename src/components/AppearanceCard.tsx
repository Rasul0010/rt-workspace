import { useState } from 'react';
import { Check, Palette } from 'lucide-react';
import { SITE_FONTS, getSiteFont, applySiteFont } from '../lib/siteFont';
import { COLORS, CORNERS, THEMES, WALLS, getLook, saveLook, themeOf, type Look } from '../lib/theme';

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(' ');

/** Настройки → Оформление: 6 ready themes, plus colour, wallpaper and corners one by one. */
export default function AppearanceCard() {
  const [look, setLook] = useState<Look>(getLook);
  const current = themeOf(look);
  const set = (l: Look) => { setLook(l); saveLook(l); };
  const [font, setFont] = useState<string>(getSiteFont);
  const pickFont = (name: string) => { setFont(name); applySiteFont(name); };

  // A wallpaper preview painted with a given accent colour (the real one uses CSS variables).
  const wallStyle = (wallId: string, colorId: string): React.CSSProperties => {
    const w = WALLS.find(x => x.id === wallId)!;
    const c = COLORS.find(x => x.id === colorId)!;
    const vars: Record<string, string> = {};
    [50, 100, 200, 300, 400].forEach((s, i) => { vars[`--ac-${s}`] = rgb(c.shades[i]); });
    return { ...vars, backgroundColor: '#f5f5f7', backgroundImage: w.image, backgroundSize: w.size === 'auto' ? 'cover' : w.size } as React.CSSProperties;
  };

  return (
    <div className="mt-6 overflow-hidden rounded-[18px] bg-white px-4 py-4 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
      <div className="flex items-center gap-3.5">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-600 text-white"><Palette size={16} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-medium text-zinc-900">Оформление</p>
          <p className="text-[12.5px] text-zinc-500">Цвет, обои, шрифт и форма — сохраняется на этом устройстве</p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-6">
        {THEMES.map(t => {
          const c = COLORS.find(x => x.id === t.look.color)!;
          const r = CORNERS.find(x => x.id === t.look.corners)!.r[3];
          const on = current === t.id;
          return (
            <button key={t.id} onClick={() => set(t.look)} className="group text-center">
              <div className={`relative h-[68px] overflow-hidden border transition-all ${on ? 'border-transparent ring-2 ring-offset-2' : 'border-zinc-200 group-hover:border-zinc-300'}`}
                style={{ ...wallStyle(t.look.wall, t.look.color), borderRadius: r, ['--tw-ring-color' as string]: c.shades[6] }}>
                <div className="absolute left-2 right-2 top-2 h-3 bg-white/90 shadow-sm" style={{ borderRadius: Math.max(3, r / 3) }} />
                <div className="absolute bottom-2 left-2 h-4 w-9 shadow-sm" style={{ background: c.shades[6], borderRadius: Math.max(3, r / 2) }} />
                <div className="absolute bottom-2 right-2 h-4 w-6 bg-white/90 shadow-sm" style={{ borderRadius: Math.max(3, r / 2) }} />
                {on && <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full text-white" style={{ background: c.shades[6] }}><Check size={11} strokeWidth={3} /></span>}
              </div>
              <p className={`mt-1.5 truncate text-[12px] ${on ? 'font-medium text-zinc-900' : 'text-zinc-500'}`}>{t.label}</p>
            </button>
          );
        })}
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-4">
        <Row label="Цвет">
          {COLORS.map(c => (
            <button key={c.id} onClick={() => set({ ...look, color: c.id })} title={c.label}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-transform hover:scale-110 ${look.color === c.id ? 'ring-2 ring-offset-2' : ''}`}
              style={{ background: c.shades[6], ['--tw-ring-color' as string]: c.shades[6] }}>
              {look.color === c.id && <Check size={14} strokeWidth={3} className="text-white" />}
            </button>
          ))}
        </Row>
        <Row label="Обои">
          {WALLS.map(w => (
            <button key={w.id} onClick={() => set({ ...look, wall: w.id })} title={w.label} className="text-center">
              <div className={`h-10 w-14 rounded-lg border ${look.wall === w.id ? 'border-transparent ring-2 ring-accent-600 ring-offset-2' : 'border-zinc-200 hover:border-zinc-300'}`}
                style={wallStyle(w.id, look.color)} />
              <p className={`mt-1 text-[11px] ${look.wall === w.id ? 'font-medium text-zinc-900' : 'text-zinc-500'}`}>{w.label}</p>
            </button>
          ))}
        </Row>
        <Row label="Шрифт">
          <select value={font} onChange={e => pickFont(e.target.value)}
            className="h-9 min-w-[220px] rounded-xl border border-zinc-200 bg-white px-3 text-[13.5px] text-zinc-900 outline-none focus:border-accent-500">
            {SITE_FONTS.map(f => <option key={f.name} value={f.name}>{f.label}</option>)}
          </select>
          <span className="text-[12px] text-zinc-400">{SITE_FONTS.length} вариантов</span>
        </Row>
        <Row label="Углы">
          <div className="flex rounded-full bg-zinc-100 p-0.5">
            {CORNERS.map(c => (
              <button key={c.id} onClick={() => set({ ...look, corners: c.id })}
                className={`rounded-full px-3.5 py-1.5 text-[12.5px] transition-colors ${look.corners === c.id ? 'bg-white font-medium text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-800'}`}>
                {c.label}
              </button>
            ))}
          </div>
        </Row>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <p className="w-[72px] flex-shrink-0 pt-1.5 text-[12.5px] text-zinc-500">{label}</p>
      <div className="flex flex-1 flex-wrap items-center gap-2.5">{children}</div>
    </div>
  );
}
