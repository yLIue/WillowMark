import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readDocument, saveDocument, FolderTree } from '../desktop/files.cjs';
import { Workspace } from '../desktop/workspace.cjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wm-files-'));
  t.after(() => rm(root, {force: true, recursive: true}));
  return { root, file: path.join(root, '笔记 01.md') };
}

test('保留 BOM 和 CRLF，写入冲突不覆盖原文也不留下临时文件', async t => {
  const { root, file } = await fixture(t);
  await writeFile(file, '\ufeff一\r\n二\r\n');
  const doc = await readDocument(file);
  assert.equal(doc.text, '一\n二\n');
  const updated = await saveDocument(doc, file, '一\n三\n');
  assert.equal(await readFile(file, 'utf8'), '\ufeff一\r\n三\r\n');
  await writeFile(file, '其他程序改过');
  assert.equal(await saveDocument(updated, file, '新内容'), null);
  assert.equal(await readFile(file, 'utf8'), '其他程序改过');
  assert.deepEqual(await readdir(root), [path.basename(file)]);
  await saveDocument(updated, file, '确认覆盖', true);
  assert.equal(await readFile(file, 'utf8'), '\ufeff确认覆盖');
});

test('非 UTF-8、二进制和不支持的类型不会打开，原文保持不变', async t => {
  const { file } = await fixture(t);
  const input = Buffer.from([0xff, 0xbb, 0xaa]);
  await writeFile(file, input);
  await assert.rejects(readDocument(file), /UTF-8/);
  assert.deepEqual(await readFile(file), input);
  await writeFile(file, 'abc\0');
  await assert.rejects(readDocument(file), /二进制/);
  await assert.rejects(readDocument(file + '.exe'), /Markdown/);
});

test('文件树只列出支持的文件，可按需展开子目录，拒绝未列出的路径', async t => {
  const { root, file } = await fixture(t);
  await mkdir(path.join(root, '子目录'));
  await writeFile(path.join(root, '子目录', '01.MD'), 'test');
  await writeFile(path.join(root, 'other.exe'), 'test');
  await writeFile(file, 'test');
  const tree = new FolderTree();
  const { items } = await tree.open(root);
  assert.equal(items.length, 2);
  assert.equal(items[0].name, '子目录');
  assert.equal((await tree.children(items[0].id))[0].name, '01.MD');
  assert.throws(() => tree.resolve('../别处.md'));
});

test('草稿取消保存后可重试，保存后重开同一路径复用原文档', async t => {
  const { file } = await fixture(t);
  const dialogs = {
    showSaveDialog: async () => ({canceled: true}),
  };
  const session = new Workspace({}, dialogs);
  const id = 'draft-1';
  assert.deepEqual(await session.run('save', '未保存', id), {});
  dialogs.showSaveDialog = async () => ({filePath: file});
  assert.deepEqual(await session.run('save', '未保存', id), {saved: file});
  assert.equal(await readFile(file, 'utf8'), '未保存');
  assert.deepEqual((await session.run('external', '', '', file)).opened, [{id, file}]);
});

test('多选打开时跳过异常文件，独立保存并拦截另存为覆盖已打开文档', async t => {
  const { root, file } = await fixture(t);
  const other = path.join(root, '笔记 02.txt');
  await writeFile(file, '\ufeff甲\r\n');
  await writeFile(other, '乙\n');
  const session = new Workspace({}, {
    showOpenDialog: async (_, options) => {
      assert.ok(options.properties.includes('multiSelections'));
      return { filePaths: [file, file + '.exe', other] };
    },
    showSaveDialog: async () => ({filePath: other}),
  });
  const { opened: [a, b], error } = await session.run('open', '');
  assert.match(error, /Markdown/);
  assert.notEqual(a.id, b.id);
  assert.equal(a.text, '甲\n');
  assert.equal(b.text, '乙\n');
  await assert.rejects(session.run('saveAs', '覆盖', a.id), /已在编辑器中打开/);
  assert.equal(await readFile(other, 'utf8'), '乙\n');
  await session.run('save', '修改乙\n', b.id);
  await session.run('save', '修改甲\n', a.id);
  assert.equal(await readFile(file, 'utf8'), '\ufeff修改甲\r\n');
  assert.equal(await readFile(other, 'utf8'), '修改乙\n');
  await session.run('release', '', a.id);
  const [reopened] = (await session.run('external', '', '', file)).opened;
  assert.notEqual(reopened.id, a.id);
  assert.equal(reopened.text, '修改甲\n');
});
