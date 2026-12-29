// Text out of a PDF, page by page, for comparing two PDFs as text.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

interface Item {
  str?: string;
  transform?: number[];
  width?: number;
  hasEOL?: boolean;
}

/** Turns the pieces of text on one page into lines, top to bottom and left to right. */
export function pageLines(items: Item[]): string[] {
  const words = items.filter((i) => typeof i.str === 'string' && i.transform && i.str.trim() !== '').map((i) => ({ text: i.str!, x: i.transform![4]!, y: i.transform![5]!, w: i.width ?? 0, h: Math.abs(i.transform![3]!) || 10 }));
  // Pieces whose baselines are within a third of a line of each other sit on one line.
  words.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: (typeof words)[] = [];
  for (const w of words) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0]!.y - w.y) <= Math.max(2, Math.min(line[0]!.h, w.h) * 0.35)) line.push(w);
    else lines.push([w]);
  }
  return lines.map((line) => {
    line.sort((a, b) => a.x - b.x);
    let text = '';
    let end = 0;
    for (const w of line) {
      // A gap wider than a small part of the letter height is a space; a very wide one is a column gap.
      const gap = w.x - end;
      if (text && gap > w.h * 0.15 && !text.endsWith(' ') && !w.text.startsWith(' ')) text += gap > w.h * 2.5 ? '\t' : ' ';
      text += w.text;
      end = w.x + w.w;
    }
    return text.replace(/[ \t]+$/, '');
  });
}

export async function readPdf(path: string): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(await readFile(path));
  // The character maps are what make Chinese, Japanese and Korean text readable.
  const home = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const task = pdfjs.getDocument({ data, useSystemFonts: true, verbosity: 0, cMapUrl: `${join(home, 'cmaps')}/`, cMapPacked: true, standardFontDataUrl: `${join(home, 'standard_fonts')}/` });
  try {
    const doc = await task.promise;
    const out: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      out.push(`----- Page ${n} of ${doc.numPages} -----`, ...pageLines(content.items as Item[]), '');
      page.cleanup();
    }
    return out.join('\n');
  } finally {
    // Ending the loading task frees the document and its worker.
    await task.destroy();
  }
}
