// Big PDF files: read piece by piece from the disk, so that a brochure of hundreds of megabytes opens on a phone too.
// The pages are drawn again as light pictures, or only their words are taken.

import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

export interface OpenPdf { pages: number; words: (n: number) => Promise<string[]>; light: (pages: number[], o: Light) => Promise<Blob>; close: () => void }
interface Light { /** longer side of a page, dots */ side: number; /** the whole new file, bytes */ limit: number; /** write the number of the page on it */ numbered?: boolean; onStep?: (done: number, all: number) => void }

export async function openPdf(file: File): Promise<OpenPdf> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const range = new pdfjs.PDFDataRangeTransport(file.size, null);
  let task: ReturnType<typeof pdfjs.getDocument> | null = null, doc: PDFDocumentProxy;
  // A file that cannot be read any more (moved, or still in the cloud) must not leave the user waiting.
  let broken: (e: Error) => void = () => undefined;
  const lost = new Promise<never>((_, no) => { broken = no; });
  lost.catch(() => undefined);
  range.requestDataRange = (from: number, to: number) => { file.slice(from, to).arrayBuffer().then(b => range.onDataRange(from, new Uint8Array(b)), () => broken(new Error(`${file.name}: файл не читается. Выберите его ещё раз`))); };
  try {
    task = pdfjs.getDocument({ range, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20 });
    doc = await Promise.race([task.promise, lost]);
  } catch (e) {
    void task?.destroy();
    if ((e as Error).name === 'PasswordException') throw new Error(`${file.name}: файл закрыт паролем`);
    if ((e as Error).name === 'Error') throw e;
    throw new Error(`Не смог открыть ${file.name}`);
  }
  const page = async <T,>(n: number, work: (p: PDFPageProxy) => Promise<T>): Promise<T> => { const p = await doc.getPage(n); try { return await work(p); } finally { p.cleanup(); } };
  return {
    pages: doc.numPages,
    words: n => Promise.race([lost, page(n, async p => {
      const lines: string[] = [];
      let line = '';
      for (const x of (await p.getTextContent()).items) { if (!('str' in x)) continue; line += x.str; if (x.hasEOL) { lines.push(line); line = ''; } }
      return [...lines, line].map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    })]),
    async light(list, { side, limit, numbered, onStep }) {
      const { default: Pdf } = await import('jspdf');
      const each = (limit * 0.97) / list.length - 1500, c = document.createElement('canvas'), small = document.createElement('canvas');
      const jpeg = (from: HTMLCanvasElement, q: number) => new Promise<Blob>((ok, no) => from.toBlob(b => (b ? ok(b) : no(new Error('Не хватило памяти. Попробуйте на компьютере'))), 'image/jpeg', q));
      let out: InstanceType<typeof Pdf> | null = null;
      try {
        for (const [i, n] of list.entries()) {
          onStep?.(i + 1, list.length);
          const [w, h] = await Promise.race([lost, page(n, async p => {
            const one = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: side / Math.max(one.width, one.height) }), g = c.getContext('2d')!;
            c.width = Math.max(1, Math.round(v.width)); c.height = Math.max(1, Math.round(v.height));
            g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
            await p.render({ canvasContext: g, viewport: v }).promise;
            if (numbered) { g.font = `600 ${Math.round(side / 60)}px sans-serif`; const t = `стр. ${n}`, tw = g.measureText(t).width + 16; g.fillStyle = '#fff'; g.fillRect(0, 0, tw, side / 40); g.fillStyle = '#000'; g.fillText(t, 8, side / 54); }
            return [one.width, one.height];
          })]);
          let pic = await jpeg(c, 0.82);
          for (const q of [0.65, 0.45]) if (pic.size > each) pic = await jpeg(c, q);
          for (let k = 0.8; pic.size > each && k > 0.3; k *= 0.8) {
            small.width = Math.max(1, Math.round(c.width * k)); small.height = Math.max(1, Math.round(c.height * k));
            small.getContext('2d')!.drawImage(c, 0, 0, small.width, small.height);
            pic = await jpeg(small, 0.5);
          }
          const way = w > h ? 'l' : 'p';
          if (out) out.addPage([w, h], way); else out = new Pdf({ unit: 'pt', format: [w, h], orientation: way });
          out.addImage(new Uint8Array(await pic.arrayBuffer()), 'JPEG', 0, 0, w, h);
        }
        return out!.output('blob');
      } finally { c.width = small.width = 0; }
    },
    close: () => { void task?.destroy(); },
  };
}
