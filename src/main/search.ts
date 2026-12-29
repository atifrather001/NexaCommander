// Find Files (Alt+F7): by name mask and, optionally, by text inside the file.
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { maskMatcher } from '../shared/paths';
import type { Entry, SearchOptions } from '../shared/types';

async function contains(file: string, needle: Buffer, lower: boolean, signal: AbortSignal): Promise<boolean> {
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 1 << 18 })) {
    let buf = Buffer.concat([tail, chunk as Buffer]);
    if (lower) buf = Buffer.from(buf.toString('latin1').toLowerCase(), 'latin1');
    if (buf.includes(needle)) return true;
    tail = buf.subarray(Math.max(0, buf.length - needle.length + 1));
  }
  return false;
}

export async function search(o: SearchOptions, signal: AbortSignal, report: (found: Entry[], scanned: number) => void): Promise<void> {
  const match = maskMatcher(o.mask.includes('*') || o.mask.includes('?') || !o.mask.trim() ? o.mask : `*${o.mask.trim()}*`, true);
  // Text is matched as UTF-8 bytes, which also covers plain ASCII in most other encodings.
  const needle = o.text ? Buffer.from(o.caseSensitive ? o.text : o.text.toLowerCase(), o.caseSensitive ? 'utf8' : 'latin1') : null;
  let scanned = 0;
  let batch: Entry[] = [];
  let last = Date.now();
  const flush = (force: boolean): void => {
    if (!force && Date.now() - last < 150) return;
    last = Date.now();
    report(batch, scanned);
    batch = [];
  };
  const walk = async (dir: string): Promise<void> => {
    signal.throwIfAborted();
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!o.hidden && name.startsWith('.')) continue;
      const path = join(dir, name);
      const s = await lstat(path).catch(() => null);
      if (!s || s.isSymbolicLink()) continue;
      scanned++;
      const isDir = s.isDirectory();
      if (match(name) && (!needle || (!isDir && s.size <= 256 * 1024 * 1024 && (await contains(path, needle, !o.caseSensitive, signal).catch(() => false))))) {
        batch.push({ name, path, isDir, isLink: false, size: isDir ? 0 : s.size, mtime: s.mtimeMs, hidden: name.startsWith('.') });
      }
      flush(false);
      if (isDir) await walk(path);
    }
  };
  try {
    await walk(o.dir);
  } catch {
    // cancelled
  }
  flush(true);
}
