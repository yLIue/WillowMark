import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { copied } from './clipboard.mjs';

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

test('增量预览与完整重算一致，覆盖跨块选区、插入、删除、围栏和表格', async () => {
  const { EditorState, RangeSet } = await import('@codemirror/state');
  const { markdownLanguage } = await import('@codemirror/lang-markdown');
  const { decorate, livePreview, livePreviewField } = await server.ssrLoadModule('/src/live-preview.ts');
  const { gaps, paragraphGaps } = await server.ssrLoadModule('/src/paragraphs.ts');
  const doc = '# 标题\n\n普通 **加粗** 和 [文字](url)\n\n- [ ] 清单\n- 第二条\n\n' +
    '> 引用\n> 下行\n\n~~~js\n一段代码\n~~~\n\n|甲|乙|\n|---|---|\n|1|2|\n\n';
  let state = EditorState.create({ doc: doc.repeat(6), extensions: [markdownLanguage, livePreview, gaps] });
  let seed = 125;
  const pick = n => (seed = seed * 16807 % 2147483647) % n;
  const inserts = ['# ', '字', '', '\n', '~~~\n', '  ', '- ', '**', '> ', '![图](x)', '\n\n'];
  for (let i = 0; i < 600; i++) {
    const from = pick(state.doc.length + 1), to = Math.min(state.doc.length, from + pick(7));
    const insert = inserts[pick(inserts.length)];
    const spec = i % 3 === 0 ? { changes: { from, to, insert }, selection: { anchor: from + insert.length } }
      : { selection: { anchor: from, head: i % 5 ? from : pick(state.doc.length + 1) } };
    state = state.update(spec).state;
    const actual = state.field(livePreviewField), full = RangeSet.of(decorate(state), true);
    assert.ok(actual.size === full.size && RangeSet.eq([actual], [full]), '步骤 ' + i + ' ' + JSON.stringify(spec));
    const all = paragraphGaps(state);
    for (const key of ['lines', 'boundaries']) {
      assert.ok(RangeSet.eq([state.field(gaps)[key]], [RangeSet.of(all[key])]), key + ' 步骤 ' + i);
    }
  }
});

test('比较任意文本，区分增删和空白，支持注入字数规则', async () => {
  const { compareTexts, compareCounts } = await server.ssrLoadModule('/src/comparison/diff.ts');
  const changes = compareTexts('甲\n乙乙\n丙 丁\n原文\n末尾', '甲甲\n乙\n丙丁\n原文');
  assert.deepEqual(changes.map(c => [c.line, c.kind]), [
    [1, 'addition'], [2, 'deletion'], [3, 'whitespace'], [5, 'deletion'],
  ]);
  assert.deepEqual(changes[3].before, ['末尾']);
  assert.deepEqual(compareTexts('不变', '不变'), []);
  for (const [a, b] of [['', '\n'], ['一二', '一\n二'], ['一\n二', '一二'], ['甲\t', '甲  ']]) {
    assert.equal(compareTexts(a, b)[0].kind, 'whitespace');
  }
  assert.deepEqual(compareCounts('𠮷\n', ' 甲 乙 '), { baseline: 1, total: 2, delta: 1 });
  assert.equal(compareCounts('one two', 'three', text => text.split(' ').length).delta, -1);
});

test('快照对比逐行区分相邻的同向修改，插入或删除一行不影响后续配对', async () => {
  const { compareTexts } = await server.ssrLoadModule('/src/comparison/diff.ts');
  const before = ['前言', '## 国内外研究', '目前已有类似的平台。', '## 介绍具体功能', '结尾'];
  const after = ['前言', '## 国内外研究现状', '目前已有一些类似的平台。', '## 主要研究内容', '结尾'];
  const pairs = (a, b) => compareTexts(a.join('\n'), b.join('\n')).map(change =>
    [change.previousLine, change.line, change.before, change.after]);
  assert.deepEqual(pairs(before, after), [
    [2, 2, [before[1]], [after[1]]],
    [3, 3, [before[2]], [after[2]]],
    [4, 4, [before[3]], [after[3]]],
  ]);
  after.splice(2, 0, '调研范围如下。');
  const expected = [
    [2, 2, [before[1]], [after[1]]],
    [3, 3, [], [after[2]]],
    [3, 4, [before[2]], [after[3]]],
    [4, 5, [before[3]], [after[4]]],
  ];
  assert.deepEqual(pairs(before, after), expected);
  assert.deepEqual(pairs(after, before), expected.map(([i, j, a, b]) => [j, i, b, a]));
  assert.deepEqual(pairs(['甲乙', '丙丁'], ['甲', '乙丙丁']), [
    [1, 1, ['甲乙', '丙丁'], ['甲', '乙丙丁']],
  ]);
});

test('侧栏收起时整栏滑出，窄窗口切换版本面板不会留下空隙', async t => {
  const { page } = await blank(t);
  await page.setViewportSize({ width: 900, height: 600 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const sidebar = page.locator('#sidebar');
  const toggle = page.locator('#sidebar-toggle');
  const workspace = page.locator('#workspace');
  const width = (await sidebar.boundingBox()).width;
  await toggle.click();
  await sidebar.waitFor({ state: 'hidden' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal((await workspace.boundingBox()).x, 0);
  const offset = await page.evaluate(() => {
    const panel = document.querySelector('#sidebar');
    document.querySelector('#versions').hidden = false;
    const motions = panel.getAnimations();
    for (const motion of motions) {
      motion.currentTime = motion.effect.getTiming().duration / 2;
    }
    const left = document.querySelector('#workspace').getBoundingClientRect().left;
    for (const motion of motions) motion.finish();
    return left;
  });
  assert.equal(offset, 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const narrow = (await sidebar.boundingBox()).width;
  assert.ok(narrow > 0 && narrow < width);
  assert.equal((await workspace.boundingBox()).x, narrow);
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

async function selectMarkdown(page, doc, anchor = 0, head = doc.length) {
  await page.evaluate(({ doc, anchor, head }) => {
    const editor = window.__willowDev.editor;
    editor.setDoc(doc);
    editor.view.dispatch({ selection: { anchor, head } });
    editor.focus();
  }, { doc, anchor, head });
}

async function paste(page, text) {
  await page.evaluate(text => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    window.__willowDev.editor.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', {
      clipboardData, bubbles: true, cancelable: true,
    }));
  }, text);
}

test('预览粘贴多行正文自动分段，替换、光标和撤销按一次粘贴处理', async t => {
  const { page, key, text, selection } = await blank(t);
  await selectMarkdown(page, '前旧后', 1, 2);
  await paste(page, '甲\r\n乙\r\n丙');
  assert.equal(await text(), '前甲\n\n乙\n\n丙后');
  assert.deepEqual(await selection(), [8, 8, '']);
  assert.equal(await page.locator('.cm-paragraph-gap').count(), 2);
  await key(mod + '+z');
  assert.equal(await text(), '前旧后');
  await key(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');
  assert.equal(await text(), '前甲\n\n乙\n\n丙后');
  await key(mod + '+a');
  assert.equal(await copied(page), '前甲\n乙\n丙后');
});

test('粘贴只补正文缺少的空行，保留首尾换行、已有留白和 Markdown 结构', async t => {
  const { page, text } = await blank(t);
  const blocks = '甲  \n乙\\\n丙\n\n- 甲\n- 乙\n\n> 一\n> 二\n\n~~~\nx\ny\n~~~\n\n|甲|乙|\n|---|---|\n|1|2|\n';
  await paste(page, '\n一\n二\n\n三\n\n\n四\n \n五\n六\n\n' + blocks);
  assert.equal(await text(), '\n一\n\n二\n\n三\n\n\n四\n \n五\n\n六\n\n' + blocks);
});

test('粘贴到代码块、源码模式和纯文本文件时保留单换行', async t => {
  const { page, key, text } = await blank(t);
  const input = '甲\n乙\n丙';
  await selectMarkdown(page, '~~~\n\n~~~', 4, 4);
  await paste(page, input);
  assert.equal(await text(), '~~~\n' + input + '\n~~~');
  await key(mod + '+/');
  await key(mod + '+a');
  await paste(page, input);
  assert.equal(await text(), input);
  await key(mod + '+/');
  await page.evaluate(() => window.__willowDev.editor.setDoc('', 'text'));
  await paste(page, input);
  assert.equal(await text(), input);
});

test('多光标粘贴先按行分配，同一段文字粘到正文和代码中分别处理', async t => {
  const { page, text, key } = await blank(t);
  const doc = '文\n\n~~~\n码\n~~~';
  await selectMarkdown(page, doc, 1, 1);
  await page.evaluate(() => {
    const { view } = window.__willowDev.editor;
    const Selection = view.state.selection.constructor;
    view.dispatch({ selection: Selection.create([Selection.cursor(1), Selection.cursor(8)]) });
  });
  await paste(page, '甲\n乙');
  assert.equal(await text(), '文甲\n\n~~~\n码乙\n~~~');
  await key(mod + '+z');
  await paste(page, '甲\n乙\n丙');
  assert.equal(await text(), '文甲\n\n乙\n\n丙\n\n~~~\n码甲\n乙\n丙\n~~~');
});

test('预览和源码都默认复制纯文本，Shift 只让本次复制保留 Markdown', async t => {
  const { page, text, selection, key } = await blank(t);
  const doc = '# 标题 ###\n\n> - [x] ***重点***和~~旧稿~~\n\n1. [文字 **加粗**](https://a.b "提示") ![插图](img.png)\n2. <https://a.b>';
  const expected = '标题\n重点和旧稿\n\n文字 加粗 插图\nhttps://a.b';
  await selectMarkdown(page, doc);
  for (let i = 0; i < 2; i++) {
    assert.equal(await copied(page), expected);
    assert.equal(await copied(page, mod + '+Shift+c'), doc);
    assert.equal(await copied(page), expected);
    assert.equal(await text(), doc);
    assert.deepEqual(await selection(), [0, doc.length, doc]);
    await key(mod + '+/');
  }
  assert.equal(await copied(page, mod + '+x'), doc);
  assert.equal(await text(), '');
  await key(mod + '+z');
  assert.equal(await text(), doc);
});

test('普通复制只略过预览隐藏的段间空行，保留额外空行和代码排版', async t => {
  const { page, key } = await blank(t);
  const doc = '# 标题\n\n**甲**\n\n乙\n丙\n\n\n丁\n\n~~~\nx\n\ny\n~~~';
  await selectMarkdown(page, doc);
  assert.equal(await copied(page), '标题\n甲\n乙\n丙\n\n丁\nx\n\ny');
  assert.equal(await copied(page, mod + '+Shift+c'), doc);
  await key(mod + '+/');
  await selectMarkdown(page, doc, doc.indexOf('丙'), doc.indexOf('甲'));
  assert.equal(await copied(page), '甲\n乙\n');
});

test('预览从标题首字拖到正文，复制原文时带回隐藏的标题标记', async t => {
  const { page, selection, text } = await blank(t);
  const doc = '前一段\n\n## 国内外研究现状\n目前已有类似的平台。\n接下来是正文。';
  const start = doc.indexOf('国');
  await selectMarkdown(page, doc, start, start);
  const [first, last] = await page.evaluate(() => {
    const { view } = window.__willowDev.editor;
    return [view.coordsAtPos(view.state.selection.main.head, 1), view.coordsAtPos(view.state.doc.length, -1)];
  });
  await page.mouse.move(first.left + 1, (first.top + first.bottom) / 2);
  await page.mouse.down();
  await page.mouse.move(last.right + 1, (last.top + last.bottom) / 2, { steps: 8 });
  await page.mouse.up();
  const before = await selection();
  assert.equal(before[0], start);
  assert.equal(await copied(page, mod + '+Shift+c'), doc.slice(doc.indexOf('##')));
  assert.equal(await copied(page), doc.slice(start));
  assert.deepEqual(await selection(), before);
  assert.equal(await text(), doc);
});

test('标题选区只补完整的预览标题，反选也生效，源码和代码块严格按选区复制', async t => {
  const { page, key } = await blank(t);
  const raw = () => copied(page, mod + '+Shift+c');
  const doc = '### 研究现状\n下一行';
  await selectMarkdown(page, doc, doc.length, 4);
  assert.equal(await raw(), doc);
  await selectMarkdown(page, doc, 4, 8);
  assert.equal(await raw(), '### 研究现状');
  await key(mod + '+/');
  assert.equal(await raw(), '研究现状');
  await selectMarkdown(page, doc, 4, 6);
  assert.equal(await raw(), '研究');
  await selectMarkdown(page, doc, 6, doc.length);
  assert.equal(await raw(), '现状\n下一行');
  await selectMarkdown(page, '~~~md\n## 示例\n~~~', 9, 11);
  assert.equal(await raw(), '示例');
});

test('按完整语法裁剪反向选区，代码、转义、普通符号和直接选中的地址不丢失', async t => {
  const { page } = await blank(t);
  const doc = '**甲乙**与[丙丁](https://a.b)及 *戊己*';
  await selectMarkdown(page, doc, doc.indexOf('己'), doc.indexOf('乙'));
  assert.equal(await copied(page), '乙与丙丁及 戊');
  await selectMarkdown(page, doc, doc.indexOf('https'), doc.indexOf(')'));
  assert.equal(await copied(page), 'https://a.b');
  await selectMarkdown(page, 'arr[i][j] [说明][ID] [id] [未闭合\n\n[id]: https://a.b');
  assert.equal(await copied(page), 'arr[i][j] 说明 id [未闭合');
  await selectMarkdown(page, 'C# 2 * 3 a_b [备注] \\*原样\\* `# **字**`\n\n~~~md\n# **代码**\n  - [x] a\n~~~');
  assert.equal(await copied(page), 'C# 2 * 3 a_b [备注] *原样* # **字**\n# **代码**\n  - [x] a');
  await selectMarkdown(page, '~~~md\n# **代码**\n~~~', 8, 12);
  assert.equal(await copied(page), '**代码');
  await selectMarkdown(page, '标题\n===\n\n---\n\n~~~md\n**未闭合');
  assert.equal(await copied(page), '标题\n\n\n**未闭合');
});

test('整行、多选和表格按各自的选区复制，单元格换行不影响后面的文字', async t => {
  const { page } = await blank(t);
  const doc = '# **一**\n\n- *二*';
  await selectMarkdown(page, doc, 5, 5);
  assert.equal(await copied(page), '一');
  assert.equal(await copied(page, mod + '+Shift+c'), '# **一**');
  await page.evaluate(() => {
    const { view } = window.__willowDev.editor;
    const Selection = view.state.selection.constructor;
    view.dispatch({ selection: Selection.create([Selection.range(0, 7), Selection.cursor(8), Selection.range(11, 14)]) });
  });
  assert.equal(await copied(page), '一\n二');
  await selectMarkdown(page, '| 姓名 | 备注 |\n| --- | --- |\n| A\\|B | 首行<br>**次行** |\n| 空 | |');
  assert.equal(await copied(page), '姓名\t备注\nA|B\t首行\n次行\n空\t');
  const cell = page.locator('.cm-table-cell[data-row="1"][data-col="1"]');
  await cell.focus();
  await cell.evaluate(input => input.setSelectionRange(3, 9));
  assert.equal(await copied(page), '次行');
  await cell.fill('**甲|乙**');
  await cell.selectText();
  assert.equal(await copied(page), '甲|乙');
});

test('字数随正文更新，区分汉字、字母、数字和标点，组合字符只计一次', async t => {
  const { page, key } = await blank(t);
  const count = page.locator('#word-count');
  await count.getByText('0 字', { exact: true }).waitFor();
  await page.keyboard.insertText('# 𠮷柳，**ABC** e\u0301　１２！👩‍💻\n\n- [x] [秋](https://site.test/1 "标题")\n\n~~~js\nlet a = 1\n~~~');
  await count.getByText('9 字', { exact: true }).waitFor();
  await count.click();
  const panel = page.locator('#statistics');
  assert.ok(await panel.isVisible());
  const details = await panel.locator('[data-metric]').evaluateAll(rows =>
    Object.fromEntries(rows.map(row => [row.dataset.metric, row.querySelector('span').textContent])));
  assert.deepEqual(details, {
    total: '9', han: '3', letters: '4', digits: '2', punctuation: '2', other: '1', characters: '12', lines: '7',
  });
  await key('Escape');
  await panel.waitFor({ state: 'hidden' });
  await key(mod + '+/');
  assert.equal(await count.textContent(), '9 字');
  await key(mod + '+z');
  await count.getByText('0 字', { exact: true }).waitFor();
  await key(mod + '+y');
  await count.getByText('9 字', { exact: true }).waitFor();
  await count.click();
  await key('F8');
  await panel.waitFor({ state: 'hidden' });
  await key('Escape');
  assert.ok(await count.isVisible());
});

test('点统计项切换底栏，编辑和重载后保留选择，也能切回总字数', async t => {
  const { page } = await blank(t);
  const count = page.locator('#word-count');
  const panel = page.locator('#statistics');
  const selected = panel.getByRole('button', { pressed: true });
  await page.keyboard.insertText('甲乙 A1！');
  await count.getByText('4 字', { exact: true }).waitFor();
  await count.click();
  assert.equal(await selected.getAttribute('data-metric'), 'total');
  await panel.getByRole('button', { name: /汉字/ }).click();
  assert.ok(await panel.isHidden());
  assert.equal(await count.textContent(), '汉字 2');
  await page.locator('.cm-content').focus();
  await page.keyboard.insertText('丙');
  await count.getByText('汉字 3', { exact: true }).waitFor();
  await page.reload();
  await count.getByText('汉字 3', { exact: true }).waitFor();
  await count.click();
  assert.equal(await selected.getAttribute('data-metric'), 'han');
  await panel.getByRole('button', { name: /字符总数/ }).press('Enter');
  assert.equal(await count.textContent(), '字符总数 6');
  await count.click();
  await panel.getByRole('button', { name: /总字数/ }).click();
  assert.equal(await count.textContent(), '5 字');
});

test('表格与行内代码保留正文，纯文本保留 Markdown 标记', async () => {
  const { countText } = await server.ssrLoadModule('/src/statistics.ts');
  const text = '| 甲 | 乙 |\n| --- | --- |\n| `a` | 3！ |';
  assert.deepEqual(countText({ text, format: 'markdown' }), {
    total: 4, han: 2, letters: 1, digits: 1, punctuation: 1, other: 0, characters: 5, lines: 3,
  });
  assert.equal(countText({ text, format: 'text' }).characters, 22);
  assert.equal(countText({ text: '\\*a-b! #', format: 'markdown' }).punctuation, 4);
  assert.equal(countText({ text: '甲\r\n乙\r丙', format: 'text' }).lines, 3);
  const links = countText({ text: '[备注] [甲][id] arr[i][j]\n\n[id]: https://example.com', format: 'markdown' });
  assert.equal(links.punctuation, 6);
  assert.equal(links.total, 8);
});

test('切换对照文本会更新每项差值，取消后只保留当前字数', async t => {
  const { page } = await blank(t);
  await page.keyboard.insertText('柳树 AB！');
  const count = page.locator('#word-count');
  await count.getByText('4 字', { exact: true }).waitFor();
  const compare = text => page.evaluate(text => window.__willowDev.statistics.compare(
    text === null ? undefined : { label: '另一篇', text, format: 'markdown' }
  ), text);
  await compare('柳树下');
  await count.locator('.count-increase').waitFor();
  assert.equal(await count.textContent(), '4 字+1');
  await count.click();
  assert.equal(await page.textContent('#statistics-reference'), '对照 · 另一篇');
  assert.equal(await page.textContent('[data-metric="han"] .count-decrease'), '-1');
  assert.equal(await page.textContent('[data-metric="letters"] .count-increase'), '+2');
  await page.click('[data-metric="han"] .count-decrease');
  assert.equal(await count.textContent(), '汉字 2-1');
  await count.click();
  await page.click('[data-metric="total"]');
  await compare('**草木**皆有情');
  await count.locator('.count-decrease').waitFor();
  assert.equal(await count.textContent(), '4 字-1');
  await compare('树下乘凉');
  await count.locator('.count-unchanged').waitFor();
  assert.equal(await count.textContent(), '4 字±0');
  await compare(null);
  assert.equal(await count.textContent(), '4 字');
  assert.equal(await page.locator('#statistics-list [class^="count-"]').count(), 0);
});

test('短文不启动统计线程，长文及对照切回短文后旧结果不会覆盖新统计', async t => {
  const { page } = await blank(t);
  const count = page.locator('#word-count');
  await page.keyboard.insertText('柳树');
  await count.getByText('2 字', { exact: true }).waitFor();
  assert.equal(page.workers().length, 0);
  await page.keyboard.insertText('甲'.repeat(3000));
  await count.getByText('3,002 字', { exact: true }).waitFor();
  assert.equal(page.workers().length, 1);
  await page.evaluate(() => {
    const { statistics, editor } = window.__willowDev;
    const compare = text => statistics.compare({ text, label: '对照', format: 'markdown' });
    compare('乙'.repeat(20000));
    compare('丙');
    editor.view.dispatch({ changes: { from: 0, to: editor.view.state.doc.length, insert: '春天' } });
  });
  await count.getByText('2 字+1', { exact: true }).waitFor();
  await page.keyboard.insertText('好'.repeat(3000));
  await count.getByText('3,002 字+3,001', { exact: true }).waitFor();
});

test('隐藏的大纲按需生成，重新打开定位到最新正文', async t => {
  const { page, selection } = await blank(t);
  await page.keyboard.insertText('# 春天');
  const links = page.locator('.outline-link');
  assert.equal(await links.count(), 0);
  await page.click('[data-tab=outline]');
  assert.equal(await links.textContent(), '春天');
  await page.click('[data-tab=files]');
  await page.locator('.cm-content').focus();
  await page.keyboard.insertText('\n\n## 柳树');
  await page.click('[data-tab=outline]');
  await links.last().click();
  assert.deepEqual(await selection(), [9, 9, '']);
});

test('从普通文本进入内嵌 HTML 后能补全结束标签并撤销', async t => {
  const { page, type, text, key } = await blank(t);
  await type('<div');
  await page.waitForFunction(() => {
    const { state } = window.__willowDev.editor.view;
    return state.tree.resolveInner(2, 1).name === 'TagName';
  });
  await type('>');
  assert.equal(await text(), '<div></div>');
  await key(mod + '+z');
  assert.doesNotMatch(await text(), /<\/div>/);
});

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
  assert.equal(await text(), '# Typora\nHello **markdown** editor\n\n- [GitHub](github.github.com/github-flavored-markdown) and `code`, *real* text');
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

test('修改文首后远处的任务框和表格仍操作当前文档的正确位置', async t => {
  const { page, text } = await blank(t);
  const doc = '正文\n\n'.repeat(20) + '- [ ] 待办\n\n| 名 | 值 |\n| --- | --- |\n| 甲 | 乙 |';
  await selectMarkdown(page, doc, 0, 0);
  await page.keyboard.insertText('新开头');
  // 保持选区在文首，滚动使 CodeMirror 挂载文末控件。
  await page.locator('#workspace').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.locator('.cm-taskbox').click();
  await page.locator('tbody textarea').last().fill('丙');
  assert.equal(await text(), '新开头' + doc.replace('[ ]', '[x]').replace('乙', '丙'));
});

test('Ctrl+/ 兼容主键盘和小键盘的斜杠键，长按只切换一次', async t => {
  const { page, key, text } = await blank(t);
  await key('/');
  const editor = page.locator('.cm-content');
  const toggle = page.locator('#view-toggle');
  const slash = { key: '／', code: 'Slash', ctrlKey: true };
  await editor.dispatchEvent('keydown', slash);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await editor.dispatchEvent('keydown', { ...slash, repeat: true });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await editor.dispatchEvent('keydown', { key: 'Divide', code: 'NumpadDivide', ctrlKey: true });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await text(), '/');
});

test('正文回车分段，Shift+Enter 段内换行，源码保留完整空行', async t => {
  const { page, key, text } = await blank(t);
  await page.keyboard.insertText('第一段');
  await key('Enter');
  assert.equal(await text(), '第一段\n\n');
  await page.keyboard.insertText('第二段');
  await key('Shift+Enter');
  await page.keyboard.insertText('段内换行');
  const doc = '第一段\n\n第二段\n段内换行';
  assert.equal(await text(), doc);
  const positions = () => page.locator('.cm-line').evaluateAll(lines =>
    lines.map(line => line.getBoundingClientRect().top));
  const [first, , second, third] = await positions();
  const paragraph = second - first;
  const line = third - second;
  assert.ok(line < paragraph && paragraph < 2 * line);
  await key(mod + '+/');
  assert.equal(await text(), doc);
  const [a, b, c] = await positions();
  assert.equal(c - b, b - a);
  assert.ok(c - a > paragraph);
  await key('Enter');
  assert.equal(await text(), doc + '\n');
  await key(mod + '+/');
  assert.equal(await page.locator('.cm-paragraph-gap').count(), 1);
});

test('段中分段后，方向键、退格与撤销都按一个段落边界操作', async t => {
  const { page, key, text, selection } = await blank(t);
  await selectMarkdown(page, '甲乙', 1, 1);
  await key('Enter');
  assert.equal(await text(), '甲\n\n乙');
  assert.deepEqual(await selection(), [3, 3, '']);
  await key('ArrowLeft');
  assert.deepEqual(await selection(), [1, 1, '']);
  await key('ArrowRight');
  assert.deepEqual(await selection(), [3, 3, '']);
  await key('Backspace');
  assert.equal(await text(), '甲乙');
  await key(mod + '+z');
  assert.equal(await text(), '甲\n\n乙');
  await key(mod + '+z');
  assert.equal(await text(), '甲乙');
});

test('预览中点击或用方向键经过标题下的分隔空行，光标直接到正文', async t => {
  const { page, key, text, selection } = await blank(t);
  const title = '## 写作/翻译';
  const doc = title + '\n\n我给你推荐一个旅游景点';
  const body = title.length + 2;
  await selectMarkdown(page, doc, title.length, title.length);
  await key('ArrowRight');
  assert.deepEqual(await selection(), [body, body, '']);
  await key('ArrowLeft');
  assert.deepEqual(await selection(), [title.length, title.length, '']);
  await page.locator('.cm-paragraph-gap').click();
  assert.deepEqual(await selection(), [body, body, '']);
  assert.equal(await text(), doc);
  await key('Backspace');
  assert.equal(await text(), doc.replace('\n\n', ''));
  await key(mod + '+z');
  assert.equal(await text(), doc);
});

test('源码能定位标题下的空行，切回预览后输入不会写进分隔行', async t => {
  const { page, key, text, selection } = await blank(t);
  await selectMarkdown(page, '# 甲\n\n乙', 3, 3);
  await key(mod + '+/');
  await key('ArrowRight');
  assert.deepEqual(await selection(), [4, 4, '']);
  await key(mod + '+/');
  await page.keyboard.insertText('丙');
  assert.equal(await text(), '# 甲\n\n丙乙');
});

test('标题后回车形成分隔行时跳到正文，只跳过第一行留白', async t => {
  const { page, key, text, selection } = await blank(t);
  const title = '###### 标题';
  await selectMarkdown(page, title + '\n正文', title.length, title.length);
  await key('Enter');
  assert.equal(await text(), title + '\n\n正文');
  assert.deepEqual(await selection(), [title.length + 2, title.length + 2, '']);

  const doc = title + '\n\n\n正文\n~~~\n## 示例\n\n代码\n~~~';
  await selectMarkdown(page, doc, title.length, title.length);
  assert.equal(await page.locator('.cm-paragraph-gap').count(), 1);
  await key('ArrowRight');
  await page.keyboard.insertText('新段');
  assert.equal(await text(), doc.replace('\n\n\n', '\n\n新段\n'));
});

test('旧文档只压缩段间空行，代码空行和引用续行保持原样', async t => {
  const { page, key, text } = await blank(t);
  const doc = '甲\n\n乙\n丙\n\n~~~\nx\n\ny\n~~~\n> 引用';
  await selectMarkdown(page, doc, doc.length);
  assert.equal(await page.locator('.cm-paragraph-gap').count(), 2);
  assert.equal(await page.locator('.cm-codeblock.cm-paragraph-gap').count(), 0);
  await key('Enter');
  assert.equal(await text(), doc + '\n> ');
});

test('仅源码显示行号，空行计数但隐藏号码，自动折行不额外编号', async t => {
  const { page, key, text } = await blank(t);
  const doc = '长行'.repeat(80) + '\n\n末行';
  await page.keyboard.insertText(doc);
  const numbers = page.locator('.cm-lineNumbers .cm-gutterElement:visible');
  assert.equal(await numbers.count(), 0);
  await key(mod + '+/');
  assert.deepEqual(await numbers.allTextContents(), ['1', '', '3']);
  await key('Enter');
  assert.deepEqual(await numbers.allTextContents(), ['1', '', '3', '']);
  await key('Backspace');
  assert.deepEqual(await numbers.allTextContents(), ['1', '', '3']);
  await key(mod + '+/');
  assert.equal(await numbers.count(), 0);
  assert.equal(await text(), doc);
});

test('源码空白行输入文字后显示行号，删去文字后再次隐藏', async t => {
  const { page, key } = await blank(t);
  await key(mod + '+/');
  const number = page.locator('.cm-lineNumbers .cm-activeLineGutter');
  assert.equal(await number.textContent(), '');
  await page.keyboard.insertText(' \t ');
  assert.equal(await number.textContent(), '');
  await page.keyboard.insertText('字');
  assert.equal(await number.textContent(), '1');
  await key('Backspace');
  assert.equal(await number.textContent(), '');
});

test('源码高亮跟随光标，折行和空行的行号栏与正文一起高亮，预览不显示', async t => {
  const { page, key } = await blank(t);
  const longLine = '长行'.repeat(80);
  await page.keyboard.insertText(longLine + '\n\n末行');
  await key(mod + '+/');
  const line = page.locator('.cm-line.cm-activeLine');
  const number = page.locator('.cm-lineNumbers .cm-activeLineGutter');
  assert.equal(await number.textContent(), '3');
  await key('ArrowUp');
  assert.equal(await number.textContent(), '');
  assert.equal(await line.textContent(), '');
  const background = el => getComputedStyle(el).backgroundColor;
  assert.equal(await number.evaluate(background), await line.evaluate(background));
  await page.locator('.cm-line').first().click();
  assert.equal(await line.textContent(), longLine);
  assert.equal(await number.textContent(), '1');
  const color = await line.evaluate(background);
  const lastLine = page.locator('.cm-line').last();
  assert.equal(await number.evaluate(background), color);
  assert.notEqual(await lastLine.evaluate(background), color);
  const { height } = await line.boundingBox();
  assert.ok(height > (await lastLine.boundingBox()).height);
  assert.equal((await number.boundingBox()).height, height);
  await key(mod + '+/');
  assert.equal(await line.count(), 0);
  assert.equal(await number.count(), 0);
});

test('各主题切换源码后保持正文字号和行高', async t => {
  const { page, type } = await blank(t);
  await type('body');
  const metrics = selector => page.locator(selector).first().evaluate(el => {
    const { fontSize, lineHeight } = getComputedStyle(el);
    return [fontSize, lineHeight];
  });
  for (const theme of ['classic', 'github', 'night', 'newsprint']) {
    await page.selectOption('#theme-select', theme);
    const preview = await metrics('.cm-line');
    await page.click('#view-toggle');
    assert.deepEqual(await metrics('.is-source .cm-line'), preview, theme);
    assert.deepEqual(await metrics('.cm-lineNumbers .cm-gutterElement:visible'), preview, theme);
    await page.click('#view-toggle');
  }
});

test('各主题的源码标题保留井号并沿用预览字号，行号使用主题淡色', async t => {
  const { page, text } = await blank(t);
  const headings = ['# 一级', '## 自我介绍', '### 三级', '#### 四级', '##### 五级', '###### 六级'];
  const doc = [...headings, '正文', '~~~md', '## 代码', '~~~'].join('\n');
  await selectMarkdown(page, doc, 0, 0);
  const sizes = () => page.locator('.cm-content .cm-line').evaluateAll(lines =>
    lines.map(line => getComputedStyle(line.firstElementChild ?? line).fontSize));
  for (const theme of ['classic', 'github', 'night', 'newsprint']) {
    await page.selectOption('#theme-select', theme);
    const preview = await sizes();
    await page.click('#view-toggle');
    const source = await sizes();
    const body = headings.length;
    assert.deepEqual(source.slice(0, body), preview.slice(0, body), theme);
    assert.ok(parseFloat(source[1]) > parseFloat(source[body]), theme);
    assert.equal(source[body + 2], source[body], theme);
    assert.equal(await page.locator('.is-source .cm-line').nth(1).textContent(), '## 自我介绍');
    const [color, faint] = await page.locator('.cm-lineNumbers .cm-gutterElement:visible').first().evaluate(el => {
      const style = getComputedStyle(el);
      return [style.color, style.getPropertyValue('--faint').trim()];
    });
    const rgb = faint.match(/\w\w/g).map(hex => parseInt(hex, 16)).join(', ');
    assert.equal(color, `rgb(${rgb})`, theme);
    await page.click('#view-toggle');
  }
  assert.equal(await text(), doc);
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

test('表头回车建表并进入第一格，Ctrl+Enter 在当前行下方同列继续输入', async t => {
  const { page, key, text } = await blank(t);
  await page.keyboard.insertText('|你好|不是|');
  await key('Enter');
  const cells = page.locator('.cm-table-cell');
  assert.equal(await cells.count(), 4);
  const header = '|你好|不是|\n| --- | --- |';
  assert.equal(await text(), header + '\n|  |  |');
  await page.keyboard.insertText('甲');
  await key('Tab');
  await page.keyboard.insertText('乙');
  await key('Control+Enter');
  await page.keyboard.insertText('丙');
  assert.equal(await text(), header + '\n| 甲 | 乙 |\n|  | 丙 |');
  await cells.first().focus();
  await key('Control+Enter');
  await page.keyboard.insertText('前');
  assert.equal(await text(), header + '\n| 前 |  |\n| 甲 | 乙 |\n|  | 丙 |');
});

test('单元格与正文共用撤销记录，跨格撤销和重做不重复记账', async t => {
  const { page, key, text, type } = await blank(t);
  const table = '| A | B |\n| --- | --- |\n| 甲乙 | b |';
  await selectMarkdown(page, table, 0, 0);
  const cells = page.locator('tbody .cm-table-cell');
  await cells.first().focus();
  await key('Home');
  await key('ArrowRight');
  await type('abc');
  await key('Tab');
  await key('End');
  await type('123');
  await key(mod + '+z');
  assert.equal(await cells.last().inputValue(), 'b');
  assert.equal(await text(), table.replace('甲乙', '甲abc乙'));
  await key(mod + '+z');
  assert.equal(await text(), table);
  assert.equal(await cells.first().inputValue(), '甲乙');
  await key(mod + '+Shift+z');
  assert.equal(await cells.first().inputValue(), '甲abc乙');
  await key(mod + '+y');
  assert.equal(await cells.last().inputValue(), 'b123');
  await page.evaluate(() => window.__willowDev.editor.focus());
  await key(mod + '+z');
  assert.equal(await text(), table.replace('甲乙', '甲abc乙'));
});

test('单元格里一次选词只撤销一次，换行和删除分别撤销，光标留在改动处', async t => {
  const { page, key, text } = await blank(t);
  const table = '| A | B |\n| --- | --- |\n| 甲乙 | b |';
  await selectMarkdown(page, table, 0, 0);
  const cell = page.locator('tbody .cm-table-cell').first();
  await cell.focus();
  await key('Home');
  await key('ArrowRight');
  const session = await page.context().newCDPSession(page);
  for (const value of ['q', 'qiu', 'qiubai']) {
    await session.send('Input.imeSetComposition', {
      text: value, selectionStart: value.length, selectionEnd: value.length,
    });
  }
  await page.keyboard.insertText('秋白');
  assert.equal(await text(), table.replace('甲乙', '甲秋白乙'));
  await key('Shift+Enter');
  await key('Backspace');
  await key(mod + '+z');
  assert.equal(await cell.inputValue(), '甲秋白\n乙');
  assert.equal(await text(), table.replace('甲乙', '甲秋白<br>乙'));
  await key(mod + '+z');
  assert.equal(await cell.inputValue(), '甲秋白乙');
  await key(mod + '+z');
  assert.equal(await text(), table);
  assert.equal(await cell.inputValue(), '甲乙');
  assert.equal(await cell.evaluate(input => input.selectionStart), 1);
  await page.keyboard.insertText('丙');
  assert.equal(await text(), table.replace('甲乙', '甲丙乙'));
});

test('在长文末尾的单元格里撤销后，编辑位置仍可见', async t => {
  const { page, key, type } = await blank(t);
  const table = '| A | B |\n| --- | --- |\n| a | b |';
  await selectMarkdown(page, '正文\n\n'.repeat(100) + table, 0, 0);
  await page.locator('#workspace').evaluate(el => { el.scrollTop = el.scrollHeight; });
  const cell = page.locator('.cm-table-cell').last();
  await cell.click();
  await type('123');
  await key(mod + '+z');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.cm-table-cell:focus').count(), 1);
  assert.equal(await cell.inputValue(), 'b');
  assert.ok((await cell.boundingBox()).y < page.viewportSize().height);
});

test('在新行里按一次撤销插行，再按一次撤销上次输入', async t => {
  const { page, key, text, type } = await blank(t);
  const table = '| A | B |\n| --- | --- |\n| a | b |';
  await selectMarkdown(page, table, 0, 0);
  await page.locator('.cm-table-cell').last().focus();
  await key('End');
  await type('123');
  await key(mod + '+Enter');
  await key(mod + '+z');
  assert.equal(await text(), table.replace(' b ', ' b123 '));
  await key(mod + '+z');
  assert.equal(await text(), table);
});

test('Shift+Enter 在光标处换行，源码和预览切换后保留多行内容', async t => {
  const { page, key, text } = await blank(t);
  const table = '| A | B |\n| --- | --- |\n| 甲乙 | b |';
  await page.keyboard.insertText(table);
  const cell = page.locator('tbody .cm-table-cell').first();
  await cell.focus();
  const height = (await cell.boundingBox()).height;
  await key('Home');
  await key('ArrowRight');
  await key('Shift+Enter');
  await key('End');
  await key('Shift+Enter');
  assert.equal(await text(), table.replace('甲乙', '甲<br>乙<br>'));
  await page.keyboard.insertText('丙');
  await key(mod + '+/');
  await key(mod + '+/');
  assert.equal(await cell.inputValue(), '甲\n乙\n丙');
  assert.ok((await cell.boundingBox()).height > height * 2);
  assert.equal(await text(), table.replace('甲乙', '甲<br>乙<br>丙'));
});

test('建表保留相邻正文，转义竖线不增加列数', async t => {
  const { page, key, text } = await blank(t);
  await page.keyboard.insertText('前文\n|A\\|B|C\\\\|D|\n后文');
  await key('ArrowUp');
  await key('End');
  await key('Enter');
  assert.equal(await page.locator('.cm-table-cell').count(), 6);
  assert.equal(await text(), '前文\n\n|A\\|B|C\\\\|D|\n| --- | --- | --- |\n|  |  |  |\n\n后文');
});

test('代码块、普通正文和源码模式不触发自动建表', async t => {
  const { page, key, text } = await blank(t);
  await page.keyboard.insertText('正文 |a|b|');
  await key('Enter');
  await page.keyboard.insertText('~~~\n|a|b|');
  await key('Enter');
  await page.keyboard.insertText('~~~\n');
  await key(mod + '+/');
  await page.keyboard.insertText('|a|b|');
  await key('Enter');
  assert.equal(await text(), '正文 |a|b|\n\n~~~\n|a|b|\n~~~\n|a|b|\n');
});

test('配色即时应用到预览和源码，按主题保存，支持单项和整组恢复', async t => {
  const { page, text, selection, key } = await blank(t);
  const doc = '# 一级 **强调**\n## 二级\n### 三级\n#### 四级\n##### 五级\n###### 六级\n\n*斜体* [链接](url) `代码`\n正文';
  await page.keyboard.insertText(doc);
  const original = await selection();
  const color = (selector, property = 'color') => page.locator(selector).first()
    .evaluate((el, prop) => getComputedStyle(el)[prop], property);
  const defaults = await color('.cm-h1');
  const set = (name, value) => page.fill('#color-' + name, value);
  await page.click('#color-settings');
  for (let level = 1; level <= 6; level++) {
    await set('h' + level, '#12345' + level);
    assert.equal(await color('.cm-h' + level), `rgb(18, 52, ${80 + level})`);
  }
  assert.equal(await color('.cm-strong'), 'rgb(18, 52, 81)');
  await page.getByLabel('加粗色值').fill('abcd12');
  assert.equal(await color('.cm-strong'), 'rgb(171, 205, 18)');
  await page.getByLabel('加粗色值').fill('xyz');
  assert.equal(await color('.cm-strong'), 'rgb(171, 205, 18)');
  await set('cursor', '#ffaa00');
  await set('text', '#123456');
  for (const part of ['em', 'link', 'code']) await set(part, '#884422');
  await page.click('#color-done');
  await page.waitForSelector('.cm-content:focus');
  assert.deepEqual(await selection(), original);
  assert.equal(await text(), doc);
  for (const source of [false, true]) {
    if (source) await page.click('#view-toggle');
    assert.equal(await color('.cm-h1'), 'rgb(18, 52, 81)');
    assert.equal(await color('.cm-content'), 'rgb(18, 52, 86)');
    assert.equal(await color('.cm-cursor', 'borderLeftColor'), 'rgb(255, 170, 0)');
    assert.equal(await color(source ? '.cm-source-strong' : '.cm-strong'), 'rgb(171, 205, 18)');
    for (const part of ['em', 'link', 'code']) {
      const preview = part === 'code' ? 'inline-code' : part;
      assert.equal(await color(source ? '.cm-source-' + part : '.cm-' + preview), 'rgb(136, 68, 34)');
    }
  }
  await page.click('#color-settings');
  await page.getByRole('button', { name: '恢复加粗默认色' }).click();
  await key('Escape');
  assert.equal(await color('.cm-source-strong'), 'rgb(18, 52, 81)');
  await page.selectOption('#theme-select', 'night');
  assert.equal(await color('.cm-h1'), 'rgb(212, 212, 212)');
  await page.selectOption('#theme-select', 'classic');
  await page.reload();
  await page.waitForSelector('.cm-h1');
  assert.equal(await color('.cm-h1'), 'rgb(18, 52, 81)');
  assert.equal(await color('.cm-strong'), 'rgb(18, 52, 81)');
  await page.click('#color-settings');
  await page.click('#color-reset');
  await page.click('#color-done');
  assert.equal(await color('.cm-h1'), defaults);
  assert.equal(await color('.cm-cursor', 'borderLeftColor'), defaults);
  assert.equal(await text(), doc);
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

test('从下一行退格回到标题末尾时保留标题样式', async t => {
  const { page, type, key, text, selection } = await blank(t);
  await type('# 123');
  await key('Enter');
  assert.equal(await page.textContent('.cm-h1'), '123');
  await key('Backspace');
  assert.equal(await text(), '# 123');
  assert.deepEqual(await selection(), [5, 5, '']);
  assert.deepEqual(await page.locator('.cm-h1').allTextContents(), ['123']);
  await type('4');
  assert.equal(await page.textContent('.cm-h1'), '1234');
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
  await key('Shift+Enter');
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
  assert.equal(await text(), '[note]\n\n```\n- \n\n```\n');
});

test('围栏回车后才显示完整代码行，方向键跳过首尾围栏', async t => {
  const { page, type, key, text, selection } = await blank(t);
  await type('```');
  assert.equal(await page.textContent('.cm-block-mark'), '```');
  await type('go');
  assert.equal(await page.textContent('.cm-block-mark'), '```go');
  assert.equal(await page.locator('.cm-codeblock').count(), 0);
  await key('Enter');
  assert.equal(await text(), '```go\n\n```\n');
  assert.deepEqual(await selection(), [6, 6, '']);
  const body = page.locator('.cm-codeblock:not(.cm-code-fence)');
  assert.equal(await body.count(), 1);
  assert.ok((await body.boundingBox()).height >= 20);
  await type('package main');
  assert.equal(await body.textContent(), 'package main');
  assert.deepEqual(await page.locator('.cm-code-fence').allTextContents(), ['', '']);
  await key('ArrowDown');
  await type('# After');
  await key('Enter');
  assert.equal(await text(), '```go\npackage main\n```\n# After\n');
  assert.equal(await page.textContent('.cm-h1'), 'After');
  await key('ArrowUp');
  await key('ArrowUp');
  const [cursor] = await selection();
  assert.equal((await text()).slice(0, cursor).split('\n').length, 2);
  await key('End');
  await type('!');
  assert.equal(await body.textContent(), 'package main!');
});

test('长围栏保留较短的反引号，块内快捷键退出不覆盖后文', async t => {
  const { page, type, key, text } = await blank(t);
  await key('Enter');
  await type('tail');
  await key(mod + '+Home');
  await type('````md');
  await key('Enter');
  await type('```');
  await key('Enter');
  await type('example');
  await key(mod + '+Enter');
  await type('after');
  assert.equal(await text(), '````md\n```\nexample\n````\nafter\ntail');
  assert.deepEqual(await page.locator('.cm-codeblock:not(.cm-code-fence)').allTextContents(), ['```', 'example']);
});

test('围栏可单独撤销，源码模式只输入换行', async t => {
  const { page, type, key, text } = await blank(t);
  await type('~~~js');
  await key('Enter');
  await key(mod + '+z');
  assert.equal(await text(), '~~~js');
  await key('Enter');
  await key(mod + '+Enter');
  await type('after');
  assert.equal(await text(), '~~~js\n\n~~~\nafter');
  await key(mod + '+/');
  await key('Enter');
  await type('```');
  await key('Enter');
  assert.equal(await text(), '~~~js\n\n~~~\nafter\n```\n');
  assert.equal(await page.locator('.cm-codeblock').count(), 0);
});

test('旧文档缺少闭合标记时，主动退出才补齐', async t => {
  const { page, key, type, text } = await blank(t);
  await page.keyboard.insertText('```go\npackage main');
  await type('!');
  assert.equal(await text(), '```go\npackage main!');
  assert.equal(await page.locator('.cm-code-fence').count(), 1);
  await key(mod + '+Enter');
  await type('after');
  assert.equal(await text(), '```go\npackage main!\n```\nafter');
  assert.equal(await page.locator('.cm-code-fence').count(), 2);
});
