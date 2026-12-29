// Excel and Word reading against small files built here, and the Windows drive list.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseWindowsDrives } from '../src/main/fsops';
import { columnIndex, excelDate, readDocx, readTable, readXlsx, unescapeXml } from '../src/main/office';
import { readText } from '../src/main/textfile';
import { pageLines, readPdf } from '../src/main/pdf';
import { makeDocx, makePdf, makeXlsx } from './office-files';

const dir = mkdtempSync(join(tmpdir(), 'nexacommander-office-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('Excel workbooks', () => {
  it('reads every sheet, with text, numbers, dates, formulas and gaps', async () => {
    const file = join(dir, 'book.xlsx');
    await makeXlsx(file);
    const sheets = await readXlsx(file);
    expect(sheets.map((s) => s.name)).toEqual(['People & Co', 'Second']);
    expect(sheets[0]!.rows).toEqual([
      ['id', 'name', 'joined', 'score'],
      ['1', 'Ann <A&B>', '2026-03-01', '0.3'],
      ['2', 'Bob', '2026-03-01 13:30:00', '42'],
      [],
      ['4', '', 'TRUE', 'inline text', '', 'far'],
    ]);
    expect(sheets[1]!.rows).toEqual([['only', 'sheet two']]);
  });

  it('opens through Table Compare, and says so when a file is not a workbook', async () => {
    const file = join(dir, 'book2.xlsx');
    await makeXlsx(file);
    const t = await readTable(file);
    expect([t.excel, t.sheets.length, t.error]).toEqual([true, 2, undefined]);
    const fake = join(dir, 'fake.xlsx');
    writeFileSync(fake, 'not a zip at all');
    expect((await readTable(fake)).error).toBe('binary');
    const csv = join(dir, 'a.csv');
    writeFileSync(csv, 'a,b\n1,2\n');
    expect(await readTable(csv)).toEqual({ sheets: [{ name: '', rows: [['a', 'b'], ['1', '2']] }], excel: false });
  });

  it('converts cell references, dates and XML escapes', () => {
    expect([columnIndex('A1'), columnIndex('Z9'), columnIndex('AA10'), columnIndex('BC12')]).toEqual([0, 25, 26, 54]);
    expect([excelDate(46082), excelDate(46082.5), excelDate(0.25), excelDate(1)]).toEqual(['2026-03-01', '2026-03-01 12:00:00', '06:00:00', '1899-12-31']);
    expect(unescapeXml('a &amp; b &lt;c&gt; &#65;&#x42; &quot;q&quot;')).toBe('a & b <c> AB "q"');
  });
});

describe('Word documents', () => {
  it('reads paragraphs, tabs, line breaks and table cells as text', async () => {
    const file = join(dir, 'doc.docx');
    await makeDocx(file, ['Hello <world> & all', 'Second\tline', '', 'Cell one', 'Cell two']);
    expect(await readDocx(file)).toBe('Hello <world> & all\nSecond\tline\n\nCell one\nCell two\n');
    const f = await readText(file);
    expect(f).toMatchObject({ converted: 'Word document', binary: false, text: 'Hello <world> & all\nSecond\tline\n\nCell one\nCell two\n' });
  });

  it('treats a file that only has the name as binary', async () => {
    const fake = join(dir, 'fake.docx');
    writeFileSync(fake, Buffer.from([0x50, 0x4b, 0, 0, 1, 2, 3]));
    expect((await readText(fake)).binary).toBe(true);
  });
});

describe('PDF files', () => {
  it('reads the text of every page', async () => {
    const file = join(dir, 'two.pdf');
    writeFileSync(file, makePdf([['Invoice 42', 'Total: 100 (paid)'], ['Second page']]));
    expect(await readPdf(file)).toBe('----- Page 1 of 2 -----\nInvoice 42\nTotal: 100 (paid)\n\n----- Page 2 of 2 -----\nSecond page\n');
    expect(await readText(file)).toMatchObject({ converted: 'PDF document', binary: false });
  });

  it('treats a file that only has the name as binary', async () => {
    const fake = join(dir, 'fake.pdf');
    writeFileSync(fake, Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2, 3]));
    expect((await readText(fake)).binary).toBe(true);
  });

  it('puts pieces of text into lines, with spaces and column gaps', () => {
    const at = (str: string, x: number, y: number, width: number): object => ({ str, width, transform: [10, 0, 0, 10, x, y] });
    expect(pageLines([at('world', 132, 700, 25), at('Hello', 100, 700.5, 28), at('below', 100, 680, 26), at('col2', 300, 680, 20), at('lo', 128, 660, 10), at('Hel', 110, 660, 18), at(' ', 0, 0, 3)])).toEqual(['Hello world', 'below\tcol2', 'Hello']);
  });
});

describe('Windows drives', () => {
  it('names local drives by their label and network drives by their share', () => {
    const json = JSON.stringify([
      { DeviceID: 'C:', VolumeName: 'Windows', ProviderName: null, DriveType: 3 },
      { DeviceID: 'Z:', VolumeName: 'data', ProviderName: '\\\\nas\\projects', DriveType: 4 },
      { DeviceID: 'D:', VolumeName: '', ProviderName: null, DriveType: 5 },
      { DeviceID: 'E:', VolumeName: null, ProviderName: null, DriveType: 2 },
      { DeviceID: 'Y:', VolumeName: null, ProviderName: null, DriveType: 4 },
    ]);
    expect(parseWindowsDrives(json).map((d) => [d.name, d.path, d.label, d.network])).toEqual([
      ['C:', 'C:\\', 'Windows', false],
      ['D:', 'D:\\', 'CD or DVD drive', false],
      ['E:', 'E:\\', 'Removable drive', false],
      ['Y:', 'Y:\\', 'Network drive', true],
      ['Z:', 'Z:\\', '\\\\nas\\projects', true],
    ]);
  });

  it('copes with one drive (not a list) and with nothing', () => {
    expect(parseWindowsDrives('{"DeviceID":"C:","VolumeName":"OS","DriveType":3}')).toHaveLength(1);
    expect(parseWindowsDrives('')).toEqual([]);
  });
});
