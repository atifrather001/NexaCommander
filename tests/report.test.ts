import { describe, expect, it } from 'vitest';
import { compareTables } from '../src/shared/csv';
import { folderReport, lineDiff, tableReport, textReport } from '../src/shared/report';
import type { CmpResult } from '../src/shared/types';

const show = (a: string[], b: string[], key?: (s: string) => string): string => lineDiff(a, b, key).map((l) => `${l.kind === 'same' ? ' ' : l.kind === 'del' ? '-' : '+'}${l.text}`).join('|');

describe('line differences', () => {
  it('finds added, removed and changed lines', () => {
    expect(show(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(' a| b| c');
    expect(show(['a', 'b', 'c'], ['a', 'c'])).toBe(' a|-b| c');
    expect(show(['a', 'c'], ['a', 'b', 'c'])).toBe(' a|+b| c');
    expect(show(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(' a|-b|+x| c');
    expect(show([], ['a'])).toBe('+a');
    expect(show(['a'], [])).toBe('-a');
    expect(show(['x', 'a', 'b', 'c', 'y'], ['a', 'q', 'c', 'z'])).toBe('-x| a|-b|+q| c|-y|+z');
  });

  it('numbers the lines on each side', () => {
    expect(lineDiff(['a', 'b', 'c'], ['a', 'c', 'd']).map((l) => [l.ln, l.rn])).toEqual([[1, 1], [2, undefined], [3, 2], [undefined, 3]]);
  });

  it('can ignore case, and rebuilds either file from the result', () => {
    expect(show(['Hello', 'World'], ['hello', 'there'], (s) => s.toLowerCase())).toBe(' Hello|-World|+there');
    const a = Array.from({ length: 400 }, (_, i) => `line ${i % 37} ${i % 5}`);
    const b = a.filter((_, i) => i % 7).map((l, i) => (i % 11 ? l : `${l}!`));
    const d = lineDiff(a, b);
    expect(d.filter((l) => l.kind !== 'add').map((l) => l.text)).toEqual(a);
    // Lines that are the same carry the left file's text, which here equals the right's.
    expect(d.filter((l) => l.kind !== 'del').map((l) => l.text)).toEqual(b);
  });
});

describe('reports', () => {
  const when = new Date(2026, 0, 2, 3, 4);
  it('lists a folder comparison, with or without the files that match', () => {
    const side = { size: 2048, mtime: when.getTime() };
    const result: CmpResult = {
      files: 3,
      folders: 1,
      root: [
        { name: 'src', rel: 'src', isDir: true, status: 'different', left: side, right: side, children: [{ name: 'a<b>.js', rel: 'src/a<b>.js', isDir: false, status: 'different', left: side, right: side }, { name: 'same.js', rel: 'src/same.js', isDir: false, status: 'same', left: side, right: side }] },
        { name: 'old', rel: 'old', isDir: true, status: 'leftOnly', left: side, children: [{ name: 'x', rel: 'old/x', isDir: false, status: 'leftOnly', left: side }] },
      ],
    };
    const all = folderReport(result, '/l', '/r', false, when);
    expect(all).toContain('src/a&lt;b&gt;.js');
    expect(all).toContain('src/same.js');
    expect(all).toContain('<span>1 the same</span><span>1 different</span><span>1 only on the left</span>');
    const diff = folderReport(result, '/l', '/r', true, when);
    expect(diff).not.toContain('src/same.js');
    expect(diff).toContain('old/</td><td>Only on the left');
    expect(diff).not.toContain('old/x');
  });

  it('shows a text comparison side by side with some lines around each change', () => {
    const a = Array.from({ length: 30 }, (_, i) => `row ${i + 1}`);
    const b = a.map((l, i) => (i === 14 ? 'row <15> changed' : l));
    const html = textReport('a.txt', 'b.txt', a.join('\n'), `${b.join('\r\n')}\r\n`, { ignoreCase: false, ignoreSpace: false, context: 2 }, when);
    expect(html).toContain('<td class="ln">15</td><td class="code mono del">row 15</td><td class="ln">15</td><td class="code mono add">row &lt;15&gt; changed</td>');
    expect(html).toContain('12 lines the same');
    expect(html).toContain('13 lines the same');
    expect(html).not.toContain('>row 12<');
    expect(html).toContain('>row 13<');
    expect(textReport('a', 'b', 'x  y\n', 'X y\n', { ignoreCase: true, ignoreSpace: true, context: 3 }, when)).toContain('The two files match');
  });

  it('shows a table comparison', () => {
    const r = compareTables([['id', 'v'], ['1', 'a'], ['2', 'b']], [['id', 'v'], ['1', 'a'], ['2', 'c'], ['3', 'd']], { header: true, key: 0, ignoreCase: false, ignoreSpace: false });
    const html = tableReport(r, 'a.csv', 'b.csv', true, when);
    expect(html).toContain('<s>b</s> <span class="add">c</span>');
    expect(html).toContain('<td class="add">3</td>');
    expect(html).not.toContain('<td>a</td>');
  });
});
