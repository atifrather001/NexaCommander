// Renaming many files at once: works out every new name before anything is touched.

export interface RenameRule {
  /** [N] is the name without its ending, [E] the ending, [C] a counter. */
  pattern: string;
  find: string;
  replace: string;
  regex: boolean;
  matchCase: boolean;
  letters: 'keep' | 'lower' | 'upper' | 'title';
  start: number;
  step: number;
  digits: number;
}

export interface RenameRow {
  from: string;
  to: string;
  /** Why this row can't be renamed, in plain words. */
  problem?: string;
}

export const DEFAULT_RULE: RenameRule = { pattern: '[N].[E]', find: '', replace: '', regex: false, matchCase: false, letters: 'keep', start: 1, step: 1, digits: 2 };

const split = (name: string): [string, string] => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot + 1)] : [name, ''];
};
const title = (s: string): string => s.toLowerCase().replace(/(^|[\s_\-.(])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The new name for each of `names`. `others` are the names staying in the folder, which must not be overwritten. */
export function planRename(names: string[], rule: RenameRule, others: string[] = []): { rows: RenameRow[]; error?: string } {
  let finder: RegExp | null = null;
  if (rule.find) {
    try {
      finder = new RegExp(rule.regex ? rule.find : escapeRe(rule.find), rule.matchCase ? 'gu' : 'giu');
    } catch {
      return { rows: names.map((from) => ({ from, to: from })), error: "The text to find isn't a valid pattern." };
    }
  }
  const rows: RenameRow[] = names.map((from, i) => {
    const [stem, ext] = split(from);
    const counter = String(rule.start + i * rule.step).padStart(Math.max(1, rule.digits), '0');
    let to = (rule.pattern || '[N].[E]').replace(/\[([NEC])\]/gi, (_m, t: string) => (t.toUpperCase() === 'N' ? stem : t.toUpperCase() === 'E' ? ext : counter));
    if (finder) to = rule.regex ? to.replace(finder, rule.replace) : to.replace(finder, () => rule.replace);
    to = to.replace(/\.+$/, '').trim();
    if (rule.letters !== 'keep') {
      const [s, e] = split(to);
      const fixed = rule.letters === 'lower' ? s.toLowerCase() : rule.letters === 'upper' ? s.toUpperCase() : title(s);
      to = e ? `${fixed}.${e}` : fixed;
    }
    const row: RenameRow = { from, to };
    if (!to) row.problem = 'The new name is empty.';
    else if (/[\\/:*?"<>|]/.test(to)) row.problem = 'A name can\'t contain \\ / : * ? " < > |';
    return row;
  });
  // Two files can't end up with one name, and a file that stays must not be replaced.
  const fold = (s: string): string => s.toLowerCase();
  const count = new Map<string, number>();
  for (const r of rows) count.set(fold(r.to), (count.get(fold(r.to)) ?? 0) + 1);
  const moving = new Set(names.map(fold));
  const staying = new Set(others.map(fold).filter((n) => !moving.has(n)));
  for (const r of rows) {
    if (r.problem) continue;
    if (count.get(fold(r.to))! > 1) r.problem = 'Another file would get this same name.';
    else if (staying.has(fold(r.to))) r.problem = 'A file with this name is already here.';
  }
  return { rows };
}

/**
 * The renames to carry out, in order. When a new name is another file's old name (a swap or a
 * chain), every file is first moved to a spare name, so nothing is overwritten on the way.
 */
export function renameSteps(rows: RenameRow[]): [from: string, to: string][] {
  const work = rows.filter((r) => r.from !== r.to);
  const olds = new Set(work.map((r) => r.from.toLowerCase()));
  const clash = work.some((r) => r.from.toLowerCase() !== r.to.toLowerCase() && olds.has(r.to.toLowerCase()));
  if (!clash) return work.map((r) => [r.from, r.to]);
  const spare = (r: RenameRow, i: number): string => `.nexa-rename-${i}-${r.from}`;
  return [...work.map((r, i): [string, string] => [r.from, spare(r, i)]), ...work.map((r, i): [string, string] => [spare(r, i), r.to])];
}
