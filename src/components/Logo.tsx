// The address …/a/ is the same site, installed as an app named «А»: a letter instead of the logo.
const KEY = 'rt_app_a', inApp = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const here = location.pathname.startsWith(`${import.meta.env.BASE_URL}a/`);
// A notification opens the app at the usual address: the app remembers that it is «А».
function remembered(): boolean { try { if (here && inApp) localStorage.setItem(KEY, '1'); return inApp && localStorage.getItem(KEY) === '1'; } catch { return false; } }
const plain = here || remembered();
if (plain) document.title = 'A';

export default function Logo({ light = false, className }: { /** on the green bar */ light?: boolean; className: string }) {
  if (plain) return <span aria-label="A" className={light ? 'flex h-8 w-8 items-center justify-center text-[22px] font-semibold text-white' : 'mx-auto flex h-20 w-20 items-center justify-center rounded-[20px] bg-zinc-100 text-[44px] font-semibold text-zinc-900'}>A</span>;
  return <img src={`${import.meta.env.BASE_URL}WhatsApp_Image_2026-10-25_at_21.22.15${light ? ' copy 2' : ''}.jpeg`} alt="RT" className={className} />;
}
