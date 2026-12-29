import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { _electron as electron } from 'playwright-core';

test('Windows 客户端打开、保存、切换、取消、解决冲突、另存和关闭', { timeout: 60000 }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'willow-test-'));
  const folder = path.join(temp, '我的笔记');
  await mkdir(path.join(folder, '随笔'), { recursive: true });
  const file = path.join(folder, '清晨.md');
  const other = path.join(folder, '随笔', '一场雨.md');
  const target = path.join(folder, '归档.md');
  const text = '\ufeff# 清晨\r\n\r\n沿着河岸走。';
  await writeFile(file, text);
  await writeFile(other, '# 一场雨\n');
  const packaged = process.env.WILLOW_EXE;
  const app = await electron.launch({
    executablePath: packaged || undefined,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(temp,'profile'), file],
    timeout: 15000,
  });
  const errors = [];
  t.after(async () => {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await rm(temp, { force: true, recursive: true, maxRetries: 4, retryDelay: 300 });
    assert.deepEqual(errors, []);
  });
  const page = await app.firstWindow({timeout:10000});
  page.setDefaultTimeout(4500);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', async d => { errors.push(d.message()); await d.dismiss(); });
  await app.evaluate(({ dialog }, { folder, target }) => {
    dialog.showOpenDialog = async () => ({ filePaths: [folder] });
    dialog.showSaveDialog = async () => ({ filePath: target });
    dialog.showMessageBox = async () => ({ response: 1 });
  }, { folder, target });
  const command = async (key) => page.keyboard.press(key);
  const expectTitle = name => page.waitForFunction(n => document.querySelector('#doc-title')?.textContent === n, name);
  await expectTitle('清晨.md');
  assert.equal(await page.textContent('.cm-h1'), '清晨');
  await page.click('#font-settings');
  await page.waitForSelector('#font-zh optgroup option', { state: 'attached' });
  await page.selectOption('#font-zh', 'SimSun');
  await page.click('#font-done');
  assert.equal(await page.textContent('#save-state'), '已保存');
  await command('Control+End');
  await page.keyboard.insertText('风很轻。');
  await command('Control+s');
  await page.waitForFunction(() => document.querySelector('#save-state')?.textContent === '已保存');
  assert.equal(await readFile(file, 'utf8'), text + '风很轻。');
  await command('Control+/');
  await page.waitForSelector('.is-source');
  await command('Control+/');
  await page.waitForSelector('.cm-h1');
  await page.click('#folder');
  await page.click('summary');
  await page.click('text=一场雨.md');
  await expectTitle('一场雨.md');
  await command('Control+End');
  await page.keyboard.insertText('远处的雷声');
  await page.click('#new-doc');
  await page.waitForTimeout(180);
  await expectTitle('一场雨.md');
  await writeFile(other, 'external change');
  await page.click('#save');
  await page.waitForTimeout(180);
  assert.equal(await readFile(other, 'utf8'), 'external change');
  await page.click('#save-as');
  await expectTitle('归档.md');
  assert.equal(await readFile(target, 'utf8'), '# 一场雨\n远处的雷声');
  if (process.env.WILLOW_CAPTURE) await page.screenshot({path:'tmp/desktop.png'});
  await command('F8');
  await page.waitForSelector('html.focus');
  await command('Escape');
  await page.waitForSelector('#sidebar');
  await command('Control+n');
  await expectTitle('未命名');
  await page.keyboard.insertText('别丢了');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await page.waitForTimeout(180);
  assert.equal(await page.textContent('.cm-line'), '别丢了');
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({response:2}); });
  const closed = app.waitForEvent('close', { timeout: 5000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
  await access(file);
});
