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
  const requestClose = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const prompt = page.getByRole('dialog');
  const choose = name => prompt.getByRole('button', { name, exact: true }).click();
  const editing = () => page.waitForSelector('.cm-content:focus');
  const expectTitle = name => page.waitForFunction(n => document.querySelector('#doc-title')?.textContent === n, name);
  const expectCount = value => page.waitForFunction(n => document.querySelector('#word-count')?.textContent === n + ' 字', value);
  await expectTitle('清晨.md');
  await expectCount(7);
  assert.equal(await page.textContent('.cm-h1'), '清晨');
  await page.click('#font-settings');
  await page.waitForSelector('#font-zh optgroup option', { state: 'attached' });
  await page.selectOption('#font-zh', 'SimSun');
  await page.click('#font-done');
  await editing();
  assert.equal(await page.textContent('#save-state'), '已保存');
  await command('Control+End');
  await page.keyboard.insertText('风很轻。');
  await command('Control+s');
  await page.waitForFunction(() => document.querySelector('#save-state')?.textContent === '已保存');
  assert.equal(await readFile(file, 'utf8'), text + '风很轻。');
  await expectCount(10);
  await command('Control+/');
  await page.waitForSelector('.is-source');
  await command('Control+/');
  await page.waitForSelector('.cm-h1');
  await page.click('#folder');
  await page.click('summary');
  await page.locator('#folder-tree .file-row', { hasText: '一场雨.md' }).click();
  await expectTitle('一场雨.md');
  await expectCount(3);
  await command('Control+End');
  await page.keyboard.insertText('远处的雷声');
  await page.click('#new-doc');
  await expectTitle('未命名');
  await expectCount(0);
  const rows = page.locator('#file-list .file-row');
  assert.deepEqual(await rows.allTextContents(), ['清晨.md', '一场雨.md', '未命名']);
  assert.equal(await page.textContent('#file-list .dirty'), '一场雨.md');
  await page.keyboard.insertText('草稿');
  await rows.nth(1).click();
  await expectTitle('一场雨.md');
  await expectCount(8);
  assert.equal(await page.locator('#file-list .dirty').count(), 2);
  await command('Control+z');
  await page.waitForSelector('#file-list .is-active .dirty', { state: 'detached' });
  await expectCount(3);
  assert.equal(await page.textContent('#file-list .dirty'), '未命名');
  await command('Control+y');
  await page.waitForSelector('#file-list .is-active .dirty');
  await page.locator('#file-list .is-active .close-file').click();
  await prompt.waitFor();
  assert.equal(await prompt.locator('bdi').textContent(), '一场雨.md');
  await command('Control+/');
  await choose('取消');
  await editing();
  assert.equal(await page.locator('.is-source').count(), 0);
  await expectTitle('一场雨.md');
  await writeFile(other, 'external change');
  await page.click('#save');
  await page.waitForTimeout(180);
  assert.equal(await readFile(other, 'utf8'), 'external change');
  await page.click('#save-as');
  await expectTitle('归档.md');
  assert.equal(await readFile(target, 'utf8'), '# 一场雨\n远处的雷声');
  assert.equal(await page.textContent('#file-list .dirty'), '未命名');
  if (process.env.WILLOW_CAPTURE) await page.screenshot({path:'tmp/desktop.png'});
  await command('F8');
  await page.waitForSelector('html.focus');
  await command('Escape');
  await page.waitForSelector('#sidebar');
  await command('Control+n');
  await expectTitle('未命名 2');
  await page.keyboard.insertText('别丢了');
  await command('F8');
  await page.waitForSelector('html.focus');
  await requestClose();
  await prompt.waitFor();
  assert.equal(await prompt.locator('bdi').textContent(), '未命名');
  assert.equal(await prompt.locator('button:focus').textContent(), '保存');
  if (process.env.WILLOW_CAPTURE) await page.screenshot({path:'tmp/save-dialog.png'});
  await requestClose();
  await choose('不保存');
  await prompt.waitFor();
  assert.equal(await prompt.locator('bdi').textContent(), '未命名 2');
  await command('Escape');
  await editing();
  assert.equal(await page.locator('html.focus').count(), 1);
  assert.equal(await page.textContent('.cm-line'), '别丢了');
  await command('Escape');
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
  await requestClose();
  await prompt.waitFor();
  await command('Enter');
  await editing();
  assert.equal(await page.textContent('.cm-line'), '别丢了');
  assert.equal(await page.locator('#file-list .dirty').count(), 2);
  await rows.nth(2).click();
  assert.equal(await page.textContent('.cm-line'), '草稿');
  await command('Control+w');
  await choose('不保存');
  await editing();
  await expectTitle('未命名 2');
  await command('Control+w');
  await choose('不保存');
  await editing();
  await page.click('#new-doc');
  await editing();
  assert.equal(await page.textContent('.cm-line'), '');
  await page.keyboard.insertText('关闭前保存');
  await requestClose();
  await prompt.waitFor();
  await command('Escape');
  await editing();
  assert.equal(await page.textContent('.cm-line'), '关闭前保存');
  const finalFile = path.join(folder, '关闭前保存.md');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath });
  }, finalFile);
  await requestClose();
  const closed = app.waitForEvent('close', { timeout: 5000 });
  await choose('保存');
  await closed;
  assert.equal(await readFile(finalFile, 'utf8'), '关闭前保存');
  await access(file);
});

test('多选打开、恢复长文末尾的滚动位置，退出时保存后台文件', { timeout: 30000 }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'willow-drop-'));
  const file = path.join(temp, '长文.md');
  const other = path.join(temp, '短文.md');
  const text = '第一行\n' + '正文\n'.repeat(150) + '末尾';
  await writeFile(file, text);
  await writeFile(other, '短文');
  const packaged = process.env.WILLOW_EXE;
  const app = await electron.launch({
    executablePath: packaged || undefined,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(temp, 'profile')],
  });
  t.after(async () => {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await rm(temp, { force: true, recursive: true, maxRetries: 4, retryDelay: 300 });
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ filePaths });
  }, [file, other]);
  const rows = page.locator('#file-list .file-row');
  await page.click('#open');
  await page.waitForSelector('#doc-title:text("短文.md")');
  assert.deepEqual(await rows.allTextContents(), ['长文.md', '短文.md']);
  await rows.first().click();
  await page.keyboard.press('Control+/');
  await page.waitForSelector('.is-source');
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('甲');
  const scrollTop = () => page.locator('#workspace').evaluate(el => el.scrollTop);
  await page.waitForFunction(() => {
    const last = document.querySelector('.cm-line:last-child');
    return last?.textContent === '末尾甲' && last.getBoundingClientRect().bottom < window.innerHeight;
  });
  const before = await scrollTop();
  await rows.last().click();
  assert.equal(await page.locator('.is-source').count(), 0);
  assert.equal(await scrollTop(), 0);
  await rows.first().click();
  await page.waitForSelector('.is-source');
  assert.equal(await rows.count(), 2);
  await page.waitForFunction(top => Math.abs(document.querySelector('#workspace').scrollTop - top) < 10, before);
  await page.keyboard.insertText('乙');
  await rows.last().click();
  const closed = app.waitForEvent('close', { timeout: 5000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await page.locator('#save-dialog [value=save]').click();
  await closed;
  assert.equal(await readFile(file, 'utf8'), text + '甲乙');
  assert.equal(await readFile(other, 'utf8'), '短文');
});

test('批量拖入、重复拖入、切换和关闭保留各文档的编辑状态', { timeout: 40000 }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'willow-drop-'));
  const first = path.join(temp, '第一份.md');
  const second = path.join(temp, '第二份.txt');
  await writeFile(first, '# 标题\n' + '长文\n'.repeat(180));
  await writeFile(second, '第二份');
  const app = await electron.launch({
    executablePath: process.env.WILLOW_EXE || undefined,
    args: [...(process.env.WILLOW_EXE ? [] : ['.']), '--user-data-dir=' + path.join(temp, 'profile')],
    timeout: 15000,
  });
  t.after(async () => {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await rm(temp, { force: true, recursive: true, maxRetries: 4, retryDelay: 300 });
  });
  const page = await app.firstWindow({timeout: 10000});
  page.setDefaultTimeout(5000);
  await page.waitForSelector('#file-list .file-row');
  const session = await app.context().newCDPSession(page);
  const drop = async files => {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await session.send('Input.dispatchDragEvent', {
        type, x: 75, y: 220, data: { files, items: [], dragOperationsMask: 1 },
      });
    }
  };
  const rows = page.locator('#file-list .file-row');
  const expectTitle = name => page.waitForFunction(n => document.querySelector('#doc-title')?.textContent === n, name);
  await drop([first, second]);
  await expectTitle('第二份.txt');
  assert.deepEqual(await rows.allTextContents(), ['第一份.md', '第二份.txt']);
  await page.keyboard.press('End');
  await page.keyboard.insertText('草稿');
  await page.keyboard.press('ArrowLeft');
  await rows.first().click();
  await page.keyboard.press('Control+/');
  await page.waitForSelector('.is-source');
  await page.keyboard.press('Control+End');
  await page.waitForFunction(() => document.querySelector('#workspace').scrollTop > 500);
  await drop([second]);
  await expectTitle('第二份.txt');
  assert.equal(await rows.count(), 2);
  assert.equal(await page.locator('.is-source').count(), 0);
  await page.keyboard.insertText('中');
  assert.equal(await page.textContent('.cm-line'), '第二份草中稿');
  await rows.first().click();
  await page.waitForSelector('.is-source');
  await page.waitForFunction(() => document.querySelector('#workspace').scrollTop > 500);
  await page.keyboard.press('Control+w');
  await expectTitle('第二份.txt');
  assert.equal(await rows.count(), 1);
  await page.click('.close-file');
  await page.locator('#save-dialog [value=save]').click();
  await expectTitle('未命名');
  assert.equal(await readFile(second, 'utf8'), '第二份草中稿');
});
