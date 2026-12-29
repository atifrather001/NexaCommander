// Builds tiny but real .xlsx and .docx files for the tests.
import { createWriteStream } from 'node:fs';
import yazl from 'yazl';

function zip(file: string, entries: Record<string, string>): Promise<void> {
  const z = new yazl.ZipFile();
  for (const [name, text] of Object.entries(entries)) z.addBuffer(Buffer.from(text, 'utf8'), name);
  z.end();
  return new Promise((ok, no) => z.outputStream.pipe(createWriteStream(file)).on('close', ok).on('error', no));
}

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Two sheets. `city` changes one cell, so two workbooks can be made that differ. */
export function makeXlsx(file: string, city = 'Bob'): Promise<void> {
  return zip(file, {
    '[Content_Types].xml': `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
    'xl/workbook.xml': `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="People &amp; Co" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="x" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${X}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
    'xl/sharedStrings.xml': `${X}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>id</t></si><si><t>name</t></si><si><t>joined</t></si><si><t>score</t></si><si><r><t>Ann </t></r><r><t xml:space="preserve">&lt;A&amp;B&gt;</t></r></si><si><t>${city}</t></si><si><t>only</t></si><si><t>sheet two</t></si><si><t>far</t></si></sst>`,
    'xl/worksheets/sheet1.xml': `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" s="1"><v>46082</v></c><c r="D2"><f>0.1+0.2</f><v>0.30000000000000004</v></c></row><row r="3"><c r="A3"><v>2</v></c><c r="B3" t="s"><v>5</v></c><c r="C3" s="2"><v>46082.5625</v></c><c r="D3"><v>42</v></c></row><row r="5"><c r="A5"><v>4</v></c><c r="B5"/><c r="C5" t="b"><v>1</v></c><c r="D5" t="inlineStr"><is><t>inline text</t></is></c><c r="F5" t="s"><v>8</v></c></row></sheetData></worksheet>`,
    'xl/worksheets/sheet2.xml': `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>6</v></c><c r="B1" t="s"><v>7</v></c></row><row r="2"/></sheetData></worksheet>`,
  });
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One paragraph per line; the last two lines go in a table, and a tab in a line becomes a real tab. */
export function makeDocx(file: string, lines: string[]): Promise<void> {
  const p = (line: string): string => (line === '' ? '<w:p/>' : `<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t xml:space="preserve">${line.split('\t').map(esc).join('</w:t><w:tab/><w:t>')}</w:t></w:r></w:p>`);
  const body = lines.slice(0, -2).map(p).join('');
  const cells = lines.slice(-2).map((l) => `<w:tc>${p(l)}</w:tc>`).join('');
  return zip(file, {
    'word/document.xml': `${X}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:tbl><w:tr>${cells}</w:tr></w:tbl><w:sectPr/></w:body></w:document>`,
  });
}

/** A real, small PDF: one page per entry, each a list of lines in Helvetica. */
export function makePdf(pages: string[][]): Buffer {
  const text = (s: string): string => s.replace(/[\\()]/g, '\\$&');
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((lines, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td 16 TL ${lines.map((l) => `(${text(l)}) Tj T*`).join(' ')} ET`;
    objects[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objects[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    at[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
