import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const svg = await readFile('assets/willow.svg', 'utf8');
const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'});
try {
  const page = await browser.newPage();
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const images = [];
  for (const [index, size] of sizes.entries()) {
    await page.setViewportSize({width: size, height: size});
    await page.setContent('<style>body{margin:0}svg{display:block;width:100%;height:auto}</style>' + svg);
    const png = await page.screenshot({omitBackground:true});
    const entry = 6 + index * 16;
    header[entry] = header[entry+1] = size % 256;
    header.writeUInt16LE(1, entry+4);
    header.writeUInt16LE(32, entry+6);
    header.writeUInt32LE(png.length, entry+8);
    header.writeUInt32LE(offset, entry+12);
    images.push(png);
    offset += png.length;
  }
  await writeFile('assets/willow.ico', Buffer.concat([header,...images]));
} finally {
  await browser.close();
}
