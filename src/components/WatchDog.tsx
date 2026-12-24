import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, RefreshCw, Volume2, VolumeX, X } from 'lucide-react';
import { supabase, type OrderRequest, type Product, type Proforma, type ProformaItem } from '../lib/supabase';
import DogFace from './DogFace';
import { canSpeak, russianVoice, speak, stopSpeaking, type Phrase } from '../lib/dogVoice';
import { inspect, speechOf, weekOf, type Finding, type Target, type WatchData, type Week } from '../lib/watchdog';

// Watch dog: walks along the bottom of the site, checks orders, requests, products and the
// site itself, and on click shows a short report and tells it aloud. Reads only, never changes anything.

type SiteCheck = { label: string; ok: boolean | null; text: string };
interface Report { at: Date; findings: Finding[]; week: Week; site: SiteCheck[] }

const HIDDEN_KEY = 'rt_dog_hidden';
const POS_KEY = 'rt_dog_pos';
const VOICE_KEY = 'rt_dog_voice';
const EVERY = 60 * 60 * 1000;
const RUNS_URL = 'https://api.github.com/repos/Rasul0010/rt-workspace/actions/runs?per_page=20';

const read = <T,>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback; } catch { return fallback; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ } };

/** Rows of a query; a failed query stops the check (never «всё в порядке» on missing data). */
async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as T[];
}

async function loadData(owner: string): Promise<WatchData> {
  const [orders, requests, newProducts] = await Promise.all([
    rows<Proforma>(supabase.from('proformas').select('*').eq('owner', owner).eq('trashed', false).is('merged_into', null).order('created_at', { ascending: false }).limit(1000)),
    rows<OrderRequest>(supabase.from('requests').select('*').eq('owner', owner).eq('archived', false).limit(1000)),
    rows<Pick<Product, 'id' | 'article' | 'brand'>>(supabase.from('products').select('id, article, brand').order('created_at', { ascending: false }).limit(60)),
  ]);
  const open = orders.filter(p => !(p.confirmed && p.archived)).map(p => p.id);
  const articles = [...new Set(newProducts.map(p => p.article))].filter(Boolean);
  const [items, sameArticle] = await Promise.all([
    open.length ? rows<ProformaItem>(supabase.from('proforma_items').select('*').in('proforma_id', open.slice(0, 150)).limit(1000)) : [],
    articles.length ? rows<Pick<Product, 'id' | 'article' | 'brand'>>(supabase.from('products').select('id, article, brand').in('article', articles).limit(1000)) : [],
  ]);
  return { orders, requests, newProducts, items, sameArticle };
}

async function checkSite(): Promise<SiteCheck[]> {
  const [devices, log, runs] = await Promise.all([
    supabase.from('push_subscriptions').select('device'),
    supabase.from('push_log').select('devices, sent_at').order('sent_at', { ascending: false }).limit(1),
    fetch(RUNS_URL, { signal: AbortSignal.timeout(6000) }).then(r => (r.ok ? r.json() : null)).catch(() => null) as Promise<{ workflow_runs?: { name: string; status: string; conclusion: string | null; created_at: string }[] } | null>,
  ]);
  const n = devices.data?.length ?? 0;
  const missed = (log.data?.[0] as { devices: number } | undefined)?.devices === 0;
  const run = (name: string) => runs?.workflow_runs?.find(r => r.name === name && r.status === 'completed');
  const dm = (v: string) => new Date(v).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  const ofRun = (label: string, name: string): SiteCheck => {
    const r = run(name);
    return r ? { label, ok: r.conclusion === 'success', text: r.conclusion === 'success' ? `в порядке, ${dm(r.created_at)}` : `ошибка ${dm(r.created_at)}` } : { label, ok: null, text: 'не удалось узнать' };
  };
  return [
    { label: 'База данных', ok: true, text: 'отвечает' },
    devices.error ? { label: 'Уведомления', ok: null, text: 'не удалось узнать' }
      : { label: 'Уведомления', ok: n > 0 && !missed, text: !n ? 'не включены ни на одном устройстве' : missed ? 'последнее не дошло' : `включены, устройств: ${n}` },
    ofRun('Публикация сайта', 'Deploy to GitHub Pages'),
    ofRun('Ежедневная проверка базы', 'Supabase keep-alive'),
  ];
}

export default function WatchDog({ owner, onOpen }: { owner: string; onOpen: (t: NonNullable<Target>) => void }) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState<string[]>(() => read<string[]>(HIDDEN_KEY, []));
  const [pos, setPos] = useState(() => read(POS_KEY, { right: 16, bottom: 12 }));
  const drag = useRef<{ x: number; y: number; right: number; bottom: number; moved: boolean } | null>(null);
  const [voice, setVoice] = useState(() => read(VOICE_KEY, true));
  const [talking, setTalking] = useState(false);
  const [reading, setReading] = useState<string | null>(null); // finding being read aloud
  const [voiceNote, setVoiceNote] = useState('');
  const [pet, setPet] = useState(0);
  const tellAfter = useRef(false); // tell the report as soon as the check ends
  const list = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const last = useRef(0);

  const hush = useCallback(() => { stopSpeaking(); setTalking(false); setReading(null); }, []);
  const say = useCallback((phrases: Phrase[]) => {
    setVoiceNote('');
    setReading(null);
    speak(phrases, p => { setTalking(true); setReading(p.id ?? null); }, failedToSpeak => {
      setTalking(false);
      setReading(null);
      if (failedToSpeak) setVoiceNote(russianVoice() ? 'В этом окне голос не работает. Откройте сайт в Chrome, Safari или в приложении RT' : 'На этом устройстве нет русского голоса');
    });
  }, []);
  useEffect(() => {
    if (canSpeak()) speechSynthesis.getVoices(); // the list loads in the background
    const quiet = () => { if (document.visibilityState === 'hidden') hush(); };
    document.addEventListener('visibilitychange', quiet);
    return () => { document.removeEventListener('visibilitychange', quiet); stopSpeaking(); };
  }, [hush]);
  useEffect(() => { if (reading) list.current?.querySelector('[data-reading]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [reading]);

  const check = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const walk = new Promise(r => setTimeout(r, 4000)); // one walk there and back
    try {
      const [data, site] = await Promise.all([loadData(owner), checkSite()]);
      setReport({ at: new Date(), findings: inspect(data), week: weekOf(data), site });
      setFailed(false);
    } catch { setFailed(true); }
    last.current = Date.now();
    await walk;
    running.current = false;
    setBusy(false);
  }, [owner]);

  // First check a little after the start (the page itself loads first), then every hour while the site is open.
  useEffect(() => {
    const first = setTimeout(() => { if (!last.current) void check(); }, 4000);
    const again = () => { if (document.visibilityState === 'visible' && last.current && Date.now() - last.current > EVERY) void check(); };
    const t = setInterval(again, 60 * 1000);
    document.addEventListener('visibilitychange', again);
    return () => { clearTimeout(first); clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [check]);

  const hide = (list: string[]) => { setHidden(list); write(HIDDEN_KEY, list.slice(-500)); };
  const all = report?.findings ?? [];
  const shown = all.filter(f => !hidden.includes(f.id));
  const siteBad = report?.site.filter(s => s.ok === false).length ?? 0;
  const count = shown.length + siteBad;
  const alarm = failed || siteBad > 0 || shown.some(f => f.level === 'urgent');

  const story = (): Phrase[] => failed
    ? [{ text: 'Гав! Не смогла проверить. База не ответила. Проверьте интернет.' }]
    : speechOf(shown, (report?.site ?? []).filter(x => x.ok === false).map(x => `${x.label}: ${x.text}`));
  // The check has just ended and the report is open → tell it.
  useEffect(() => {
    if (busy || !tellAfter.current) return;
    tellAfter.current = false;
    if (open && voice) say(story());
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  function openReport() {
    setOpen(true);
    if (report || failed) { if (voice) say(story()); return; }
    recheck();
  }
  // The first words are said right on the tap: phones allow the voice only after that.
  function recheck() {
    tellAfter.current = true;
    if (voice) say([{ text: 'Гав! Сейчас всё проверю.' }]);
    void check();
  }
  function close() { tellAfter.current = false; setOpen(false); hush(); }
  function toggleVoice() {
    const on = !voice;
    setVoice(on); write(VOICE_KEY, on);
    if (!on) hush(); else if (busy) { tellAfter.current = true; say([{ text: 'Гав!' }]); } else say(story());
  }

  // The dog can be dragged anywhere, so it never covers a needed button.
  const clamp = (p: { right: number; bottom: number }) => ({
    right: Math.min(Math.max(4, p.right), Math.max(4, window.innerWidth - 92)),
    bottom: Math.min(Math.max(4, p.bottom), Math.max(4, window.innerHeight - 92)),
  });
  const at = clamp(pos);
  const walkLeft = at.right < window.innerWidth / 2;

  const groups: [string, Finding[]][] = [['Срочно', shown.filter(f => f.level === 'urgent')], ['Обратить внимание', shown.filter(f => f.level === 'note')]];

  const mood = alarm ? 'alarm' : report && !count ? 'happy' : 'calm';

  return (
    <>
      {!open && <button
        type="button"
        aria-label={`Собачка: отчёт${count ? `, замечаний ${count}` : ''}`}
        title="Отчёт собачки. Её можно перетащить"
        style={{ right: at.right, bottom: at.bottom, touchAction: 'none' }}
        onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY, ...at, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => {
          const s = drag.current;
          if (!s) return;
          if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
          s.moved = true;
          setPos(clamp({ right: s.right - (e.clientX - s.x), bottom: s.bottom - (e.clientY - s.y) }));
        }}
        onPointerUp={() => { if (drag.current?.moved) write(POS_KEY, at); }}
        onPointerCancel={() => { drag.current = null; }}
        onClick={() => { const moved = drag.current?.moved; drag.current = null; if (!moved) openReport(); }}
        className="fixed z-[35] h-[88px] w-[88px] cursor-pointer select-none outline-none focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent-500"
      >
        <span className={`relative block h-full w-full ${busy ? (walkLeft ? 'rt-dog-walk' : 'rt-dog-walk-right') : ''}`}>
          {busy ? <span className="absolute bottom-0 left-1 block h-[66px] w-[80px]"><Dog walking alarm={alarm} /></span> : <DogFace mood={mood} talking={false} busy={false} className="h-full w-full" />}
          {count > 0 && !busy && <span className={`absolute -right-0.5 top-0 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white ring-2 ring-white ${alarm ? 'bg-red-500' : 'bg-amber-500'}`}>{count > 99 ? '99+' : count}</span>}
        </span>
      </button>}

      {open && (
        <div role="dialog" aria-label="Отчёт собачки" className="fixed bottom-3 left-2 right-2 z-[150] flex max-h-[80vh] flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-[0_12px_40px_rgb(0_0_0_/_0.16)] sm:left-auto sm:right-5 sm:w-[400px]">
          <div className="flex items-center gap-1 border-b border-zinc-100 bg-gradient-to-b from-accent-50 to-white py-2 pl-2 pr-3">
            <button type="button" onClick={() => setPet(n => n + 1)} title="Погладить" aria-label="Погладить собачку" className="h-[104px] w-[104px] shrink-0 outline-none focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent-500">
              <DogFace mood={mood} talking={talking} busy={busy} pet={pet} className="h-full w-full" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-zinc-900">
                {failed ? 'Не смогла проверить' : !report ? 'Проверяю…' : count ? `Нашла замечаний: ${count}` : 'Всё в порядке'}
              </p>
              <p className="text-[12px] text-zinc-400">
                {failed ? 'База не ответила. Проверьте интернет и повторите' : busy ? 'Обхожу сайт…' : report ? `Проверено в ${report.at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}
              </p>
              {voiceNote ? <p className="mt-0.5 text-[12px] text-red-500">{voiceNote}</p>
                : voice && !talking && !busy && (report || failed) && canSpeak() && <button onClick={() => say(story())} className="mt-1 text-[12.5px] font-medium text-accent-600">Рассказать ещё раз</button>}
            </div>
            {canSpeak() && <button onClick={toggleVoice} title={voice ? 'Выключить голос' : 'Включить голос'} aria-label={voice ? 'Выключить голос' : 'Включить голос'} className={`flex h-8 w-8 items-center justify-center rounded-full hover:bg-zinc-100 ${voice ? 'text-accent-600' : 'text-zinc-400'}`}>{voice ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>}
            <button onClick={recheck} disabled={busy} title="Проверить ещё раз" className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 disabled:opacity-50"><RefreshCw size={15} className={busy ? 'animate-spin' : ''} /></button>
            <button onClick={close} title="Закрыть" className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100"><X size={15} /></button>
          </div>

          {report && !failed && (
            <div ref={list} className="flex-1 overflow-y-auto pb-2">
              {groups.map(([label, list]) => list.length > 0 && (
                <section key={label}>
                  <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">{label} <span className="font-normal text-zinc-400">{list.length}</span></h3>
                  {list.map(f => (
                    <div key={f.id} data-reading={reading === f.id ? '' : undefined} className={`flex items-center transition-colors ${reading === f.id ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <button onClick={() => { if (f.target) { close(); onOpen(f.target); } }} disabled={!f.target} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-4 text-left disabled:cursor-default">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${f.level === 'urgent' ? 'bg-red-500' : 'bg-amber-400'}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium text-zinc-900">{f.title}</span>
                          <span className="line-clamp-2 text-[12.5px] text-zinc-500">{f.text}</span>
                        </span>
                        {f.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                      </button>
                      <button onClick={() => hide([...hidden, f.id])} title="Больше не показывать" aria-label={`Скрыть: ${f.title}`} className="mx-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600"><X size={13} /></button>
                    </div>
                  ))}
                </section>
              ))}
              {all.length > shown.length && (
                <button onClick={() => hide(hidden.filter(id => !all.some(f => f.id === id)))} className="px-4 py-2 text-[12.5px] font-medium text-accent-600">Вернуть скрытые: {all.length - shown.length}</button>
              )}
              <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">Сайт</h3>
              {report.site.map(s => (
                <p key={s.label} className="flex items-center gap-2.5 px-4 py-1 text-[13px] text-zinc-700">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${s.ok === null ? 'bg-zinc-300' : s.ok ? 'bg-emerald-500' : 'bg-red-500'}`} />{s.label}
                  <span className="ml-auto text-right text-[12.5px] text-zinc-400">{s.text}</span>
                </p>
              ))}
              <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">За 7 дней</h3>
              <p className="px-4 pb-1 text-[13px] text-zinc-700">
                Новых запросов {report.week.requests}, заказов {report.week.orders}. Подтверждено {report.week.confirmed}, оплачено {report.week.paid}, доставлено {report.week.delivered}.
              </p>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Side view for the walk during a check; sitting it looks at you (DogFace). */
function Dog({ walking, alarm }: { walking: boolean; alarm: boolean }) {
  const leg = (x: number, back: boolean, far: boolean) => (
    <g className={walking ? (back ? 'rt-dog-leg-b' : 'rt-dog-leg-a') : ''} style={{ transformOrigin: `${x + 3.5}px 40px` }}>
      <rect x={x} y="37" width="7" height="17" rx="3.5" fill={far ? '#c77f3a' : '#e39a4e'} />
      <rect x={x - 1} y="50" width="8" height="5" rx="2.5" fill={far ? '#eadbc8' : '#fff7ec'} />
    </g>
  );
  return (
    <svg viewBox="0 0 72 60" className="h-full w-full drop-shadow-[0_3px_4px_rgb(0_0_0_/_0.18)]" aria-hidden="true">
      <g className="rt-dog-tail" style={{ transformOrigin: '58px 31px' }}><path d="M57 32 C64 30 68 24 66 16" fill="none" stroke="#e39a4e" strokeWidth="6" strokeLinecap="round" /><circle cx="66" cy="16" r="3" fill="#fff7ec" /></g>
      {leg(29, true, true)}{leg(53, false, true)}
      <rect x="22" y="25" width="39" height="20" rx="10" fill="#e39a4e" />
      <path d="M27 40 Q41 48 56 41 Q54 45 50 45 H32 Q28 45 27 40Z" fill="#fff7ec" />
      {leg(24, false, false)}{leg(48, true, false)}
      <g className={walking ? 'rt-dog-head' : ''} style={{ transformOrigin: '26px 30px' }}>
        <path d={alarm ? 'M27 13 L31 1 L36 15Z' : 'M27 12 L35 5 L36 17Z'} fill="#b96f2e" />
        <circle cx="24" cy="21" r="13" fill="#e39a4e" />
        <ellipse cx="13" cy="26" rx="9" ry="6.5" fill="#fff7ec" />
        <ellipse cx="5.5" cy="23.5" rx="3" ry="2.4" fill="#2b2522" />
        <path d="M8 29 Q12 32 17 29.5" fill="none" stroke="#2b2522" strokeWidth="1.4" strokeLinecap="round" />
        <g className="rt-dog-eye" style={{ transformOrigin: '19px 18px' }}><circle cx="19" cy="18" r="2.3" fill="#2b2522" /><circle cx="18.3" cy="17.3" r="0.7" fill="#fff" /></g>
        <path d="M26 33 Q32 34 36 28" fill="none" stroke="rgb(var(--ac-600))" strokeWidth="4" strokeLinecap="round" />
      </g>
    </svg>
  );
}
