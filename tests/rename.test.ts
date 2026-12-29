import { describe, expect, it } from 'vitest';
import { DEFAULT_RULE, planRename, renameSteps } from '../src/shared/rename';

const to = (names: string[], rule: object, others: string[] = []): string[] => planRename(names, { ...DEFAULT_RULE, ...rule }, others).rows.map((r) => r.to);

describe('renaming many files', () => {
  it('leaves names alone until a rule is given', () => {
    expect(to(['a.txt', 'README', '.gitignore', 'x.tar.gz'], {})).toEqual(['a.txt', 'README', '.gitignore', 'x.tar.gz']);
  });

  it('builds names from the name, the ending and a counter', () => {
    expect(to(['b.JPG', 'a.png', 'c'], { pattern: 'Trip [C] - [N].[E]', start: 9, step: 2, digits: 3 })).toEqual(['Trip 009 - b.JPG', 'Trip 011 - a.png', 'Trip 013 - c']);
  });

  it('finds and replaces, as plain text or as a pattern', () => {
    expect(to(['IMG_001.jpg', 'img_002.jpg'], { find: 'img_', replace: 'Photo $1 ' })).toEqual(['Photo $1 001.jpg', 'Photo $1 002.jpg']);
    expect(to(['IMG_001.jpg', 'img_002.jpg'], { find: 'img_', replace: 'p', matchCase: true })).toEqual(['IMG_001.jpg', 'p002.jpg']);
    expect(to(['2026-03-01 notes.txt'], { find: '(\\d+)-(\\d+)-(\\d+)', replace: '$3.$2.$1', regex: true })).toEqual(['01.03.2026 notes.txt']);
    expect(planRename(['a'], { ...DEFAULT_RULE, find: '(', regex: true }).error).toMatch(/valid pattern/);
  });

  it('changes the letters of the name but not of the ending', () => {
    expect(to(['my SUMMER trip.JPG'], { letters: 'title' })).toEqual(['My Summer Trip.JPG']);
    expect(to(['Hello.TXT'], { letters: 'upper' })).toEqual(['HELLO.TXT']);
    expect(to(['Hello.TXT'], { letters: 'lower' })).toEqual(['hello.TXT']);
  });

  it('points out names that cannot be used', () => {
    const problems = (names: string[], rule: object, others: string[] = []): (string | undefined)[] => planRename(names, { ...DEFAULT_RULE, ...rule }, others).rows.map((r) => r.problem);
    expect(problems(['a.txt', 'b.txt'], { pattern: 'same.[E]' })).toEqual(['Another file would get this same name.', 'Another file would get this same name.']);
    expect(problems(['a.txt', 'b.txt'], { pattern: 'x[C].[E]', digits: 1 }, ['a.txt', 'b.txt', 'X2.txt'])).toEqual([undefined, 'A file with this name is already here.']);
    expect(problems(['a.txt'], { pattern: 'a:b' })[0]).toMatch(/can't contain/);
    expect(problems(['a.txt'], { pattern: ' ' })[0]).toBe('The new name is empty.');
    // Taking the old name of a file that is itself being renamed is fine.
    expect(problems(['1', '2'], { pattern: '[C]', start: 2, digits: 1 }, ['1', '2'])).toEqual([undefined, undefined]);
  });

  it('orders the steps so a swap or a chain overwrites nothing', () => {
    expect(renameSteps([{ from: 'a', to: 'b' }, { from: 'c', to: 'c' }])).toEqual([['a', 'b']]);
    expect(renameSteps([{ from: 'a', to: 'A' }])).toEqual([['a', 'A']]);
    const steps = renameSteps([{ from: '1.txt', to: '2.txt' }, { from: '2.txt', to: '3.txt' }]);
    const files = new Set(['1.txt', '2.txt']);
    for (const [from, dest] of steps) {
      expect(files.has(from)).toBe(true);
      expect(files.has(dest)).toBe(false);
      files.delete(from);
      files.add(dest);
    }
    expect([...files].sort()).toEqual(['2.txt', '3.txt']);
  });
});
