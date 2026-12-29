// Comparison reports: one self-contained web page that can be saved, sent or printed.
import type { TableResult } from './csv';
import { formatDate, formatSize } from './paths';
import type { CmpNode, CmpResult, CmpStatus } from './types';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CSS = `
body{font:13px/1.45 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#1b2430;background:#fff;margin:24px}
h1{font-size:20px;margin:0 0 4px}
.meta{color:#5a6675;margin:0 0 14px}
.meta b{color:#1b2430;font-weight:600}
.sides{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0 0 12px}
.sides span{color:#5a6675}
.sides code,td.mono,pre{font-family:ui-monospace,"SF Mono",Consolas,"JetBrains Mono",monospace;font-size:12px}
.sum{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
.sum span{border:1px solid #d5dbe3;border-radius:999px;padding:2px 10px}
table{border-collapse:collapse;width:100%}
th{text-align:left;border-bottom:2px solid #c9d1dc;padding:4px 8px;color:#5a6675;font-weight:600}
td{border-bottom:1px solid #e6eaf0;padding:3px 8px;vertical-align:top}
td.num{text-align:right;white-space:nowrap}
td.ln{text-align:right;color:#8793a3;width:1%;white-space:nowrap;user-select:none}
td.code{white-space:pre-wrap;word-break:break-word;width:50%}
tr.gap td{background:#f3f5f8;color:#8793a3;text-align:center;font-style:italic}
.diff{background:#fff4d6}.left{background:#ffe3e0}.right{background:#dff5e3}
.del{background:#ffe3e0}.add{background:#dff5e3}
td.del s{text-decoration:line-through;color:#a12a1f}
.none{color:#8793a3}
footer{margin-top:18px;color:#8793a3;font-size:11px}
@media print{body{margin:0}tr{break-inside:avoid}}
`;

function page(title: string, left: string, right: string, summary: string[], body: string, made: Date): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<h1>${esc(title)}</h1>
<p class="meta">Made on <b>${esc(formatDate(made.getTime()))}</b> with NexaCommander</p>
<div class="sides"><span>Left</span><code>${esc(left)}</code><span>Right</span><code>${esc(right)}</code></div>
<div class="sum">${summary.map((s) => `<span>${esc(s)}</span>`).join('')}</div>
${body}
<footer>NexaCommander, an app by NexaSecure Cloud and AI</footer>
</body></html>
`;
}

const STATUS: Record<CmpStatus, [label: string, cls: string]> = {
  same: ['Same', ''],
  different: ['Different', 'diff'],
  leftNewer: ['Left is newer', 'diff'],
  rightNewer: ['Right is newer', 'diff'],
  leftOnly: ['Only on the left', 'left'],
  rightOnly: ['Only on the right', 'right'],
};

/** Every file and folder that was compared; with `onlyDifferences`, the ones that match are left out. */
export function folderReport(result: CmpResult, left: string, right: string, onlyDifferences: boolean, made = new Date()): string {
  const count: Record<CmpStatus, number> = { same: 0, different: 0, leftNewer: 0, rightNewer: 0, leftOnly: 0, rightOnly: 0 };
  const rows: string[] = [];
  const walk = (nodes: CmpNode[]): void => {
    for (const n of nodes) {
      const show = !onlyDifferences || n.status !== 'same';
      if (show && (!n.isDir || !n.children?.length || n.status === 'leftOnly' || n.status === 'rightOnly')) {
        const [label, cls] = STATUS[n.status];
        const side = (s: CmpNode['left']): string => (s ? `<td class="num">${n.isDir ? 'Folder' : esc(formatSize(s.size))}</td><td class="num">${esc(formatDate(s.mtime))}</td>` : '<td class="none" colspan="2">not there</td>');
        rows.push(`<tr class="${cls}"><td class="mono">${esc(n.rel)}${n.isDir ? '/' : ''}</td><td>${label}</td>${side(n.left)}${side(n.right)}</tr>`);
      }
      // A folder that is on one side only is one line; its contents would only repeat that.
      if (n.isDir && n.children && n.status !== 'leftOnly' && n.status !== 'rightOnly') walk(n.children);
    }
  };
  walk(result.root);
  const tally = (nodes: CmpNode[]): void => nodes.forEach((n) => (n.isDir ? tally(n.children ?? []) : count[n.status]++));
  tally(result.root);
  const diff = count.different + count.leftNewer + count.rightNewer;
  const summary = [`${count.same} the same`, `${diff} different`, `${count.leftOnly} only on the left`, `${count.rightOnly} only on the right`];
  const body = rows.length
    ? `<table><thead><tr><th>Name</th><th>Result</th><th>Left size</th><th>Left changed</th><th>Right size</th><th>Right changed</th></tr></thead><tbody>\n${rows.join('\n')}\n</tbody></table>`
    : '<p>The two folders match. There are no differences to list.</p>';
  return page(onlyDifferences ? 'Folder comparison: differences' : 'Folder comparison', left, right, summary, body, made);
}

export interface DiffLine {
  kind: 'same' | 'del' | 'add';
  text: string;
  /** Line number on the left (same, del) and on the right (same, add). */
  ln?: number;
  rn?: number;
}

/** A line-by-line difference (Myers). `key` turns a line into what is compared, for ignoring case or spaces. */
export function lineDiff(a: string[], b: string[], key: (s: string) => string = (s) => s): DiffLine[] {
  const ka = a.map(key);
  const kb = b.map(key);
  let start = 0;
  while (start < a.length && start < b.length && ka[start] === kb[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && ka[endA - 1] === kb[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) out.push({ kind: 'same', text: a[i]!, ln: i + 1, rn: i + 1 });
  const middle: DiffLine[] = [];
  const max = n + m;
  const trace: Int32Array[] = [];
  let found = -1;
  // Past this much work the files are too unlike for a neat answer; show one side out, the other in.
  const limit = Math.min(max, 6000);
  let v = new Int32Array(2 * limit + 3);
  outer: for (let d = 0; d <= limit; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const at = k + limit + 1;
      let x = k === -d || (k !== d && v[at - 1]! < v[at + 1]!) ? v[at + 1]! : v[at - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && ka[start + x] === kb[start + y]) {
        x++;
        y++;
      }
      v[at] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) {
    for (let i = 0; i < n; i++) middle.push({ kind: 'del', text: a[start + i]!, ln: start + i + 1 });
    for (let j = 0; j < m; j++) middle.push({ kind: 'add', text: b[start + j]!, rn: start + j + 1 });
  } else {
    let x = n;
    let y = m;
    for (let d = found; d > 0; d--) {
      const prev = trace[d]!;
      const k = x - y;
      const at = k + limit + 1;
      const down = k === -d || (k !== d && prev[at - 1]! < prev[at + 1]!);
      const px = down ? prev[at + 1]! : prev[at - 1]!;
      const py = px - (down ? k + 1 : k - 1);
      while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) {
        x--;
        y--;
        middle.push({ kind: 'same', text: a[start + x]!, ln: start + x + 1, rn: start + y + 1 });
      }
      if (down) {
        y--;
        middle.push({ kind: 'add', text: b[start + y]!, rn: start + y + 1 });
      } else {
        x--;
        middle.push({ kind: 'del', text: a[start + x]!, ln: start + x + 1 });
      }
    }
    while (x > 0 && y > 0) {
      x--;
      y--;
      middle.push({ kind: 'same', text: a[start + x]!, ln: start + x + 1, rn: start + y + 1 });
    }
    middle.reverse();
  }
  // Within a run of changes, show what went before what came.
  for (let i = 0; i < middle.length; ) {
    if (middle[i]!.kind === 'same') {
      out.push(middle[i++]!);
      continue;
    }
    let j = i;
    while (j < middle.length && middle[j]!.kind !== 'same') j++;
    const run = middle.slice(i, j);
    out.push(...run.filter((l) => l.kind === 'del'), ...run.filter((l) => l.kind === 'add'));
    i = j;
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) out.push({ kind: 'same', text: a[i]!, ln: i + 1, rn: j + 1 });
  return out;
}

export interface TextReportOptions {
  ignoreCase: boolean;
  ignoreSpace: boolean;
  /** Lines to show around each change; -1 shows the whole file. */
  context: number;
}

export function textReport(left: string, right: string, textA: string, textB: string, o: TextReportOptions, made = new Date()): string {
  const lines = (t: string): string[] => {
    const l = t.split(/\r\n|\r|\n/);
    if (l[l.length - 1] === '') l.pop();
    return l;
  };
  const key = (s: string): string => {
    let k = o.ignoreSpace ? s.replace(/[ \t]+/g, '') : s;
    if (o.ignoreCase) k = k.toLowerCase();
    return k;
  };
  const diff = lineDiff(lines(textA), lines(textB), key);
  const keep = new Uint8Array(diff.length);
  if (o.context < 0) keep.fill(1);
  else diff.forEach((l, i) => l.kind !== 'same' && keep.fill(1, Math.max(0, i - o.context), Math.min(diff.length, i + o.context + 1)));
  const rows: string[] = [];
  let skipped = 0;
  const flush = (): void => {
    if (skipped) rows.push(`<tr class="gap"><td colspan="4">${skipped} line${skipped === 1 ? '' : 's'} the same</td></tr>`);
    skipped = 0;
  };
  for (let i = 0; i < diff.length; ) {
    const l = diff[i]!;
    if (!keep[i]) {
      skipped++;
      i++;
      continue;
    }
    flush();
    if (l.kind === 'same') {
      rows.push(`<tr><td class="ln">${l.ln}</td><td class="code mono">${esc(l.text)}</td><td class="ln">${l.rn}</td><td class="code mono">${esc(diff[i]!.text)}</td></tr>`);
      i++;
      continue;
    }
    // Pair removed lines with added ones, side by side.
    let j = i;
    while (j < diff.length && diff[j]!.kind === 'del') j++;
    let k = j;
    while (k < diff.length && diff[k]!.kind === 'add') k++;
    const dels = diff.slice(i, j);
    const adds = diff.slice(j, k);
    for (let r = 0; r < Math.max(dels.length, adds.length); r++) {
      const d = dels[r];
      const a = adds[r];
      rows.push(`<tr>${d ? `<td class="ln">${d.ln}</td><td class="code mono del">${esc(d.text) || '&nbsp;'}</td>` : '<td class="ln"></td><td class="code"></td>'}${a ? `<td class="ln">${a.rn}</td><td class="code mono add">${esc(a.text) || '&nbsp;'}</td>` : '<td class="ln"></td><td class="code"></td>'}</tr>`);
    }
    i = k;
  }
  flush();
  const removed = diff.filter((l) => l.kind === 'del').length;
  const added = diff.filter((l) => l.kind === 'add').length;
  const summary = removed + added ? [`${removed} line${removed === 1 ? '' : 's'} only on the left`, `${added} line${added === 1 ? '' : 's'} only on the right`] : ['The two files match'];
  if (o.ignoreCase) summary.push('Ignoring case');
  if (o.ignoreSpace) summary.push('Ignoring spaces');
  const body = removed + added || o.context < 0 ? `<table><tbody>\n${rows.join('\n')}\n</tbody></table>` : '<p>There are no differences to list.</p>';
  return page('Text comparison', left, right, summary, body, made);
}

export function tableReport(result: TableResult, left: string, right: string, onlyDifferences: boolean, made = new Date()): string {
  const rows = result.rows.filter((r) => !onlyDifferences || r.status !== 'same');
  const label = { same: '=', different: '≠', leftOnly: '«', rightOnly: '»' } as const;
  const cell = (r: (typeof rows)[number], c: number): string => {
    const l = r.left?.[c] ?? '';
    const rt = r.right?.[c] ?? '';
    if (r.status === 'leftOnly') return `<td class="del">${esc(l)}</td>`;
    if (r.status === 'rightOnly') return `<td class="add">${esc(rt)}</td>`;
    if (r.status === 'different' && r.diff[c]) return `<td class="del"><s>${esc(l) || '(empty)'}</s> <span class="add">${esc(rt) || '(empty)'}</span></td>`;
    return `<td>${esc(l || rt)}</td>`;
  };
  const c = result.counts;
  const summary = [`${c.same} rows the same`, `${c.different} changed`, `${c.leftOnly} only on the left`, `${c.rightOnly} only on the right`];
  const body = rows.length
    ? `<table><thead><tr><th></th>${result.columns.map((h, i) => `<th>${esc(h || `Column ${i + 1}`)}</th>`).join('')}</tr></thead><tbody>\n${rows.map((r) => `<tr><td>${label[r.status]}</td>${result.columns.map((_, i) => cell(r, i)).join('')}</tr>`).join('\n')}\n</tbody></table>`
    : '<p>The two tables match. There are no differences to list.</p>';
  return page(onlyDifferences ? 'Table comparison: differences' : 'Table comparison', left, right, summary, body, made);
}
