import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readDocument, saveDocument, FolderTree } from '../desktop/files.cjs';
import { Workspace } from '../desktop/workspace.cjs';
import { versions } from '../desktop/versions.cjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wm-files-'));
  t.after(() => rm(root, {force: true, recursive: true}));
  return { root, file: path.join(root, '笔记 01.md') };
}

test('Windows 自动隐藏新建和已有的 .wm，保留原快照', { skip: process.platform !== 'win32' }, async t => {
  const { root } = await fixture(t);
  const folder = path.join(root, '笔记 & 草稿');
  await mkdir(folder);
  const file = path.join(folder, '初稿.md');
  await writeFile(file, '原文');
  const base = path.join(folder, '.wm');
  const attrib = (...args) => execFileSync(path.join(process.env.SystemRoot, 'System32', 'attrib.exe'),
    [...args, base], { encoding: 'utf8', windowsHide: true });
  const hidden = () => /^[A-Z ]*H/.test(attrib());

  const { snapshot } = await versions(file, folder, { action: 'create', title: '初稿', description: '' }, '旧稿');
  assert.ok(hidden());
  attrib('-H');
  assert.ok(!hidden());
  assert.deepEqual((await versions(file, folder, { action: 'list' })).snapshots, [snapshot]);
  assert.ok(hidden());
  assert.equal((await versions(file, folder, { action: 'read', id: snapshot.id })).content, '旧稿');
});

test('同名文件共用根目录但历史独立，重开、改说明、另存和关闭', async t => {
  const { root, file } = await fixture(t);
  const other = path.join(root, '章节', path.basename(file));
  const target = path.join(root, '另存.md');
  await mkdir(path.dirname(other));
  await Promise.all([file, other].map(name => writeFile(name, '磁盘内容')));
  const ws = new Workspace(null, { showSaveDialog: async () => ({ filePath: target }) });
  await ws.tree.open(root);
  const { opened: [a, b] } = await ws.open([file, other]);
  const run = (doc, action, fields, text = '') =>
    ws.run('version', text, doc.id, undefined, { action, ...fields });
  const fields = { title: '初稿', description: '第一行\n第二行' };
  assert.deepEqual((await run(a, 'list')).snapshots, []);
  assert.deepEqual((await readdir(root)).sort(), [path.basename(file), '章节'].sort());
  await run(a, 'create', fields, '');
  const { snapshot } = await run(b, 'create', fields, '未保存内容');
  assert.equal((await readdir(path.join(root, '.wm'))).length, 2);
  assert.deepEqual(await readdir(path.dirname(other)), [path.basename(other)]);
  assert.equal((await ws.tree.children('root')).length, 2);
  assert.equal(await readFile(other, 'utf8'), '磁盘内容');
  await assert.rejects(run(a, 'read', snapshot));
  await assert.rejects(run(b, 'read', { id: '../章节' }), /无效/);
  await assert.rejects(run(b, 'create', { ...fields, title: ' ' }), /标题/);
  await run(b, 'edit', { ...snapshot, title: '新标题', description: '新说明' });
  const reopened = new Workspace(null, {});
  const { opened: [entry] } = await reopened.open([other]);
  const query = input => reopened.run('version', '', entry.id, undefined, input);
  assert.deepEqual((await query({ action: 'list' })).snapshots, [{ ...snapshot, title: '新标题', description: '新说明' }]);
  assert.equal((await query({ action: 'read', id: snapshot.id })).content, '未保存内容');
  await ws.save(b.id, '另存', true);
  assert.deepEqual((await run(b, 'list')).snapshots, []);
  await ws.run('release', '', b.id);
  await assert.rejects(run(b, 'list'), /保存文档/);
});

test('单个快照损坏不影响其他版本，空文档也可回读', async t => {
  const { root, file } = await fixture(t);
  await writeFile(file, '磁盘原文');
  const ws = new Workspace(null, {});
  const { opened: [{ id }] } = await ws.open([file]);
  const run = request => ws.run('version', '', id, undefined, request);
  const create = title => run({ action: 'create', title, description: '' });
  const { snapshot: first } = await create('初稿');
  const { snapshot: second } = await create('空白页');
  const base = path.join(root, '.wm');
  const [dir] = await readdir(base);
  await writeFile(path.join(base, dir, first.id + '.json'), '{');
  assert.deepEqual(await run({ action: 'list' }), { snapshots: [second], damaged: 1 });
  assert.equal((await run({ action: 'read', id: second.id })).content, '');
  await assert.rejects(run({ action: 'read', id: first.id }));
  assert.equal(await readFile(file, 'utf8'), '磁盘原文');
});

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

test('主进程不重复保留普通正文，混合换行未编辑保存仍逐字节一致', async t => {
  const { file } = await fixture(t);
  const ws = new Workspace(null, {});
  for (const input of ['甲\n乙', '甲\r乙', '\ufeff甲\r\n乙', '甲\r\n乙\n丙', '甲\r乙\r\n丙']) {
    await writeFile(file, input);
    const { opened: [{ id, text }] } = await ws.open([file]);
    if (!input.includes('丙')) assert.equal(ws.documents.get(id).text, undefined);
    await ws.save(id, text);
    await ws.save(id, text);
    assert.equal(await readFile(file, 'utf8'), input);
    await ws.save(id, '新内容');
    assert.equal(ws.documents.get(id).text, undefined);
    await ws.run('release', '', id);
  }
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

test('root 子目录不会覆盖根标识，刷新和切换目录后旧路径失效', async t => {
  const { root, file } = await fixture(t);
  const child = path.join(root, 'root');
  await mkdir(child);
  await writeFile(file, '根文档');
  await writeFile(path.join(child, '子文档.md'), '子文档');
  const tree = new FolderTree();
  const { items } = await tree.open(root);
  assert.equal((await tree.children('root')).length, 2);
  const [nested] = await tree.children(items[0].id);
  assert.equal(nested.name, '子文档.md');
  await tree.open(child);
  assert.throws(() => tree.resolve(nested.id), /刷新/);
  assert.equal((await tree.children('root'))[0].file, nested.file);
});

test('批量打开按输入顺序去重，另存与关闭同步释放原路径，重开不串档', async t => {
  const { root, file } = await fixture(t);
  const target = path.join(root, '新名字.md');
  const files = Array.from({ length: 9 }, (_, i) => path.join(root, i + '.md'));
  await Promise.all(files.map((name, i) => writeFile(name, String(i))));
  const ws = new Workspace(null, { showSaveDialog: async () => ({ filePath: target }) });
  const { opened, error } = await ws.run('external', '', '', [files[0], files[0], file, ...files]);
  assert.match(error, /笔记 01/);
  assert.deepEqual(opened.slice(2).map(item => item.file), files);
  const id = opened[0].id;
  assert.equal(opened[1].id, id);
  assert.equal(ws.documents.size, 9);
  assert.equal(ws.documents.get(id).original, undefined);
  await ws.save(id, '新内容', true);
  const result = await ws.open([files[0], target]);
  assert.equal(result.opened[0].text, '0');
  assert.notEqual(result.opened[0].id, id);
  assert.deepEqual(result.opened[1], { id, file: target });
  await ws.run('release', '', id);
  assert.equal((await ws.open([target])).opened[0].text, '新内容');
});

test('同字节长度外部更改也触发冲突，取消或另存均不覆盖原文件', async t => {
  const { file, root } = await fixture(t);
  const target = path.join(root, '另存.md');
  await writeFile(file, '甲');
  const ws = new Workspace(null, {
    showMessageBox: async () => ({ response: 1 }),
    showSaveDialog: async () => ({ filePath: target }),
  });
  const { opened: [{ id }] } = await ws.open([file]);
  await writeFile(file, '乙');
  assert.deepEqual(await ws.save(id, '丙'), {});
  ws.dialog.showMessageBox = async () => ({ response: 0 });
  assert.deepEqual(await ws.save(id, '丙'), { saved: target });
  assert.equal(await readFile(file, 'utf8'), '乙');
  assert.equal(await readFile(target, 'utf8'), '丙');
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
