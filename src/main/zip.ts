// Reading and writing zip files. A zip opens like a folder in a panel (read-only); files copy out of it, and
// "Pack" makes a new one.
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, stat, utimes } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import type { Entry } from '../shared/types';
import { ARCHIVE_MARK } from '../shared/paths';

interface ZipItem {
  name: string; // no trailing slash
  isDir: boolean;
  size: number;
  mtime: number;
}

function open(zip: string): Promise<yauzl.ZipFile> {
  return new Promise((ok, no) => yauzl.open(zip, { lazyEntries: true, autoClose: false }, (err, z) => (err || !z ? no(err) : ok(z))));
}

async function walk(zip: string, each: (item: ZipItem, entry: yauzl.Entry, z: yauzl.ZipFile) => Promise<void> | void): Promise<void> {
  const z = await open(zip);
  try {
    await new Promise<void>((ok, no) => {
      z.on('entry', (e: yauzl.Entry) => {
        const isDir = e.fileName.endsWith('/');
        const item = { name: e.fileName.replace(/\\/g, '/').replace(/\/+$/, ''), isDir, size: e.uncompressedSize, mtime: e.getLastModDate().getTime() };
        Promise.resolve(each(item, e, z)).then(() => z.readEntry(), no);
      });
      z.on('end', ok);
      z.on('error', no);
      z.readEntry();
    });
  } finally {
    z.close();
  }
}

/** The files and folders directly inside `inner` ("" is the top of the zip). */
export async function listZip(zip: string, inner: string): Promise<Entry[]> {
  const prefix = inner ? `${inner}/` : '';
  const found = new Map<string, Entry>();
  await walk(zip, (item) => {
    if (!item.name.startsWith(prefix) || item.name === inner) return;
    const rest = item.name.slice(prefix.length);
    const cut = rest.indexOf('/');
    const name = cut < 0 ? rest : rest.slice(0, cut);
    const isDir = cut >= 0 || item.isDir;
    const old = found.get(name);
    if (old && !(cut < 0 && !old.size)) return;
    found.set(name, { name, path: `${zip}${ARCHIVE_MARK}${prefix}${name}`, isDir, isLink: false, size: isDir ? 0 : item.size, mtime: cut < 0 ? item.mtime : 0, hidden: false });
  });
  return [...found.values()];
}

/** Reads whole entries of a zip into memory: the ones `want` says yes to. Used for Office files, which are zips. */
export async function readZipEntries(zip: string, want: (name: string) => boolean, maxBytes = 400 * 1024 * 1024): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  let total = 0;
  await walk(zip, async (item, entry, z) => {
    if (item.isDir || !want(item.name)) return;
    total += item.size;
    if (total > maxBytes) throw new Error('The file is too big to open here.');
    const stream = await new Promise<NodeJS.ReadableStream>((ok, no) => z.openReadStream(entry, (err, s) => (err || !s ? no(err) : ok(s))));
    const parts: Buffer[] = [];
    for await (const chunk of stream) parts.push(chunk as Buffer);
    out.set(item.name, Buffer.concat(parts));
  });
  return out;
}

/** Sizes of everything under `inner`, for the progress bar. */
export async function measureZip(zip: string, inner: string): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  await walk(zip, (item) => {
    if (item.isDir || !(item.name === inner || item.name.startsWith(`${inner}/`))) return;
    files++;
    bytes += item.size;
  });
  return { files, bytes };
}

/**
 * Copies the file or folder `inner` out of a zip to `dest`. `place` is asked for every file and returns where to
 * write it, or null to skip it.
 */
export async function extractZip(
  zip: string,
  inner: string,
  dest: string,
  place: (target: string, item: { size: number; mtime: number }) => Promise<string | null>,
  progress: (bytes: number, name: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const root = resolve(dest);
  await walk(zip, async (item, entry, z) => {
    signal.throwIfAborted();
    if (!(item.name === inner || item.name.startsWith(`${inner}/`))) return;
    const rel = item.name.slice(inner.length);
    const target = resolve(root + rel.split('/').join(sep));
    // A zip can hold names like "../../x"; never write outside the place the user picked.
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`Unsafe path in the zip file: ${item.name}`);
    if (item.isDir) {
      await mkdir(target, { recursive: true });
      return;
    }
    const file = await place(target, item);
    if (!file) return;
    await mkdir(dirname(file), { recursive: true });
    const stream = await new Promise<NodeJS.ReadableStream>((ok, no) => z.openReadStream(entry, (err, s) => (err || !s ? no(err) : ok(s))));
    stream.on('data', (c: Buffer) => progress(c.length, item.name));
    await pipeline(stream, createWriteStream(file), { signal });
    const t = new Date(item.mtime);
    await utimes(file, t, t).catch(() => {});
  });
}

/** Makes a zip from files and folders. Names in the zip start at each source's own name. */
export async function packZip(sources: string[], dest: string, progress: (bytes: number, name: string) => void, signal: AbortSignal): Promise<void> {
  const zip = new yazl.ZipFile();
  const done = pipeline(zip.outputStream, createWriteStream(dest), { signal });
  const add = async (path: string, name: string): Promise<void> => {
    signal.throwIfAborted();
    const s = await stat(path);
    if (s.isDirectory()) {
      const names = await readdir(path);
      if (!names.length) zip.addEmptyDirectory(name, { mtime: s.mtime });
      for (const n of names) await add(join(path, n), `${name}/${n}`);
    } else if (s.isFile()) {
      zip.addFile(path, name, { mtime: s.mtime });
      progress(s.size, name);
    }
  };
  try {
    for (const src of sources) await add(src, src.replace(/[\\/]+$/, '').split(/[\\/]/).pop()!);
  } finally {
    zip.end();
  }
  await done;
}
