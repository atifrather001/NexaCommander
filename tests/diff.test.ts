import { describe, expect, it } from 'vitest';
import { looseDiff } from '../src/renderer/lib/cm';

describe('text compare options', () => {
  const ranges = (a: string, b: string, ignoreCase: boolean, ignoreSpace: boolean): string[] => looseDiff(ignoreCase, ignoreSpace)!(a, b).map((c) => `${a.slice(c.fromA, c.toA)}|${b.slice(c.fromB, c.toB)}`);

  it('is off when nothing is ignored', () => {
    expect(looseDiff(false, false)).toBeUndefined();
  });

  it('ignores case', () => {
    expect(ranges('Hello World', 'hello world', true, false)).toEqual([]);
    expect(ranges('Hello World', 'hello there', true, false).length).toBeGreaterThan(0);
  });

  it('ignores spaces and tabs, and still points at the real change', () => {
    expect(ranges('a  =  1;\n\tb = 2;', 'a = 1;\n    b = 2;', false, true)).toEqual([]);
    expect(ranges('x   = 1\ny = 2', 'x = 1\ny = 3', false, true)).toEqual(['2|3']);
  });
});
