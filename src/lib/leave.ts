/** «Оплатил» and «Доставил»: the tick is seen this long, then the row goes. */
export const TICK = 450;
export const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
export const rowId = (supplier: string, order: string) => `${supplier}|${order}`;
/** For data-rows: what stands inside. */
export const rowsOf = (ids: string[]) => ids.join('\n');
/** Everything on the page that holds only these rows closes softly: a row, the whole supplier, or the section. The caller then takes the rows out. */
export async function leaveRows(ids: string[]) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const go = [...document.querySelectorAll<HTMLElement>('[data-rows]')].filter(e => e.dataset.rows!.split('\n').every(id => ids.includes(id))), top = go.filter(e => !go.some(o => o !== e && o.contains(e)));
  const moves = top.map(e => {
    const s = getComputedStyle(e), from = { height: `${e.offsetHeight}px`, minHeight: '0px', paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, marginTop: s.marginTop, opacity: 1, overflow: 'hidden' };
    return e.animate([from, { ...from, height: '0px', paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', opacity: 0 }], { duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' });
  });
  await wait(240);
  setTimeout(() => moves.forEach(m => m.cancel()), 150); // an element that stays with other rows is seen again
}
