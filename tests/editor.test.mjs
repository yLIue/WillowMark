import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let browser, server;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } });
  await server.listen();
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function blank(t) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.click('#new-doc');
  const text = () => page.evaluate(() => window.__willowDev.editor.getText());
  const selection = () => page.evaluate(() => {
    const { doc, selection: { main } } = window.__willowDev.editor.view.state;
    return [main.from, main.to, doc.sliceString(main.from, main.to)];
  });
  assert.equal(await text(), '');
  return { page, text, selection, key: k => page.keyboard.press(k), type: s => page.keyboard.type(s) };
}

test('从标题草稿到列表，链接和行内格式只在编辑时显示标记', async t => {
  const { page, type, key, text } = await blank(t);
  await type('# Typora');
  assert.equal(await page.textContent('.cm-heading-draft'), '# Typora');
  await key('Enter');
  assert.equal(await page.textContent('.cm-h1'), 'Typora');
  await type('Hello **markdown**');
  assert.equal(await page.textContent('.cm-strong'), '**markdown**');
  await type(' editor');
  assert.equal(await page.textContent('.cm-strong'), 'markdown');
  await key('Enter');
  await type('-');
  assert.equal(await page.locator('.cm-list-bullet').count(), 0);
  await type(' ');
  assert.equal(await page.locator('.cm-list-bullet').count(), 1);
  await type('[GitHub](');
  assert.ok((await text()).endsWith('[GitHub]()'));
  await page.keyboard.insertText('github.github.com/github-flavored-markdown');
  await type(')');
  assert.equal(await page.textContent('.cm-link-url'), 'github.github.com/github-flavored-markdown');
  await type(' and `code`, *real* text');
  assert.equal(await page.textContent('.cm-link'), 'GitHub');
  assert.equal(await page.locator('.cm-link-url').count(), 0);
  assert.equal(await page.textContent('.cm-inline-code'), 'code');
  assert.equal(await page.textContent('.cm-em'), 'real');
  assert.equal(await text(), '# Typora\nHello **markdown** editor\n- [GitHub](github.github.com/github-flavored-markdown) and `code`, *real* text');
});

test('选本行再加粗，光标落在标记外，空项回车退出', async t => {
  const { page, key, type, selection, text } = await blank(t);
  await type('- Shortcut keys.');
  await key(mod + '+l');
  assert.deepEqual(await selection(), [2, 16, 'Shortcut keys.']);
  await key(mod + '+b');
  assert.deepEqual(await selection(), [20, 20, '']);
  await key('Enter');
  assert.equal(await text(), '- **Shortcut keys.**\n- ');
  assert.equal(await page.textContent('.cm-strong'), 'Shortcut keys.');
  assert.equal(await page.locator('.cm-list-bullet').count(), 2);
  await key('Enter');
  assert.equal(await text(), '- **Shortcut keys.**\n');
});

test('中文正文、任务框与有序列表可以继续输入', async t => {
  const { page, key, type, text, selection } = await blank(t);
  await type('- [x] ');
  await page.keyboard.insertText('已完成');
  await key('Alt+l');
  assert.equal((await selection())[2], '已完成');
  await key(mod + '+i');
  await key('Enter');
  assert.equal(await text(), '- [x] *已完成*\n- [ ] ');
  await page.locator('.cm-taskbox').first().click();
  assert.equal(await text(), '- [ ] *已完成*\n- [ ] ');
  await key('Enter');
  await key('Enter');
  await type('1. first');
  await key('Enter');
  assert.ok((await text()).endsWith('1. first\n2. '));
});

test('源码切换保留选区、编辑历史和持久化原文', async t => {
  const { page, key, type, selection, text } = await blank(t);
  await type('## C#');
  await key('Enter');
  await type('body');
  await key('Alt+l');
  const original = await selection();
  await key(mod + '+/');
  assert.deepEqual(await selection(), original);
  assert.equal(await page.locator('.is-source .cm-line').first().textContent(), '## C#');
  await type('plain');
  await page.click('#view-toggle');
  assert.equal(await text(), '## C#\nplain');
  await key(mod + '+z');
  assert.equal(await text(), '## C#\nbody');
  await page.reload();
  await page.waitForSelector('.cm-h2');
  assert.equal(await text(), '## C#\nbody');
  await page.click('[data-tab=outline]');
  await page.click('.outline-link');
  assert.equal(await page.textContent('.outline-link'), 'C#');
  await type('a');
  assert.equal(await text(), '## aC#\nbody');
  assert.equal(await page.textContent('.cm-h2'), 'aC#');
});

test('中英文与代码字体独立设置，切换主题、源码和重载后保留', async t => {
  const { page, text, selection } = await blank(t);
  const doc = '春天 Spring\n\n`inline`\n\n~~~js\nlet x = 1\n~~~\n\n    indented\n';
  await page.keyboard.insertText(doc);
  const original = await selection();
  const fonts = () => page.locator('#font-dialog select').evaluateAll(items => items.map(i => i.value));
  const family = selector => page.locator(selector).first().evaluate(el => getComputedStyle(el).fontFamily);
  const defaults = Array(3).fill('Microsoft YaHei');
  assert.deepEqual(await fonts(), defaults);
  assert.match(await family('.cm-line'), /^"Microsoft YaHei"/);
  assert.match(await family('.cm-codeblock'), /^"Microsoft YaHei"/);
  await page.click('#font-settings');
  await page.selectOption('#font-zh', 'SimSun');
  assert.deepEqual(await fonts(), ['SimSun', ...defaults.slice(1)]);
  assert.match(await family('.cm-line'), /SimSun/);
  await page.selectOption('#font-en', 'Georgia');
  await page.selectOption('#font-code', 'Consolas');
  await page.click('#font-done');
  await page.waitForSelector('.cm-content:focus');
  assert.deepEqual(await selection(), original);
  await page.selectOption('#theme-select', 'night');
  assert.match(await family('.cm-line'), /Georgia.*SimSun/);
  assert.match(await family('.cm-inline-code'), /^Consolas/);
  assert.match(await family('.cm-codeblock:has-text("indented")'), /^Consolas/);
  await page.click('#view-toggle');
  assert.match(await family('.is-source .cm-line'), /Georgia.*SimSun/);
  assert.match(await family('.cm-source-code:has-text("let x")'), /^Consolas/);
  await page.reload();
  await page.waitForSelector('.cm-inline-code');
  assert.equal(await text(), doc);
  assert.deepEqual(await fonts(), ['SimSun', 'Georgia', 'Consolas']);
  assert.match(await family('.cm-codeblock'), /^Consolas/);
  await page.click('#font-settings');
  await page.click('#font-reset');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.cm-content:focus');
  assert.deepEqual(await fonts(), defaults);
  assert.match(await family('.cm-line'), /^"Microsoft YaHei"/);
  assert.match(await family('.cm-codeblock'), /^"Microsoft YaHei"/);
});

test('编辑表格之前的段落后仍能修改原单元格', async t => {
  const { page, key, text, type } = await blank(t);
  const table = '| key | value |\n| --- | --- |\n| a | b |';
  await page.keyboard.insertText('Title\n\n' + table);
  await key(mod + '+Home');
  await type('Longer prefix ');
  await page.locator('.cm-table-cell').last().fill('changed');
  assert.equal(await text(), 'Longer prefix Title\n\n' + table.replace(' b ', ' changed '));
  await key('End');
  await type(' a|b');
  assert.ok((await text()).endsWith('| a | changed a\\|b |'));
});

test('行首跳过已排版的前缀，退格可以撤掉标题', async t => {
  const { page, type, key, text } = await blank(t);
  await type('# Title');
  await key('Enter');
  await type('- list');
  await key('Home');
  await type('a ');
  assert.equal(await text(), '# Title\n- a list');
  await page.locator('.cm-h1').click();
  await key('Home');
  await type('My ');
  assert.equal(await text(), '# My Title\n- a list');
  await key('Home');
  await key('Backspace');
  assert.equal(await text(), 'My Title\n- a list');
});

test('正文后空列表项可以退出，重复加粗可还原', async t => {
  const { type, key, text } = await blank(t);
  await type('Intro');
  await key('Enter');
  await type('- ');
  await key('Backspace');
  assert.equal(await text(), 'Intro\n');
  await type('- item');
  await key('Alt+l');
  await key(mod + '+b');
  await key(mod + '+b');
  assert.equal(await text(), 'Intro\n- item');
});

test('未完成的方括号和代码块里的列表符号原样保留', async t => {
  const { page, type, key, text } = await blank(t);
  await type('[note]');
  await key('Enter');
  await type('```');
  await key('Enter');
  await type('- ');
  assert.equal(await page.locator('.cm-line').first().textContent(), '[note]');
  assert.equal(await page.locator('.cm-list-bullet').count(), 0);
  await key('Enter');
  assert.equal(await text(), '[note]\n```\n- \n');
});
