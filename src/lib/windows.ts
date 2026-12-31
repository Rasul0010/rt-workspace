// Closing a window. React takes it away at once, so the closed one is put back for a moment to fade, without its role: nobody can press or read it.
const WINDOW = '.fixed.inset-0:is([class*="bg-black/"], [class*="bg-zinc-900/"], [class*="bg-slate-900/"])';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
new MutationObserver(list => {
  if (calm.matches) return;
  for (const { target, removedNodes } of list) for (const el of removedNodes) {
    if (!(el instanceof HTMLElement) || el.isConnected || !target.isConnected || el.classList.contains('rt-out') || !el.matches(WINDOW)) continue;
    el.classList.add('rt-out'); el.inert = true; el.setAttribute('aria-hidden', 'true');
    for (const x of [el, ...el.querySelectorAll('[role="dialog"]')]) { x.removeAttribute('role'); x.removeAttribute('aria-label'); }
    target.appendChild(el);
    setTimeout(() => el.remove(), 190);
  }
}).observe(document.body, { childList: true, subtree: true });

// The keyboard of a phone lies over the page: a window that stands at the bottom goes up by its height.
const seen = window.visualViewport;
const keyboard = () => { if (seen) document.documentElement.style.setProperty('--kb', `${seen.scale > 1.01 ? 0 : Math.max(0, Math.round(innerHeight - seen.height - seen.offsetTop))}px`); };
seen?.addEventListener('resize', keyboard); seen?.addEventListener('scroll', keyboard);
export {};
