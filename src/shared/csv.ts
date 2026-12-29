// Delimited text (CSV, TSV) parsing and table comparison.
export function detectDelimiter(text: string): string {
  const head = text.slice(0, 20000).split(/\r?\n/).slice(0, 10);
  let best = ',';
  let score = 0;
  for (const d of [',', '\t', ';', '|']) {
    const counts = head.map((l) => l.split(d).length - 1);
    const s = Math.min(...counts) > 0 ? counts.reduce((a, b) => a + b, 0) : 0;
    if (s > score) [best, score] = [d, s];
  }
  return best;
}

export function parseDelimited(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export interface TableOptions {
  header: boolean;
  /** Column of the left table that identifies a row, or -1 to compare rows by position. */
  key: number;
  ignoreCase: boolean;
  ignoreSpace: boolean;
}

export interface TableRow {
  status: 'same' | 'different' | 'leftOnly' | 'rightOnly';
  left?: string[];
  right?: string[];
  /** For each shown column, whether the two cells differ. */
  diff: boolean[];
}

export interface TableResult {
  columns: string[];
  rows: TableRow[];
  counts: Record<TableRow['status'], number>;
}

const norm = (s: string, o: TableOptions): string => {
  let v = s;
  if (o.ignoreSpace) v = v.trim().replace(/\s+/g, ' ');
  if (o.ignoreCase) v = v.toLowerCase();
  return v;
};

/** Compares two tables. With a header row, columns are lined up by name (ignoring case and spaces), not position. */
export function compareTables(a: string[][], b: string[][], o: TableOptions): TableResult {
  const width = (t: string[][]): number => t.reduce((w, r) => Math.max(w, r.length), 0);
  let columns: string[];
  let mapB: number[]; // for each shown column, its index on the right, or -1
  let mapA: number[];
  if (o.header && a.length && b.length) {
    const ha = a[0]!;
    const hb = b[0]!;
    const keyOf = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const used = new Set<number>();
    columns = [...ha];
    mapA = ha.map((_, i) => i);
    mapB = ha.map((h) => {
      const j = hb.findIndex((x, k) => !used.has(k) && keyOf(x) === keyOf(h));
      if (j >= 0) used.add(j);
      return j;
    });
    hb.forEach((h, j) => {
      if (used.has(j)) return;
      columns.push(h);
      mapA.push(-1);
      mapB.push(j);
    });
  } else {
    const w = Math.max(width(a), width(b));
    columns = Array.from({ length: w }, (_, i) => `Column ${i + 1}`);
    mapA = columns.map((_, i) => i);
    mapB = columns.map((_, i) => i);
  }
  const ra = o.header ? a.slice(1) : a;
  const rb = o.header ? b.slice(1) : b;
  const shape = (r: string[], map: number[]): string[] => map.map((i) => (i < 0 ? '' : (r[i] ?? '')));
  const rows: TableRow[] = [];
  const pair = (l?: string[], r?: string[]): void => {
    if (l && r) {
      const diff = columns.map((_, c) => norm(l[c]!, o) !== norm(r[c]!, o));
      rows.push({ status: diff.some(Boolean) ? 'different' : 'same', left: l, right: r, diff });
    } else rows.push({ status: l ? 'leftOnly' : 'rightOnly', left: l, right: r, diff: columns.map(() => true) });
  };
  if (o.key < 0) {
    for (let i = 0; i < Math.max(ra.length, rb.length); i++) pair(ra[i] && shape(ra[i]!, mapA), rb[i] && shape(rb[i]!, mapB));
  } else {
    const k = Math.min(o.key, columns.length - 1);
    const right = new Map<string, string[][]>();
    for (const r of rb) {
      const s = shape(r, mapB);
      const id = norm(s[k] ?? '', o);
      right.set(id, [...(right.get(id) ?? []), s]);
    }
    for (const r of ra) {
      const s = shape(r, mapA);
      const q = right.get(norm(s[k] ?? '', o));
      pair(s, q?.shift());
    }
    for (const q of right.values()) for (const s of q) pair(undefined, s);
  }
  const counts = { same: 0, different: 0, leftOnly: 0, rightOnly: 0 };
  for (const r of rows) counts[r.status]++;
  return { columns, rows, counts };
}
