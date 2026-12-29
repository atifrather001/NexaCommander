// Three-way text merge: both sides' changes against a common ancestor. Changes that don't overlap are taken
// automatically; overlapping ones become conflicts for the user to settle.
import { diff3Merge } from 'node-diff3';

export type Choice = 'left' | 'right' | 'both' | 'base';

export type Region =
  | { kind: 'ok'; lines: string[] }
  | { kind: 'conflict'; left: string[]; base: string[]; right: string[]; choice: Choice | null };

export const splitLines = (text: string): string[] => text.split(/\r?\n/);

export function merge3(left: string, base: string, right: string): Region[] {
  const blocks = diff3Merge(splitLines(left), splitLines(base), splitLines(right), { excludeFalseConflicts: true });
  return blocks.map((b): Region => (b.ok ? { kind: 'ok', lines: b.ok } : { kind: 'conflict', left: b.conflict!.a, base: b.conflict!.o, right: b.conflict!.b, choice: null }));
}

export function chosenLines(r: Extract<Region, { kind: 'conflict' }>): string[] | null {
  switch (r.choice) {
    case 'left':
      return r.left;
    case 'right':
      return r.right;
    case 'base':
      return r.base;
    case 'both':
      return [...r.left, ...r.right];
    default:
      return null;
  }
}

/** The merged text. Conflicts not settled yet are written with the usual <<<<<<< markers. */
export function mergedText(regions: Region[], eol = '\n'): string {
  const out: string[] = [];
  for (const r of regions) {
    if (r.kind === 'ok') out.push(...r.lines);
    else out.push(...(chosenLines(r) ?? ['<<<<<<< left', ...r.left, '||||||| base', ...r.base, '=======', ...r.right, '>>>>>>> right']));
  }
  return out.join(eol);
}

export const openConflicts = (regions: Region[]): number => regions.filter((r) => r.kind === 'conflict' && r.choice === null).length;
