// The file engine against real folders in the temp directory.
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import yazl from 'yazl';
import { compareFolders, sameContent } from '../src/main/compare';
import { freeName, Job, list } from '../src/main/fsops';
import { search } from '../src/main/search';
import { decode, encode, nextDiff, readText } from '../src/main/textfile';
import { listZip } from '../src/main/zip';
import type { ConflictAnswer, Entry, JobState, Op } from '../src/shared/types';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'nexacommander-test-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (rel: string, text: string | Buffer = rel, time?: number): string => {
  const file = join(dir, rel);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
  if (time !== undefined) utimesSync(file, time, time);
  return file;
};
const read = (rel: string): string => readFileSync(join(dir, rel), 'utf8');
const has = (rel: string): boolean => existsSync(join(dir, rel));

async function run(ops: Op[], answers: ConflictAnswer[] = [], overwrite = false): Promise<JobState & { asked: number }> {
  let asked = 0;
  const job: Job = new Job(1, 'test', ops, {
    emit: (s) => {
      if (s.status === 'conflict') {
        asked++;
        setImmediate(() => job.answer(answers.shift() ?? 'cancel'));
      }
    },
    trash: async () => {
      throw new Error('no trash in tests');
    },
  }, overwrite);
  return { ...(await job.run()), asked };
}

describe('copy, move and delete', () => {
  it('copies a folder tree and keeps file times', async () => {
    put('a/one.txt', '1', 1_000_000);
    put('a/sub/two.txt', '2');
    mkdirSync(join(dir, 'a/empty'));
    const r = await run([{ type: 'copy', src: join(dir, 'a'), dest: join(dir, 'b') }]);
    expect(r).toMatchObject({ status: 'done', errors: [], doneFiles: 2, totalFiles: 2 });
    expect([read('b/one.txt'), read('b/sub/two.txt'), has('b/empty'), has('a/one.txt')]).toEqual(['1', '2', true, true]);
    expect(Math.round(readStat('b/one.txt'))).toBe(1_000_000);
  });
  const readStat = (rel: string): number => statSync(join(dir, rel)).mtimeMs / 1000;

  it('asks about each file that is in the way, and obeys every answer', async () => {
    for (const n of ['1', '2', '3', '4']) {
      put(`src/${n}.txt`, 'new');
      put(`dst/${n}.txt`, 'old');
    }
    const r = await run([{ type: 'copy', src: join(dir, 'src'), dest: join(dir, 'dst') }], ['overwrite', 'skip', 'keepBoth', 'skipAll']);
    expect(r.asked).toBe(4);
    expect([read('dst/1.txt'), read('dst/2.txt'), read('dst/3.txt'), read('dst/3 (2).txt'), read('dst/4.txt')]).toEqual(['new', 'old', 'old', 'new', 'old']);
  });

  it('stops asking after "all" answers, and never asks during a sync', async () => {
    for (const n of ['1', '2', '3']) {
      put(`src/${n}.txt`, 'new');
      put(`dst/${n}.txt`, 'old');
    }
    const all = await run([{ type: 'copy', src: join(dir, 'src'), dest: join(dir, 'dst') }], ['overwriteAll']);
    expect([all.asked, read('dst/3.txt')]).toEqual([1, 'new']);
    put('dst/1.txt', 'old');
    const sync = await run([{ type: 'copy', src: join(dir, 'src/1.txt'), dest: join(dir, 'dst/1.txt') }], [], true);
    expect([sync.asked, read('dst/1.txt')]).toEqual([0, 'new']);
  });

  it('cancels at a question and leaves the rest alone', async () => {
    put('src/1.txt', 'new');
    put('dst/1.txt', 'old');
    const r = await run([{ type: 'copy', src: join(dir, 'src'), dest: join(dir, 'dst') }], ['cancel']);
    expect([r.status, read('dst/1.txt')]).toEqual(['cancelled', 'old']);
  });

  it('moves, merging into a folder that already exists', async () => {
    put('src/a.txt', 'a');
    put('src/sub/b.txt', 'b');
    put('dst/sub/c.txt', 'c');
    const r = await run([{ type: 'move', src: join(dir, 'src'), dest: join(dir, 'dst') }]);
    expect(r.errors).toEqual([]);
    expect([has('src'), read('dst/a.txt'), read('dst/sub/b.txt'), read('dst/sub/c.txt')]).toEqual([false, 'a', 'b', 'c']);
  });

  it('keeps a skipped file where it was when moving', async () => {
    put('src/a.txt', 'new');
    put('dst/a.txt', 'old');
    await run([{ type: 'move', src: join(dir, 'src'), dest: join(dir, 'dst') }], ['skip']);
    expect([read('src/a.txt'), read('dst/a.txt')]).toEqual(['new', 'old']);
  });

  it('refuses to copy a folder into itself, and copies a file onto itself as a second copy', async () => {
    put('a/x.txt');
    const into = await run([{ type: 'copy', src: join(dir, 'a'), dest: join(dir, 'a/inner/a') }]);
    expect(into.errors[0]).toMatch(/into itself/);
    await run([{ type: 'copy', src: join(dir, 'a/x.txt'), dest: join(dir, 'a/x.txt') }]);
    expect(readdirSync(join(dir, 'a')).sort()).toEqual(['x (2).txt', 'x.txt']);
    expect(freeName(join(dir, 'a/x.txt'))).toBe(join(dir, 'a/x (3).txt'));
  });

  it('reports what failed and carries on', async () => {
    put('ok.txt');
    const r = await run([{ type: 'copy', src: join(dir, 'missing.txt'), dest: join(dir, 'x.txt') }, { type: 'copy', src: join(dir, 'ok.txt'), dest: join(dir, 'ok2.txt') }]);
    expect(r.errors).toHaveLength(1);
    expect(has('ok2.txt')).toBe(true);
  });

  it('deletes folders for good', async () => {
    put('a/b/c.txt');
    await run([{ type: 'delete', src: join(dir, 'a') }]);
    expect(has('a')).toBe(false);
  });
});

describe('zip files', () => {
  it('packs, lists like a folder, and copies files back out', async () => {
    put('src/a.txt', 'A', 1_600_000_000);
    put('src/deep/b.txt', 'B');
    const zip = join(dir, 'out.zip');
    const packed = await run([{ type: 'pack', sources: [join(dir, 'src')], dest: zip }]);
    expect(packed.errors).toEqual([]);
    const names = (e: Entry[]): string[] => e.map((x) => `${x.name}${x.isDir ? '/' : ''}`).sort();
    expect(names(await listZip(zip, ''))).toEqual(['src/']);
    expect(names(await listZip(zip, 'src'))).toEqual(['a.txt', 'deep/']);
    expect((await list(`${zip}::src/deep`, false)).entries[0]).toMatchObject({ name: 'b.txt', size: 1, path: `${zip}::src/deep/b.txt` });
    const out = await run([{ type: 'copy', src: `${zip}::src`, dest: join(dir, 'back') }, { type: 'copy', src: `${zip}::src/a.txt`, dest: join(dir, 'single.txt') }]);
    expect(out).toMatchObject({ errors: [], doneFiles: 3 });
    expect([read('back/a.txt'), read('back/deep/b.txt'), read('single.txt')]).toEqual(['A', 'B', 'A']);
  });

  it('never writes outside the chosen folder, whatever the zip says', async () => {
    const zip = join(dir, 'evil.zip');
    const z = new yazl.ZipFile();
    z.addBuffer(Buffer.from('gotcha'), 'x/placeholder.txt');
    z.end();
    await new Promise((ok) => z.outputStream.pipe(createWriteStream(zip)).on('close', ok));
    // Rewrite the stored name to climb out of the folder (same length, so the zip stays valid).
    const raw = readFileSync(zip);
    writeFileSync(zip, Buffer.from(raw.toString('latin1').replaceAll('x/placeholder.txt', '../../escaped.txt'), 'latin1'));
    mkdirSync(join(dir, 'safe/inner'), { recursive: true });
    const r = await run([{ type: 'copy', src: `${zip}::..`, dest: join(dir, 'safe/inner/out') }]);
    expect(has('escaped.txt')).toBe(false);
    expect(has('safe/escaped.txt')).toBe(false);
    expect(r.errors.length + (has('safe/inner/out') ? 0 : 1)).toBeGreaterThan(0);
  });
});

describe('folder compare', () => {
  const opts = { mode: 'quick' as const, timeTolerance: 2, includes: '', excludes: 'node_modules', hidden: false };
  const flat = (nodes: Awaited<ReturnType<typeof compareFolders>>['root'], out: string[] = []): string[] => {
    for (const n of nodes) {
      out.push(`${n.rel}${n.isDir ? '/' : ''}=${n.status}`);
      flat(n.children ?? [], out);
    }
    return out;
  };
  const go = (o = {}) => compareFolders(join(dir, 'L'), join(dir, 'R'), { ...opts, ...o }, new AbortController().signal, () => {});

  it('classifies files and folders', async () => {
    put('L/same.txt', 'x', 1000);
    put('R/same.txt', 'x', 1000);
    put('L/newer.txt', 'xx', 5000);
    put('R/newer.txt', 'x', 1000);
    put('L/sub/only.txt');
    put('R/Sub/other.txt');
    put('R/node_modules/skip.js');
    put('L/.hidden');
    put('L/clash', 'file');
    put('R/clash/inside.txt');
    const r = await go();
    expect(flat(r.root)).toEqual(['clash/=rightOnly', 'clash/inside.txt=rightOnly', 'sub/=different', 'sub/only.txt=leftOnly', 'sub/other.txt=rightOnly', 'clash=leftOnly', 'newer.txt=leftNewer', 'same.txt=same']);
    expect(r.root.find((n) => n.name === 'sub')!.rightName).toBe('Sub');
    expect(flat((await go({ includes: '*.txt', hidden: true })).root)).not.toContain('.hidden=leftOnly');
  });

  it('can compare by contents instead of dates', async () => {
    put('L/a.bin', 'same bytes', 1000);
    put('R/a.bin', 'same bytes', 900000);
    put('L/b.bin', 'abc', 1000);
    put('R/b.bin', 'abd', 1000);
    expect(flat((await go()).root)).toEqual(['a.bin=rightNewer', 'b.bin=same']);
    expect(flat((await go({ mode: 'binary' })).root)).toEqual(['a.bin=same', 'b.bin=different']);
    expect(await sameContent(join(dir, 'L/a.bin'), join(dir, 'R/a.bin'))).toBe(true);
  });

  it('says which folder is missing', async () => {
    put('L/a.txt');
    expect((await go()).error).toMatch(/right folder/);
  });
});

describe('text files', () => {
  it('reads and writes each encoding unchanged', () => {
    const text = 'héllo\r\nwörld\r\n';
    for (const enc of ['utf8', 'utf8bom', 'utf16le', 'utf16be', 'latin1'] as const) {
      const d = decode(encode(text, enc, '\r\n'));
      expect([enc, d.text, d.eol, d.binary]).toEqual([enc, text, '\r\n', false]);
      if (enc !== 'utf8') expect(d.encoding).toBe(enc);
    }
    expect(decode(Buffer.from('a\nb\n')).eol).toBe('\n');
    expect(decode(Buffer.from([1, 2, 0, 3])).binary).toBe(true);
    expect(encode('a\nb', 'utf8', '\r\n').toString()).toBe('a\r\nb');
    expect(encode('€uro ✓', 'latin1', '\n').toString('utf8')).toBe('€uro ✓');
  });

  it('opens a file with its details', async () => {
    const f = await readText(put('n.txt', 'one\r\ntwo\r\n'));
    expect(f).toMatchObject({ text: 'one\r\ntwo\r\n', eol: '\r\n', encoding: 'utf8', binary: false, size: 10 });
  });

  it('finds the next and previous differing byte', async () => {
    const a = put('a.bin', Buffer.from([1, 2, 3, 4, 5, 6]));
    const b = put('b.bin', Buffer.from([1, 9, 3, 4, 9, 6, 7, 8]));
    expect(await nextDiff(a, b, 0, false)).toBe(1);
    expect(await nextDiff(a, b, 2, false)).toBe(4);
    expect(await nextDiff(a, b, 5, false)).toBe(6); // the longer file's extra bytes
    expect(await nextDiff(a, a, 0, false)).toBe(-1);
    expect(await nextDiff(a, b, 3, true)).toBe(1);
    expect(await nextDiff(a, b, 0, true)).toBe(-1);
  });
});

describe('find files and listings', () => {
  it('finds by name and by text', async () => {
    put('S/a.txt', 'needle here');
    put('S/deep/b.TXT', 'Needle too');
    put('S/deep/c.md', 'needle');
    put('S/.git/d.txt', 'needle');
    const find = async (o: object): Promise<string[]> => {
      const found: Entry[] = [];
      await search({ dir: join(dir, 'S'), mask: '*.txt', text: '', caseSensitive: false, hidden: false, ...o }, new AbortController().signal, (f) => found.push(...f));
      return found.map((e) => e.name).sort();
    };
    expect(await find({})).toEqual(['a.txt', 'b.TXT']);
    expect(await find({ text: 'NEEDLE' })).toEqual(['a.txt', 'b.TXT']);
    expect(await find({ text: 'Needle', caseSensitive: true })).toEqual(['b.TXT']);
    expect(await find({ mask: 'deep' })).toEqual(['deep']);
    expect(await find({ hidden: true })).toEqual(['a.txt', 'b.TXT', 'd.txt']);
  });

  it('lists a folder, hides dot files unless asked, and explains a missing folder', async () => {
    put('F/a.txt', '123');
    put('F/.secret');
    mkdirSync(join(dir, 'F/sub'));
    const l = await list(join(dir, 'F'), false);
    expect(l.entries.map((e) => [e.name, e.isDir, e.size]).sort()).toEqual([['a.txt', false, 3], ['sub', true, 0]]);
    expect((await list(join(dir, 'F'), true)).entries).toHaveLength(3);
    expect(l.parent).toBe(dir);
    expect((await list(join(dir, 'nope'), false)).error).toMatch(/no longer exists/);
  });
});
