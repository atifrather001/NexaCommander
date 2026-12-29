import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const [, , svg, out, size] = process.argv;
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const p = await b.newPage({ viewport: { width: +size, height: +size } });
await p.setContent(`<body style="margin:0;background:transparent">${readFileSync(svg, 'utf8').replace('width="1024" height="1024"', `width="${size}" height="${size}"`)}</body>`);
await p.screenshot({ path: out, omitBackground: true });
await b.close();
