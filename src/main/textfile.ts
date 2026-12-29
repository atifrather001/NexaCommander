// Opens text files in whatever encoding they use and saves them back the same way.
import { open, readFile, stat, writeFile } from 'node:fs/promises';
import { isPdfName, isWordName } from '../shared/paths';
import type { TextFile } from '../shared/types';
import { readDocx } from './office';
import { readPdf } from './pdf';

const MAX_PDF = 200 * 1024 * 1024;

const MAX_TEXT = 64 * 1024 * 1024;

export function looksBinary(head: Uint8Array): boolean {
  if (head.length >= 2 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff))) return false;
  for (let i = 0; i < Math.min(head.length, 8192); i++) if (head[i] === 0) return true;
  return false;
}

export function decode(buf: Buffer): Pick<TextFile, 'text' | 'encoding' | 'eol' | 'binary'> {
  let encoding: TextFile['encoding'] = 'utf8';
  let text: string;
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    encoding = 'utf8bom';
    text = buf.subarray(3).toString('utf8');
  } else if (buf[0] === 0xff && buf[1] === 0xfe) {
    encoding = 'utf16le';
    text = buf.subarray(2).toString('utf16le');
  } else if (buf[0] === 0xfe && buf[1] === 0xff) {
    encoding = 'utf16be';
    text = new TextDecoder('utf-16be').decode(buf.subarray(2));
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      encoding = 'latin1';
      text = new TextDecoder('windows-1252').decode(buf);
    }
  }
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return { text, encoding, eol: crlf > lf ? '\r\n' : '\n', binary: looksBinary(buf) };
}

export function encode(text: string, encoding: TextFile['encoding'], eol: string): Buffer {
  const t = text.replace(/\r\n|\r|\n/g, eol);
  switch (encoding) {
    case 'utf8bom':
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(t, 'utf8')]);
    case 'utf16le':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, 'utf16le')]);
    case 'utf16be':
      return Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(t, 'utf16le').swap16()]);
    case 'latin1':
      // Anything Windows-1252 can't hold would be lost, so such a file is saved as UTF-8 instead.
      return /^[\u0000-\u00ff]*$/.test(t) ? Buffer.from(t, 'latin1') : Buffer.from(t, 'utf8');
    default:
      return Buffer.from(t, 'utf8');
  }
}

export async function readText(path: string): Promise<TextFile> {
  const s = await stat(path);
  const base = { path, size: s.size, mtime: s.mtimeMs };
  if (isWordName(path)) {
    // A Word file that can't be read as one (damaged, or not really a .docx) falls through and shows as binary.
    const text = await readDocx(path).catch(() => null);
    if (text !== null) return { ...base, text, encoding: 'utf8', eol: '\n', binary: false, converted: 'Word document' };
  }
  if (isPdfName(path) && s.size <= MAX_PDF) {
    const text = await readPdf(path).catch(() => null);
    if (text !== null) return { ...base, text, encoding: 'utf8', eol: '\n', binary: false, converted: 'PDF document' };
  }
  if (s.size > MAX_TEXT) return { ...base, text: '', encoding: 'utf8', eol: '\n', binary: true, tooBig: true };
  return { ...base, ...decode(await readFile(path)) };
}

export async function writeText(path: string, text: string, encoding: TextFile['encoding'], eol: string): Promise<void> {
  await writeFile(path, encode(text, encoding, eol));
}

export async function readBytes(path: string, offset: number, length: number): Promise<Uint8Array> {
  const f = await open(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await f.read(buf, 0, length, offset);
    return new Uint8Array(buf.buffer, 0, bytesRead);
  } finally {
    await f.close();
  }
}

/** Offset of the next (or previous) byte that differs between two files, or -1. A longer file differs from its end on. */
export async function nextDiff(a: string, b: string, from: number, back: boolean): Promise<number> {
  const [fa, fb] = await Promise.all([open(a, 'r'), open(b, 'r')]);
  try {
    const [sa, sb] = await Promise.all([fa.stat(), fb.stat()]);
    const short = Math.min(sa.size, sb.size);
    const long = Math.max(sa.size, sb.size);
    const CH = 1 << 18;
    const ba = Buffer.alloc(CH);
    const bb = Buffer.alloc(CH);
    if (!back) {
      for (let pos = Math.max(0, from); pos < short; ) {
        const n = Math.min(CH, short - pos);
        await Promise.all([fa.read(ba, 0, n, pos), fb.read(bb, 0, n, pos)]);
        if (ba.compare(bb, 0, n, 0, n) !== 0) for (let i = 0; i < n; i++) if (ba[i] !== bb[i]) return pos + i;
        pos += n;
      }
      return long > short && from < long ? Math.max(short, from) : -1;
    }
    let end = Math.min(from, long - 1);
    if (end >= short && long > short) return end;
    for (end = Math.min(end, short - 1); end >= 0; ) {
      const n = Math.min(CH, end + 1);
      const pos = end + 1 - n;
      await Promise.all([fa.read(ba, 0, n, pos), fb.read(bb, 0, n, pos)]);
      if (ba.compare(bb, 0, n, 0, n) !== 0) for (let i = n - 1; i >= 0; i--) if (ba[i] !== bb[i]) return pos + i;
      end = pos - 1;
    }
    return -1;
  } finally {
    await Promise.all([fa.close(), fb.close()]);
  }
}
