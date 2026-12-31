/** Typed text inside an HTML template stays text: it can never run as code. */
export const htmlText = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
