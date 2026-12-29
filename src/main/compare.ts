// Folder comparison: walks two folders together and says, for every file, whether it is the same, different, newer
// on one side, or missing on one side.
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { maskMatcher } from '../shared/paths';
import { fileStatus, folderStatus } from '../shared/sync';
import type { CmpNode, CmpOptions, CmpResult, CmpSide } from '../shared/types';

export async function sameContent(a: string, b: string, signal?: AbortSignal): Promise<boolean> {
  const [fa, fb] = await Promise.all([open(a, 'r'), open(b, 'r')]);
  try {
    const CH = 1 << 18;
    const ba = Buffer.alloc(CH);
    const bb = Buffer.alloc(CH);
    for (;;) {
      signal?.throwIfAborted();
      const [ra, rb] = await Promise.all([fa.read(ba, 0, CH, null), fb.read(bb, 0, CH, null)]);
      if (ra.bytesRead !== rb.bytesRead) return false;
      if (!ra.bytesRead) return true;
      if (ba.compare(bb, 0, ra.bytesRead, 0, ra.bytesRead) !== 0) return false;
    }
  } finally {
    await Promise.all([fa.close(), fb.close()]);
  }
}

interface Item extends CmpSide {
  name: string;
  isDir: boolean;
}

export async function compareFolders(left: string, right: string, o: CmpOptions, signal: AbortSignal, progress: (scanned: number, current: string) => void): Promise<CmpResult> {
  const include = maskMatcher(o.includes, true);
  const exclude = maskMatcher(o.excludes, false);
  // Windows and macOS treat "Readme.md" and "README.md" as one file; so do we everywhere, so the two sides line up.
  const key = (n: string): string => n.toLowerCase();
  let files = 0;
  let folders = 0;
  let last = 0;

  const read = async (dir: string | null): Promise<Map<string, Item>> => {
    const out = new Map<string, Item>();
    if (!dir) return out;
    const names = await readdir(dir).catch(() => [] as string[]);
    await Promise.all(
      names.map(async (name) => {
        if ((!o.hidden && name.startsWith('.')) || exclude(name)) return;
        const s = await stat(join(dir, name)).catch(() => null);
        if (!s || (!s.isDirectory() && !s.isFile())) return;
        if (s.isFile() && !include(name)) return;
        out.set(key(name), { name, isDir: s.isDirectory(), size: s.isDirectory() ? 0 : s.size, mtime: s.mtimeMs });
      }),
    );
    return out;
  };

  const walk = async (l: string | null, r: string | null, rel: string): Promise<CmpNode[]> => {
    signal.throwIfAborted();
    const [a, b] = await Promise.all([read(l), read(r)]);
    const keys = [...new Set([...a.keys(), ...b.keys()])];
    const nodes: CmpNode[] = [];
    for (const k of keys) {
      let x = a.get(k);
      let y = b.get(k);
      // A file on one side and a folder of the same name on the other are two separate things.
      const sides: [Item | undefined, Item | undefined][] = x && y && x.isDir !== y.isDir ? [[x, undefined], [undefined, y]] : [[x, y]];
      for ([x, y] of sides) {
        const it = (x ?? y)!;
        const node: CmpNode = { name: it.name, rel: rel + it.name, isDir: it.isDir, status: x ? (y ? 'same' : 'leftOnly') : 'rightOnly' };
        if (x) node.left = { size: x.size, mtime: x.mtime };
        if (y) node.right = { size: y.size, mtime: y.mtime };
        if (x && y && x.name !== y.name) node.rightName = y.name;
        if (it.isDir) {
          folders++;
          node.children = await walk(x && l ? join(l, x.name) : null, y && r ? join(r, y.name) : null, `${node.rel}/`);
          if (x && y) node.status = folderStatus(node.children);
        } else {
          files++;
          if (x && y) {
            let same: boolean | null = null;
            if (o.mode === 'binary') same = x.size === y.size && (await sameContent(join(l!, x.name), join(r!, y.name), signal).catch(() => false));
            node.status = fileStatus(node.left!, node.right!, o.timeTolerance, same, o.mode === 'size');
          }
          if (Date.now() - last > 100) {
            last = Date.now();
            progress(files, node.rel);
          }
        }
        nodes.push(node);
      }
    }
    return nodes.sort((p, q) => Number(q.isDir) - Number(p.isDir) || p.name.localeCompare(q.name, undefined, { numeric: true, sensitivity: 'base' }));
  };

  for (const [dir, side] of [[left, 'left'], [right, 'right']] as const) {
    const s = await stat(dir).catch(() => null);
    if (!s?.isDirectory()) return { root: [], files: 0, folders: 0, error: `The ${side} folder can't be opened: ${dir}` };
  }
  return { root: await walk(left, right, ''), files, folders };
}
