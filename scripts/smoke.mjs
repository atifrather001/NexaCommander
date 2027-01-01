// Runs the built app against a throwaway folder and checks the main features end to end.
// Usage: npm run build && npm run test:app   (on Linux without a screen: xvfb-run -a npm run test:app)
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { createWriteStream } from 'node:fs';
import yazl from 'yazl';
import { spawn } from 'node:child_process';
import electronPath from 'electron';

const shots = process.env.SHOTS;
const root = mkdtempSync(join(tmpdir(), 'nexacommander-'));
const L = join(root, 'left');
const R = join(root, 'right');
const put = (file, text, ageMin = 60) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
  const t = new Date(Date.now() - ageMin * 60000);
  utimesSync(file, t, t);
};
const code = (extra) => `function total(items) {\n  let sum = 0;\n  for (const item of items) {\n    sum += item.price;\n  }\n  return sum;\n}\n\n${extra}\nexport default total;\n`;
put(join(L, 'src/app.js'), code('// version one'), 60);
put(join(R, 'src/app.js'), code('// version two\nconsole.log("ready");'), 10);
put(join(L, 'src/same.js'), 'export const same = true;\n');
put(join(R, 'src/same.js'), 'export const same = true;\n');
put(join(L, 'src/only-left.js'), 'left\n');
put(join(R, 'docs/only-right.md'), '# right\n');
put(join(L, 'notes.txt'), 'hello\nworld\n', 5);
put(join(R, 'notes.txt'), 'hello\nthere\n', 50);
put(join(L, 'data.csv'), 'id,name,city\n1,Ann,Oslo\n2,Bob,Rome\n3,Cy,Lima\n');
put(join(R, 'data.csv'), 'id,city,name\n1,Oslo,Ann\n2,Paris,Bob\n4,Dee,Kyiv\n');
put(join(L, 'blob.bin'), Buffer.from(Array.from({ length: 600 }, (_, i) => i % 256)));
put(join(R, 'blob.bin'), Buffer.from(Array.from({ length: 600 }, (_, i) => (i === 300 ? 0 : i % 256))));
put(join(root, 'merge/base.txt'), 'one\ntwo\nthree\nfour\nfive\n');
put(join(root, 'merge/mine.txt'), 'ONE\ntwo\nthree\nfour\nfive mine\n');
put(join(root, 'merge/theirs.txt'), 'one\ntwo\nthree\nFOUR\nfive theirs\n');
// A tiny PNG: 4 x 4 pixels of one colour, except one pixel when `odd` is set.
const png = (odd) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(4, 0);
  head.writeUInt32BE(4, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(4 * 13);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) rows.set(odd && x === 1 && y === 2 ? [255, 0, 0] : [20, 120, 220], y * 13 + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
};
put(join(root, 'pics/a.png'), png(false));
put(join(root, 'pics/b.png'), png(true));
// Small Excel and Word files (both are zips of XML).
const zipFile = (file, entries) => {
  mkdirSync(join(file, '..'), { recursive: true });
  const z = new yazl.ZipFile();
  for (const [name, text] of Object.entries(entries)) z.addBuffer(Buffer.from(text), name);
  z.end();
  return new Promise((ok) => z.outputStream.pipe(createWriteStream(file)).on('close', ok));
};
const xlsx = (file, price) => {
  const cell = (v) => `<c t="inlineStr"><is><t>${v}</t></is></c>`;
  const sheet = (rows) => `<worksheet><sheetData>${rows.map((r) => `<row>${r.map(cell).join('')}</row>`).join('')}</sheetData></worksheet>`;
  return zipFile(file, {
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet([['item', 'price'], ['pen', '2'], ['ink', price]]),
    'xl/worksheets/sheet2.xml': sheet([['note'], ['same on both']]),
  });
};
const docx = (file, lines) => zipFile(file, { 'word/document.xml': `<w:document><w:body>${lines.map((l) => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join('')}</w:body></w:document>` });
// A real one-page PDF, written by hand.
const pdf = (file, lines) => {
  const objects = [null, '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R] /Count 1 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>'];
  const stream = `BT /F1 12 Tf 72 720 Td 16 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let out = '%PDF-1.4\n';
  const at = [];
  for (let n = 1; n < objects.length; n++) {
    at.push(out.length);
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(file, out, 'latin1');
};
await xlsx(join(root, 'office/a.xlsx'), '5');
pdf(join(root, 'office/a.pdf'), ['Invoice 42', 'Total: 100']);
pdf(join(root, 'office/b.pdf'), ['Invoice 42', 'Total: 120']);
await xlsx(join(root, 'office/b.xlsx'), '6');
await docx(join(root, 'office/a.docx'), ['Dear Ann,', 'The meeting is on Monday.', 'Regards']);
await docx(join(root, 'office/b.docx'), ['Dear Ann,', 'The meeting is on Tuesday.', 'Regards']);
const userData = join(root, 'profile');
mkdirSync(userData);
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ leftPath: L, rightPath: R, useTrash: false }));

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
};

const app = await electron.launch({ args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])], env: { ...process.env, NEXA_USER_DATA: userData } });
const page = await app.firstWindow();
page.on('pageerror', (e) => check('no script errors', false, e.message));
const shot = async (name) => shots && (await page.screenshot({ path: join(shots, `${name}.png`) }));
const names = (side) => page.locator(`.panel[data-side="${side}"] .row .nm`).allTextContents();
const key = (k) => page.keyboard.press(k);
const type = async (text) => {
  await page.locator('.modal input').first().fill(text);
  await key('Enter');
};
let tabCount = 0;
const tabsBefore = () => tabCount;
const row = (side, name) => page.locator(`.panel[data-side="${side}"] .row[data-name="${name}"]`);

try {
  await page.waitForSelector('.panel .row');
  check('both panels list their folders', (await names('left')).includes('notes.txt') && (await names('right')).includes('docs'), JSON.stringify(await names('left')));
  await shot('01-commander');

  // F7 new folder, F5 copy, F6 move, F2 rename, F8 delete
  await row('left', 'notes.txt').click();
  await key('F7');
  await type('made');
  await page.waitForSelector('.panel[data-side="left"] .row[data-name="made"]');
  check('F7 makes a folder', existsSync(join(L, 'made')));

  await row('left', 'src').click();
  await key('F5');
  await page.waitForSelector('.modal');
  await key('Enter');
  // "src" exists on the right too, so app.js collides: Replace All.
  await page.getByRole('button', { name: 'Replace All' }).click();
  await page.waitForSelector('.modal', { state: 'detached' });
  check('F5 copies a folder and replaces on request', readFileSync(join(R, 'src/app.js'), 'utf8').includes('version one') && existsSync(join(R, 'src/only-left.js')));

  await row('left', 'made').click();
  await key('F6');
  await page.waitForSelector('.modal');
  await key('Enter');
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="made"]');
  check('F6 moves', !existsSync(join(L, 'made')) && existsSync(join(R, 'made')));

  await row('right', 'made').click();
  await key('F2');
  await type('renamed');
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="renamed"]');
  check('F2 renames', existsSync(join(R, 'renamed')));

  await key('F8');
  await page.getByRole('button', { name: 'Delete for Good' }).click();
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="renamed"]', { state: 'detached' });
  check('F8 deletes', !existsSync(join(R, 'renamed')));

  // Pack into a zip, then open the zip like a folder.
  await row('left', 'src').click();
  await key('Alt+F5');
  await page.waitForSelector('.modal');
  await key('Enter');
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="src.zip"]');
  await row('right', 'src.zip').dblclick();
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="src"]');
  await row('right', 'src').dblclick();
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="app.js"]');
  check('a zip opens like a folder', (await names('right')).includes('only-left.js'));
  // Copy one file out of the zip into the left panel's folder.
  await row('right', 'only-left.js').click();
  await key('F5');
  await type(join(L, 'unzipped.js'));
  await page.waitForFunction(() => !document.querySelector('.modal'));
  check('files copy out of a zip', existsSync(join(L, 'unzipped.js')) && readFileSync(join(L, 'unzipped.js'), 'utf8') === 'left\n');
  // The copy window has just closed; give the panel a moment to have the keyboard again.
  await page.waitForFunction(() => document.activeElement?.classList.contains('panel'));
  await key('Backspace');
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="app.js"]', { state: 'detached' });
  await key('Backspace');
  await page.waitForSelector('.panel[data-side="right"] .row[data-name="src.zip"]');
  rmSync(join(L, 'unzipped.js'));
  rmSync(join(R, 'src.zip'));
  // Put the right side back to how the comparison tests expect it.
  put(join(R, 'src/app.js'), code('// version two\nconsole.log("ready");'), 10);
  rmSync(join(R, 'src/only-left.js'));
  await key('Control+r');

  // Find files
  await row('left', 'notes.txt').click();
  await key('Alt+F7');
  await page.locator('.modal input').nth(0).fill('*.js');
  await page.locator('.modal input').nth(1).fill('version one');
  await key('Enter');
  await page.waitForFunction(() => document.querySelector('.modal [role=status]')?.textContent?.includes('found.'));
  check('find by name and text', (await page.locator('.results .nm').allTextContents()).join() === 'app.js', (await page.locator('.results .nm').allTextContents()).join());
  await key('Escape');

  // Folder compare (F9 with nothing selected compares the two panel folders)
  await row('left', 'src').click();
  await key('F9');
  await page.waitForSelector('.cmp-row');
  const status = await page.locator('.session:visible footer.status').textContent();
  check('folder compare counts', /2 same/.test(status) && /1 newer on left/.test(status) && /1 newer on right/.test(status) && /1 only on left/.test(status) && /1 only on right/.test(status) && /1 different/.test(status), status);
  await shot('02-folder-compare');

  // Sync: update both
  await page.getByRole('button', { name: /Sync…/ }).click();
  await page.getByText('Update both', { exact: true }).click();
  await shot('03-sync');
  await page.getByRole('button', { name: 'Sync Now' }).click();
  await page.waitForFunction(() => /0 only on left/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('sync copies in both directions', existsSync(join(R, 'src/only-left.js')) && existsSync(join(L, 'docs/only-right.md')) && readFileSync(join(R, 'notes.txt'), 'utf8') === 'hello\nworld\n' && readFileSync(join(L, 'src/app.js'), 'utf8').includes('version two'));
  put(join(L, 'src/app.js'), code('// version one'), 60);

  // Text compare, opened from the folder compare
  await page.getByRole('button', { name: /Refresh/ }).click();
  await page.locator('.cmp-row[data-rel="src/app.js"] .half.left').dblclick();
  await page.waitForSelector('.cm-mergeView');
  await page.waitForFunction(() => /difference/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  await shot('04-text-compare');
  await page.locator('.cm-merge-a .cm-content').click();
  await key('F8');
  await page.getByTitle('Copy the difference under the cursor to the right').click();
  await key('Control+s');
  await page.waitForFunction(() => /same/.test(document.querySelector('.session:not([style*="none"]) footer.status .same')?.textContent ?? ''));
  check('text compare copies a difference across and saves', readFileSync(join(R, 'src/app.js'), 'utf8') === readFileSync(join(L, 'src/app.js'), 'utf8'), readFileSync(join(R, 'src/app.js'), 'utf8'));
  await key('Control+w');

  // Table, hex, three-way merge, picture: opened through the "new comparison" tabs
  const openSession = async (label, paths) => {
    await page.getByRole('button', { name: 'New comparison' }).click();
    await page.locator('.tiles button', { hasText: label }).click();
    const inputs = page.locator('.session:visible .path-field input');
    for (let i = 0; i < paths.length; i++) {
      await inputs.nth(i).fill(paths[i]);
      await inputs.nth(i).press('Enter');
    }
  };
  const footer = () => page.locator('.session:visible footer.status').textContent();

  await openSession('Table Compare', [join(L, 'data.csv'), join(R, 'data.csv')]);
  await page.waitForSelector('.t-body .t-row');
  check('table compare lines columns up by heading', /1 same/.test(await footer()) && /1 changed/.test(await footer()) && /1 only on left/.test(await footer()) && /1 only on right/.test(await footer()), await footer());
  await shot('05-table-compare');
  await key('Control+w');

  await openSession('Hex Compare', [join(L, 'blob.bin'), join(R, 'blob.bin')]);
  await page.waitForSelector('.hex-row');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForFunction(() => /0x12C/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('hex compare finds the changed byte', (await page.locator('.hex-row .bytes span.d').count()) === 2);
  await shot('06-hex-compare');
  await key('Control+w');

  await openSession('Three-Way Merge', [join(root, 'merge/mine.txt'), join(root, 'merge/base.txt'), join(root, 'merge/theirs.txt')]);
  await page.waitForSelector('.conflict-card');
  check('merge finds one conflict', /1 of 1 conflict still/.test(await footer()), await footer());
  await page.getByRole('button', { name: 'Take Both' }).click();
  const merged = await page.locator('.result .cm-content').innerText();
  check('merge combines both sides', merged.replace(/\n+$/, '') === 'ONE\ntwo\nthree\nfour\nfive mine\nFOUR\nfive theirs', JSON.stringify(merged));
  await shot('07-merge');

  await key('Control+w');
  await page.getByRole('button', { name: 'Close Without Saving' }).click();

  await openSession('Picture Compare', [join(root, 'pics/a.png'), join(root, 'pics/b.png')]);
  await page.waitForFunction(() => /pixel/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('picture compare counts the differing pixels', /^1 pixels differ \(6\.25%\)/.test(await footer()), await footer());
  await key('Control+w');

  await openSession('Table Compare', [join(root, 'office/a.xlsx'), join(root, 'office/b.xlsx')]);
  await page.waitForSelector('.t-body .t-row');
  check('Excel workbooks compare cell by cell', /1 same/.test(await footer()) && /1 changed/.test(await footer()), await footer());
  await shot('05b-excel-compare');
  await page.getByLabel('Left sheet').selectOption({ label: 'Notes' });
  await page.getByLabel('Right sheet').selectOption({ label: 'Notes' });
  await page.waitForFunction(() => /0 changed/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('each Excel sheet can be chosen', /1 same/.test(await footer()), await footer());
  await key('Control+w');

  await openSession('Text Compare', [join(root, 'office/a.docx'), join(root, 'office/b.docx')]);
  await page.waitForSelector('.cm-mergeView');
  await page.waitForFunction(() => /1 difference/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('Word documents compare as text', /Word document, text only/.test(await footer()) && (await page.locator('.cm-merge-b .cm-content').innerText()).includes('Tuesday'), await footer());
  await key('Control+w');
  await openSession('Text Compare', [join(root, 'office/a.pdf'), join(root, 'office/b.pdf')]);
  await page.waitForSelector('.cm-mergeView');
  await page.waitForFunction(() => /1 difference/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('PDF files compare as text', /PDF document, text only/.test(await footer()) && (await page.locator('.cm-merge-b .cm-content').innerText()).includes('Total: 120'), await footer());
  await key('Control+w');
  await openSession('Text Compare', [join(root, 'office/a.docx'), join(root, 'office/b.docx')]);
  await page.waitForSelector('.cm-mergeView');
  await page.waitForFunction(() => /1 difference/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));

  // A report of this comparison, saved as a web page (the save window is answered for the test).
  const reportFile = join(root, 'report.html');
  await app.evaluate(({ dialog }, file) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })), reportFile);
  await page.locator('.session:visible .tool', { hasText: 'Report' }).click();
  await page.getByRole('menuitem', { name: 'Save as a web page…' }).click();
  await page.waitForFunction(() => /Report saved/.test(document.querySelector('.toast')?.textContent ?? ''));
  const report = readFileSync(reportFile, 'utf8');
  check('a comparison can be saved as a report', report.includes('Text comparison') && report.includes('Monday') && report.includes('Tuesday') && report.includes('1 line only on the left'));
  // The toolbar switches must answer every single press.
  for (const name of ['Ignore case', 'Ignore spaces', 'Differences only', 'Wrap']) {
    const b = page.locator('.session:visible .tool', { hasText: name });
    let flips = 0;
    for (let i = 0; i < 6; i++) {
      const before = await b.getAttribute('aria-pressed');
      const box = await b.boundingBox();
      // 5 px in from each edge, to stay clear of the rounded corners
      await page.mouse.move(box.x + 5 + (i % 3) * (box.width - 10) / 2, box.y + 5 + (i % 2) * (box.height - 10));
      await page.mouse.down();
      await page.mouse.move(box.x + box.width + 30, box.y + 40); // drag off the button before letting go
      await page.mouse.up();
      if ((await b.getAttribute('aria-pressed')) !== before) flips++;
    }
    check(`"${name}" answers every press`, flips === 6, `${flips} of 6`);
  }
  await key('Control+w');

  // F3 view and F4 edit from the panels
  await page.locator('.tab').first().click();
  await key('Control+r');
  // The list is still reloading after Ctrl+R on a slow machine, and a key pressed then can be lost: try again.
  for (let attempt = 0; attempt < 4; attempt++) {
    await row('left', 'notes.txt').click();
    await key('F3');
    if (await page.waitForSelector('.session:visible .cm-content', { timeout: 6000 }).catch(() => null)) break;
  }
  await page.waitForSelector('.session:visible .cm-content');
  check('F3 shows a text file', (await page.locator('.session:visible .cm-content').innerText()).startsWith('hello'));
  await key('Control+w');
  await row('left', 'notes.txt').click();
  await key('F4');
  await page.locator('.session:visible .cm-content').click();
  // Go to the start of the file: the key for that differs between macOS and the rest.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await page.keyboard.type('edited ');
  await key('Control+s');
  await page.waitForFunction(() => /^Editing/.test(document.querySelector('.session:not([style*="none"]) footer.status')?.textContent ?? ''));
  check('F4 edits and saves', readFileSync(join(L, 'notes.txt'), 'utf8').startsWith('edited hello'));
  await key('Control+w');
  await row('left', 'blob.bin').click();
  await key('F3');
  await page.waitForSelector('.session:visible .hex-row');
  check('F3 shows other files as hex', (await page.locator('.session:visible .hex-row').first().innerText()).includes('00000000'));
  await key('Control+w');

  // Quick preview takes the place of the other panel
  await row('left', 'notes.txt').click();
  await key('Control+q');
  await page.waitForSelector('.panel.quick .quick-text');
  check('Ctrl+Q previews the file under the cursor', (await page.locator('.panel.quick .quick-text').innerText()).includes('hello') && (await page.locator('.panel').count()) === 2);
  await row('left', 'docs').click();
  await page.waitForFunction(() => /Folder with/.test(document.querySelector('.panel.quick')?.textContent ?? ''));
  check('the preview follows the cursor', true);
  await shot('11-quick-preview');
  await key('Control+q');
  check('Ctrl+Q again brings the panel back', (await page.locator('.panel.quick').count()) === 0 && (await page.locator('.panel[data-side="right"]').count()) === 1);

  // Rename many files by one rule
  for (const n of ['IMG_1.txt', 'IMG_2.txt', 'IMG_3.txt']) writeFileSync(join(L, 'docs', n), n);
  await row('left', 'docs').dblclick();
  await page.waitForSelector('.panel[data-side="left"] .row[data-name="IMG_1.txt"]');
  for (const n of ['IMG_1.txt', 'IMG_2.txt', 'IMG_3.txt']) await row('left', n).click({ modifiers: ['ControlOrMeta'] });
  await key('Shift+F2');
  await page.waitForSelector('.bulk');
  await page.getByLabel('New name').fill('Trip [C].[E]');
  check('the new names are shown first', (await page.locator('.bulk-list').innerText()).includes('Trip 02.txt') && existsSync(join(L, 'docs', 'IMG_2.txt')));
  await shot('12-rename-many');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await page.waitForSelector('.panel[data-side="left"] .row[data-name="Trip 03.txt"]');
  check('Shift+F2 renames many files at once', ['Trip 01.txt', 'Trip 02.txt', 'Trip 03.txt'].every((n) => existsSync(join(L, 'docs', n))) && !existsSync(join(L, 'docs', 'IMG_1.txt')) && readFileSync(join(L, 'docs', 'Trip 02.txt'), 'utf8') === 'IMG_2.txt');
  await key('Backspace');

  // About and Settings from the top-right icons
  // Two different files, one under each cursor, both panels in the same folder: F9 compares those files.
  await row('left', 'notes.txt').click();
  tabCount = await page.locator('.tab').count();
  await key('Control+e');
  // Wait for the right panel to really be in the left panel's folder (both folders hold a notes.txt).
  await page.waitForFunction(() => /left\s*$/.test(document.querySelector('.panel[data-side="right"] .crumbs, .panel[data-side="right"] .pathbar')?.textContent?.trim() ?? ''));
  await page.waitForTimeout(150);
  await key('F9');
  await page.waitForFunction(() => /same f(ile|older)/.test(document.querySelector('.toast')?.textContent ?? ''));
  check('F9 with nothing to compare says what to do', (await page.locator('.tab').count()) === tabsBefore());
  await row('right', 'data.csv').click();
  await page.waitForTimeout(250); // the app ignores a second F9 that follows the first within a blink
  await key('F9');
  await page.waitForSelector('.session:visible .cm-mergeView');
  check('F9 compares the files under the two cursors', (await page.locator('.tab.active, .tab.on').first().innerText()).includes('data.csv') || (await page.locator('.session:visible .path-field input, .session:visible input').first().inputValue()).includes('notes.txt'));
  await key('Control+w');

  // "Compare with NexaCommander" from the system's right-click menu: a second start with --compare hands
  // its path to the running app. One path is remembered; the second starts the comparison.
  {
    const again = (path) => new Promise((done) => spawn(electronPath, ['.', ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []), '--compare', path], { env: { ...process.env, NEXA_USER_DATA: userData }, stdio: 'ignore' }).on('exit', done));
    await again(join(root, 'office/a.docx'));
    await page.waitForFunction(() => /Left side: a\.docx/.test(document.querySelector('.toast')?.textContent ?? ''));
    check('a right-click compare remembers the first file', true);
    await again(join(root, 'office/b.docx'));
    await page.waitForSelector('.session:visible .cm-mergeView');
    check('and compares it with the second', (await page.locator('.cm-merge-b .cm-content').innerText()).includes('Tuesday'));
    await key('Control+w');
  }

  // A folder on a server: an FTP server is started here for the test. (The test server itself doesn't work on
  // Windows, so this part runs on Mac and Linux.)
  if (process.platform !== 'win32') {
    const { default: FtpSrv } = await import('ftp-srv');
    const quiet = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, child() { return this; } };
    const served = join(root, 'served');
    mkdirSync(join(served, 'reports'), { recursive: true });
    writeFileSync(join(served, 'reports', 'march.txt'), 'sales were up in March');
    const ftp = new FtpSrv({ url: 'ftp://127.0.0.1:0', pasv_url: '127.0.0.1', anonymous: false, log: quiet });
    ftp.on('login', ({ username, password }, ok, no) => (username === 'tester' && password === 'right' ? ok({ root: served }) : no(new Error('no'))));
    await ftp.listen();
    const port = ftp.server.address().port;
    await row('left', 'notes.txt').click();
    await key('Control+k');
    await page.waitForSelector('.connect');
    await page.getByLabel('Kind').selectOption('ftp');
    await page.getByLabel('Server', { exact: true }).fill('127.0.0.1');
    await page.getByLabel('Port').fill(String(port));
    await page.getByLabel('User name', { exact: true }).fill('tester');
    await page.getByLabel('Password', { exact: true }).fill('wrong');
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.waitForSelector('.connect [role="alert"]');
    check('a wrong password is explained', /didn't accept the sign-in/.test(await page.locator('.connect [role="alert"]').innerText()));
    await page.getByLabel('Password', { exact: true }).fill('right');
    await shot('13-connect');
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.waitForSelector('.panel[data-side="left"] .row[data-name="reports"]');
    check('a server opens in the panel', (await page.locator('.panel[data-side="left"] .panel-foot').innerText()).includes('On a server'));
    await row('left', 'reports').dblclick();
    await page.waitForSelector('.panel[data-side="left"] .row[data-name="march.txt"]');
    await row('left', 'march.txt').click();
    await shot('14-server-folder');
    await key('F5');
    await page.waitForSelector('.modal input');
    await page.locator('.modal input').fill(R);
    await key('Enter');
    for (let i = 0; i < 100 && !(existsSync(join(R, 'march.txt')) && readFileSync(join(R, 'march.txt')).length); i++) await page.waitForTimeout(100);
    await page.waitForFunction(() => !document.querySelector('.modal'));
    check('F5 copies a file down from the server', readFileSync(join(R, 'march.txt'), 'utf8') === 'sales were up in March');
    await key('F3');
    await page.waitForSelector('.session:visible .cm-content');
    check('F3 views a file on the server', (await page.locator('.session:visible .cm-content').innerText()).includes('sales were up'));
    await key('Control+w');
    const saved = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'));
    console.log('     Saved servers:', JSON.stringify(saved.servers));
    check('the server is kept in the list, without the password', saved.servers.length === 1 && saved.servers[0].url.startsWith(`ftp://tester@127.0.0.1:${port}`) && Object.keys(saved.servers[0]).join() === 'name,url' && !/password/i.test(readFileSync(join(userData, 'settings.json'), 'utf8')));
    await page.locator('#cmdline').fill(`cd ${L}`);
    await key('Enter');
    await page.waitForSelector('.panel[data-side="left"] .row[data-name="notes.txt"]');
    await page.locator('.panel[data-side="left"]').focus();
    await ftp.close();
  }

  if (process.platform === 'win32') {
    const drives = (await page.evaluate(() => window.api.places())).filter((p) => p.kind === 'drive');
    console.log(`     Drives: ${drives.map((d) => `${d.name} ${d.label}`).join(', ')}`);
    check('Windows drives come with their names', drives.some((d) => d.name === 'C:') && drives.every((d) => d.label));
    await page.locator('.panel[data-side="left"] .pathbar .icon-btn').first().click();
    await page.waitForSelector('.popup.places');
    check('the drive list shows the names', (await page.locator('.popup.places').innerText()).includes(drives[0].label));
    await page.mouse.click(700, 500);
  }
  await page.getByRole('button', { name: 'About' }).click();
  await page.waitForFunction(() => /Version \d/.test(document.querySelector('.about')?.textContent ?? ''));
  check('About shows the version', /Version \d+\.\d+\.\d+/.test(await page.locator('.about').innerText()));
  await page.locator('.about .update button').click();
  await page.waitForFunction(() => /newest version|GitHub|limiting|installer|connection|ready|downloaded/i.test(document.querySelector('.about .update p')?.textContent ?? ''), null, { timeout: 30000 });
  console.log(`     Check for Updates said: ${await page.locator('.about .update p').textContent()}`);
  await shot('08-about');
  await key('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  check('Settings offers the themes', (await page.locator('.theme-grid button').count()) === 11);
  for (const id of ['system', 'midnight', 'emerald', 'nord', 'solarized', 'amber', 'contrast', 'light', 'paper']) {
    await page.locator(`.theme-grid button[data-theme-id="${id}"]`).click();
    await page.waitForFunction((want) => (want === 'system' ? ['nexa', 'light'] : [want]).includes(document.documentElement.dataset.theme), id);
    if (shots && id !== 'system') await shot(`theme-${id}`);
  }
  await page.locator('.theme-grid button[data-theme-id="classic"]').click();
  await shot('09-settings');
  await key('Escape');
  check('the theme changes', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'classic');
  await shot('10-classic');
  await page.evaluate(() => window.api.setDirty(false));
} catch (err) {
  check('the run finished', false, err.stack);
  await shot('99-failure').catch(() => {});
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  // Windows can hold the profile's files for a moment after the app exits; a leftover temp folder is harmless.
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {}
}
console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
