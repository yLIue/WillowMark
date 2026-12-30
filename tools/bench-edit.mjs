// node tools/bench-edit.mjs 3 tmp/baseline tmp/stable .
import { _electron } from 'playwright-core';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const temp = await mkdtemp(path.join(os.tmpdir(), 'wm-edit-'));
const files = Array.from({ length: 80 }, (_, i) => path.join(temp, i + '.md'));
const block = '## 小节\n\n这是**一段**测试正文。WillowMark 长文编辑测试。\n\n- 项目一\n- [ ] 项目二\n\n';
const memory = process.argv.includes('--memory');
const roots = process.argv.slice(3).filter(arg => arg !== '--memory');
if (!roots.length) roots.push('.');

async function bench(root, round) {
  const profile = await mkdtemp(path.join(temp, 'profile-'));
  const app = await _electron.launch({ args: [path.resolve(root, 'desktop/main.cjs'), '--user-data-dir=' + profile] });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => console.error(error.message));
    page.on('dialog', async dialog => { console.error(dialog.message()); await dialog.dismiss(); });
    await page.waitForSelector('.cm-content:focus');
    await app.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ filePaths });
    }, files);
    const start = performance.now();
    await page.evaluate(() => document.getElementById('open').click());
    await page.waitForFunction(() => document.getElementById('doc-title').textContent === '79.md'
      && document.querySelector('.cm-content:focus') !== null);
    const readyMs = +(performance.now() - start).toFixed(2);
    await page.waitForFunction(() => /^[1-9][0-9,]* 字$/.test(document.getElementById('word-count').textContent));
    const openMs = performance.now() - start;
    if (memory) {
      await page.waitForFunction(() => document.querySelectorAll('#file-list .file-row').length === 80);
      await page.waitForTimeout(2000);
      const metrics = await app.evaluate(({ app }) => app.getAppMetrics());
      const mib = key => +(metrics.reduce((sum, p) => sum + p.memory[key], 0) / 1024).toFixed(2);
      console.log(JSON.stringify({ build: path.basename(path.resolve(root)), round, readyMs,
        privateMiB: mib('privateBytes'), workingMiB: mib('workingSetSize') }));
      return;
    }
    await page.waitForTimeout(900);
    const timings = {};
    async function measure(name, action, count) {
      const samples = [];
      for (let i = 0; i < count; i++) {
        const start = performance.now();
        await action(i);
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      timings[name] = +samples[Math.floor(count / 2)].toFixed(2);
      timings[name + 'P95'] = +samples[Math.ceil(count * .95) - 1].toFixed(2);
    }
    await measure('cursorMs', i => page.keyboard.press(i % 2 ? 'ArrowLeft' : 'ArrowRight'), 40);
    await measure('inputMs', () => page.keyboard.insertText('甲'), 30);
    await page.waitForFunction(() => document.querySelector('.cm-line').textContent.includes('甲'.repeat(30)));
    await measure('switchMs', i => page.evaluate(async index => {
      document.querySelectorAll('#file-list .file-row')[index].click();
      while (document.getElementById('doc-title').textContent !== index + '.md') await new Promise(requestAnimationFrame);
      document.getElementById('file-list').getBoundingClientRect();
    }, i % 2), 24);
    console.log(JSON.stringify({ build: path.basename(path.resolve(root)), round, readyMs, openMs: +openMs.toFixed(2), ...timings }));
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
}

try {
  const background = 'WillowMark memo\n'.repeat(32768);
  await Promise.all(files.map((file, i) => {
    const body = memory ? (i === 79 ? '笔记' : background)
      : (i === 79 ? '开头测试正文\n\n' + block.repeat(800) : '笔记' + i);
    return writeFile(file, body);
  }));
  for (let i = 0; i <= Number(process.argv[2] || 3); i++) {
    for (const root of roots) await bench(root, i);
    roots.push(roots.shift());
  }
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
}
