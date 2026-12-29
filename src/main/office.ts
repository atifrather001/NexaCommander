// Reads Excel workbooks (.xlsx, .xlsm) as tables and Word documents (.docx) as plain text, for comparing.
// Both are zip files of XML, so nothing beyond the zip reader is needed. They are only read, never written.
import { parseDelimited } from '../shared/csv';
import { isExcelName } from '../shared/paths';
import type { TableFile, TableSheet } from '../shared/types';
import { readText } from './textfile';
import { readZipEntries } from './zip';

const MAX_ROWS = 300_000;

export function unescapeXml(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e]!;
  });
}

const attr = (tag: string, name: string): string | undefined => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];

/** All the text inside the <t> elements of a piece of XML. */
function tText(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += m[1] ?? '';
  return unescapeXml(out);
}

/** "BC12" gives column 54 (counting from 0). */
export function columnIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateFormat = (code: string): boolean => /[dmyhs]/i.test(code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '')) && !/general/i.test(code);

/** For each cell style, whether it shows the number as a date or time. */
function dateStyles(styles: string | undefined): boolean[] {
  if (!styles) return [];
  const custom = new Map<number, boolean>();
  for (const m of styles.matchAll(/<numFmt\b([^>]*)>/g)) custom.set(Number(attr(m[1]!, 'numFmtId')), isDateFormat(unescapeXml(attr(m[1]!, 'formatCode') ?? '')));
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  return [...xfs.matchAll(/<xf\b([^>]*)>/g)].map((m) => {
    const id = Number(attr(m[1]!, 'numFmtId') ?? 0);
    return custom.get(id) ?? BUILTIN_DATE.has(id);
  });
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** An Excel day number as "2026-03-01", with the time when there is one. */
export function excelDate(serial: number, date1904 = false): string {
  const ms = Math.round((serial - (date1904 ? -1462 : 0)) * 86400) * 1000 + Date.UTC(1899, 11, 30);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const time = d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : '';
  if (serial < 1) return time || '00:00:00';
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return time ? `${date} ${time}` : date;
}

/** Numbers are stored as binary fractions; show 0.3 rather than 0.30000000000000004. */
const tidyNumber = (v: string): string => (v.length > 15 && /^-?[\d.]+(E[-+]?\d+)?$/i.test(v) ? String(parseFloat(Number(v).toPrecision(15))) : v);

function parseSheet(xml: string, shared: string[], isDate: boolean[], date1904: boolean): string[][] {
  const rows: string[][] = [];
  const data = /<sheetData\b[^>]*>([\s\S]*)<\/sheetData>/.exec(xml)?.[1] ?? '';
  let next = 0;
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1]!, 'r'));
    const at = Number.isInteger(r) && r > 0 ? r - 1 : next;
    if (at >= MAX_ROWS) break;
    while (rows.length < at) rows.push([]); // rows left out of the file are empty rows
    const row: string[] = [];
    let col = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = cm[1]!;
      const body = cm[2] ?? '';
      const ref = attr(tag, 'r');
      if (ref) col = Math.max(0, columnIndex(ref));
      const type = attr(tag, 't');
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 'inlineStr') value = tText(body);
      else if (raw === undefined) value = '';
      else if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'str' || type === 'e') value = unescapeXml(raw);
      else if (isDate[Number(attr(tag, 's') ?? -1)] && raw !== '' && !Number.isNaN(Number(raw))) value = excelDate(Number(raw), date1904);
      else value = tidyNumber(raw);
      if (value !== '') {
        while (row.length < col) row.push('');
        row[col] = value;
      }
      col++;
    }
    rows[at] = row;
    next = at + 1;
  }
  while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
  return rows;
}

export async function readXlsx(path: string): Promise<TableSheet[]> {
  const files = await readZipEntries(path, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/i.test(n));
  const text = (name: string): string | undefined => files.get(name)?.toString('utf8');
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('Not an Excel workbook.');
  const rels = new Map<string, string>();
  for (const m of (text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b([^>]*)>/g)) {
    const target = attr(m[1]!, 'Target') ?? '';
    rels.set(attr(m[1]!, 'Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const sst = text('xl/sharedStrings.xml') ?? '';
  const shared = [...sst.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => tText((m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')));
  const isDate = dateStyles(text('xl/styles.xml'));
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbook);
  const sheets: TableSheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*)>/g)) {
    const file = rels.get(attr(m[1]!, 'r:id') ?? '');
    const xml = file && text(file);
    if (!xml) continue; // chart sheets and the like have no cells
    sheets.push({ name: unescapeXml(attr(m[1]!, 'name') ?? `Sheet ${sheets.length + 1}`), rows: parseSheet(xml, shared, isDate, date1904) });
  }
  if (!sheets.length) throw new Error('The workbook has no sheets with cells.');
  return sheets;
}

/** The text of a Word document: one line per paragraph, table cells included. Formatting and pictures are left out. */
export async function readDocx(path: string): Promise<string> {
  const files = await readZipEntries(path, (n) => n === 'word/document.xml');
  const xml = files.get('word/document.xml')?.toString('utf8');
  if (xml === undefined) throw new Error('Not a Word document.');
  const body = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? '';
  const lines: string[] = [];
  for (const p of body.matchAll(/<w:p\/>|<w:p[ >][\s\S]*?<\/w:p>/g)) {
    let line = '';
    for (const m of p[0].matchAll(/<w:t\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:t>)|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<w:delText\b[\s\S]*?<\/w:delText>/g)) {
      if (m[0].startsWith('<w:tab')) line += '\t';
      else if (m[0].startsWith('<w:br') || m[0].startsWith('<w:cr')) line += '\n';
      else if (m[0].startsWith('<w:delText')) continue; // text deleted with change tracking on
      else line += unescapeXml(m[1] ?? '');
    }
    lines.push(line);
  }
  return `${lines.join('\n')}\n`;
}

/** Anything Table Compare can open: an Excel workbook, or delimited text as one sheet. */
export async function readTable(path: string): Promise<TableFile> {
  try {
    if (isExcelName(path)) return { sheets: await readXlsx(path), excel: true };
    const f = await readText(path);
    if (f.binary) return { sheets: [], error: 'binary', excel: false };
    return { sheets: [{ name: '', rows: parseDelimited(f.text) }], excel: false };
  } catch {
    return { sheets: [], error: isExcelName(path) ? 'binary' : 'unreadable', excel: isExcelName(path) };
  }
}
