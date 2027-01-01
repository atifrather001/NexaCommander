import { describe, expect, it } from 'vitest';
import { compareTables, detectDelimiter, parseDelimited } from '../src/shared/csv';
import { merge3, mergedText, openConflicts } from '../src/shared/merge3';
import { baseName, fileKind, formatSize, join, joinRel, maskMatcher, parent, splitArchive } from '../src/shared/paths';
import { countStatuses, fileStatus, planSync } from '../src/shared/sync';
import type { CmpNode } from '../src/shared/types';

describe('paths', () => {
  it('joins and climbs Windows, POSIX and zip paths', () => {
    expect(join('C:\\Users\\a', 'b.txt')).toBe('C:\\Users\\a\\b.txt');
    expect(join('C:\\', 'b')).toBe('C:\\b');
    expect(join('/', 'etc')).toBe('/etc');
    expect(join('/a/b.zip::', 'x')).toBe('/a/b.zip::x');
    expect(join('/a/b.zip::x', 'y.txt')).toBe('/a/b.zip::x/y.txt');
    expect(joinRel('C:\\a', 'b/c.txt')).toBe('C:\\a\\b\\c.txt');
    expect(parent('C:\\Users\\a')).toBe('C:\\Users');
    expect(parent('C:\\Users')).toBe('C:\\');
    expect(parent('C:\\')).toBeNull();
    expect(parent('/usr/local')).toBe('/usr');
    expect(parent('/usr')).toBe('/');
    expect(parent('/')).toBeNull();
    expect(parent('\\\\server\\share')).toBeNull();
    expect(parent('/a/b.zip::x/y')).toBe('/a/b.zip::x');
    expect(parent('/a/b.zip::x')).toBe('/a/b.zip::');
    expect(parent('/a/b.zip::')).toBe('/a');
    expect(baseName('/a/b.zip::x/y.txt')).toBe('y.txt');
    expect(baseName('C:\\a\\b\\')).toBe('b');
    expect(splitArchive('/a/b.zip::x/y')).toEqual({ zip: '/a/b.zip', inner: 'x/y' });
  });

  it('matches file masks', () => {
    const m = maskMatcher('*.txt; read?e.*', false);
    expect([m('a.TXT'), m('readme.md'), m('readmee.md'), m('a.txt.bak')]).toEqual([true, true, false, false]);
    expect(maskMatcher('', true)('anything')).toBe(true);
    expect(maskMatcher('a+b(1).txt', false)('a+b(1).txt')).toBe(true);
  });

  it('formats sizes and guesses file kinds', () => {
    expect([formatSize(0), formatSize(1023), formatSize(1536), formatSize(5 * 1024 ** 3)]).toEqual(['0 B', '1023 B', '1.5 KB', '5.0 GB']);
    expect([fileKind('a.PNG'), fileKind('a.csv'), fileKind('a.ts'), fileKind('Makefile'), fileKind('a.exe')]).toEqual(['image', 'table', 'text', 'unknown', 'unknown']);
  });
});

const file = (name: string, status: CmpNode['status'], size = 10): CmpNode => ({
  name,
  rel: name,
  isDir: false,
  status,
  left: status === 'rightOnly' ? undefined : { size, mtime: 0 },
  right: status === 'leftOnly' ? undefined : { size, mtime: 0 },
});

describe('folder comparison rules', () => {
  const t = (ms: number, size = 5) => ({ size, mtime: ms });
  it('decides the status of a file on both sides', () => {
    expect(fileStatus(t(0), t(1500), 2, null)).toBe('same');
    expect(fileStatus(t(0), t(5000), 2, null)).toBe('rightNewer');
    expect(fileStatus(t(5000), t(0), 2, null)).toBe('leftNewer');
    expect(fileStatus(t(0, 5), t(0, 6), 2, null)).toBe('different');
    expect(fileStatus(t(0), t(99999), 2, true)).toBe('same'); // same contents win over dates
    expect(fileStatus(t(0), t(0), 2, false)).toBe('different');
    expect(fileStatus(t(0), t(99999), 2, null, true)).toBe('same'); // size only
  });

  const tree: CmpNode[] = [
    file('same.txt', 'same'),
    file('l.txt', 'leftOnly'),
    file('r.txt', 'rightOnly'),
    file('ln.txt', 'leftNewer'),
    file('rn.txt', 'rightNewer'),
    file('d.txt', 'different'),
    { name: 'Sub', rightName: 'sub', rel: 'Sub', isDir: true, status: 'different', left: { size: 0, mtime: 0 }, right: { size: 0, mtime: 0 }, children: [{ ...file('x.txt', 'leftNewer'), rel: 'Sub/x.txt' }] },
    { name: 'gone', rel: 'gone', isDir: true, status: 'rightOnly', right: { size: 0, mtime: 0 }, children: [{ ...file('y.txt', 'rightOnly', 7), rel: 'gone/y.txt' }] },
  ];
  const ops = (mode: Parameters<typeof planSync>[1]) => planSync(tree, mode).map((a) => `${a.op} ${a.rel}`);

  it('plans updates without ever deleting', () => {
    expect(ops('updateRight')).toEqual(['copyRight l.txt', 'copyRight ln.txt', 'copyRight Sub/x.txt']);
    expect(ops('updateLeft')).toEqual(['copyLeft r.txt', 'copyLeft rn.txt', 'copyLeft gone']);
    expect(ops('updateBoth')).toEqual(['copyRight l.txt', 'copyLeft r.txt', 'copyRight ln.txt', 'copyLeft rn.txt', 'copyRight Sub/x.txt', 'copyLeft gone']);
  });

  it('plans a mirror, deleting what the source side lacks', () => {
    expect(ops('mirrorRight')).toEqual(['copyRight l.txt', 'deleteRight r.txt', 'copyRight ln.txt', 'copyRight rn.txt', 'copyRight d.txt', 'copyRight Sub/x.txt', 'deleteRight gone']);
    expect(ops('mirrorLeft')).toContain('deleteLeft l.txt');
  });

  it('keeps the name the right side uses and adds up folder sizes', () => {
    const plan = planSync(tree, 'updateBoth');
    expect(plan.find((a) => a.rel === 'Sub/x.txt')!.rightRel).toBe('sub/x.txt');
    expect(plan.find((a) => a.rel === 'gone')).toMatchObject({ isDir: true, size: 7 });
    expect(countStatuses(tree)).toEqual({ same: 1, different: 1, leftNewer: 2, rightNewer: 1, leftOnly: 1, rightOnly: 2 });
  });
});

describe('tables', () => {
  it('reads quoted cells, both line endings and other separators', () => {
    expect(parseDelimited('a,"b,1","say ""hi"""\r\n1,"two\nlines",3\n')).toEqual([['a', 'b,1', 'say "hi"'], ['1', 'two\nlines', '3']]);
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(parseDelimited('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseDelimited('\ufeffa,b')).toEqual([['a', 'b']]);
  });

  it('matches columns by heading and rows by key', () => {
    const a = parseDelimited('id,name,city\n1,Ann,Oslo\n2,Bob,Rome\n3,Cy,Lima\n');
    const b = parseDelimited('ID,City,name,extra\n1,Oslo,Ann,x\n2,Paris,Bob,y\n4,Kyiv,Dee,z\n');
    const r = compareTables(a, b, { header: true, key: 0, ignoreCase: false, ignoreSpace: false });
    expect(r.columns).toEqual(['id', 'name', 'city', 'extra']);
    expect(r.rows.map((x) => x.status)).toEqual(['different', 'different', 'leftOnly', 'rightOnly']);
    expect(r.rows[1]!.diff).toEqual([false, false, true, true]);
    expect(r.rows[3]!.right).toEqual(['4', 'Dee', 'Kyiv', 'z']);
  });

  it('can ignore case and spaces, and compare by position', () => {
    const a = [['A  b '], ['x']];
    const b = [['a B'], ['y'], ['z']];
    const loose = compareTables(a, b, { header: false, key: -1, ignoreCase: true, ignoreSpace: true });
    expect(loose.rows.map((x) => x.status)).toEqual(['same', 'different', 'rightOnly']);
    expect(compareTables(a, b, { header: false, key: -1, ignoreCase: false, ignoreSpace: false }).counts.different).toBe(2);
  });
});

describe('three-way merge', () => {
  it('takes changes that do not overlap from both sides', () => {
    const r = merge3('ONE\ntwo\nthree', 'one\ntwo\nthree', 'one\ntwo\nTHREE');
    expect(openConflicts(r)).toBe(0);
    expect(mergedText(r)).toBe('ONE\ntwo\nTHREE');
  });

  it('leaves overlapping changes for the user', () => {
    const r = merge3('a\nmine\nc', 'a\nb\nc', 'a\ntheirs\nc');
    expect(openConflicts(r)).toBe(1);
    expect(mergedText(r)).toBe('a\n<<<<<<< left\nmine\n||||||| base\nb\n=======\ntheirs\n>>>>>>> right\nc');
    const pick = (choice: 'left' | 'right' | 'both' | 'base') => mergedText(r.map((x) => (x.kind === 'conflict' ? { ...x, choice } : x)));
    expect([pick('left'), pick('right'), pick('both'), pick('base')]).toEqual(['a\nmine\nc', 'a\ntheirs\nc', 'a\nmine\ntheirs\nc', 'a\nb\nc']);
  });

  it('does not call the same change on both sides a conflict', () => {
    expect(openConflicts(merge3('a\nX\nc', 'a\nb\nc', 'a\nX\nc'))).toBe(0);
  });
});

import { formatDuration } from '../src/shared/paths';
describe('time left', () => {
  it('is said in round, plain amounts', () => {
    expect([3, 22, 59, 90, 3000, 3700, 9000, -1, Infinity].map(formatDuration)).toEqual(['a few seconds', '20 seconds', '1 minute', '2 minutes', '50 minutes', '1 hour', '2 hours 30 minutes', '', '']);
  });
});
