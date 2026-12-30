const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash, randomUUID } = require('node:crypto');

const runFile = promisify(execFile);
const validId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const maxBytes = 32 * 1024 * 1024;

function location(root, file) {
  let relative = path.relative(root, file).split(path.sep).join('/');
  if (process.platform === 'win32') relative = relative.toLowerCase();
  const key = createHash('sha256').update(relative).digest('hex').slice(0, 24);
  const base = path.join(root, '.wm');
  return { base, dir: path.join(base, key), relative };
}

async function directory(dir, create) {
  if (create) {
    try { await fs.mkdir(dir); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  const stat = await fs.lstat(dir).catch(err => {
    if (err.code !== 'ENOENT') throw err;
  });
  if (!stat) return false;
  if (!stat.isDirectory()) throw new Error('版本目录必须是普通文件夹。');
  return true;
}

async function hideSnapshotFolder(base) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) return;
  const attrib = path.join(process.env.SystemRoot, 'System32', 'attrib.exe');
  try {
    await runFile(attrib, ['+H', base, '/L'], { windowsHide: true, timeout: 3000 });
  } catch {
    // 只读目录或不支持隐藏属性的文件系统仍可使用快照。
  }
}

// 优先复用已有历史。从子目录单独打开文件、切换工作区时也能找到原来的快照。
async function locate(file, root, create) {
  const parent = path.dirname(file);
  const rel = root && path.relative(root, file);
  const preferred = rel && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..' ? root : parent;
  for (let current = parent; ; current = path.dirname(current)) {
    const candidate = location(current, file);
    try {
      if (await directory(candidate.base, false) && await directory(candidate.dir, false)) return candidate;
    } catch (err) {
      if (current === preferred || !['EPERM', 'EACCES'].includes(err.code)) throw err;
    }
    if (current === path.dirname(current)) break;
  }
  if (!create) return;
  const target = location(preferred, file);
  await directory(target.base, true);
  await directory(target.dir, true);
  return target;
}

async function read(file, limit) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > limit) throw new Error('无效的快照文件。');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await fs.readFile(file));
}

async function write(file, content) {
  const temp = path.join(path.dirname(file), randomUUID() + '.tmp');
  await fs.writeFile(temp, content, { flag: 'wx', flush: true }).catch(async error => {
    if (error.code !== 'EEXIST') await fs.rm(temp, { force: true });
    throw error;
  });
  try { await fs.rename(temp, file); }
  finally { await fs.rm(temp, { force: true }); }
}

function message({ title, description }) {
  if (typeof title !== 'string' || !title.trim() || title.length > 120 ||
      typeof description !== 'string' || description.length > 4000) {
    throw new Error('请输入快照标题（最多 120 字）和说明（最多 4000 字）。');
  }
  return { title: title.trim(), description };
}

async function metadata(dir, id) {
  const data = JSON.parse(await read(path.join(dir, id + '.json'), 64 * 1024));
  if (data.id !== id || !Number.isSafeInteger(data.created) || !Number.isFinite(+new Date(data.created))) {
    throw new Error('快照信息损坏。');
  }
  return { id, created: data.created, ...message(data) };
}

async function versions(file, root, request, text) {
  if (!file) throw new Error('请先保存文档。');
  const { action } = request;
  if (!['list', 'read', 'create', 'edit'].includes(action)) throw new Error('无效的版本操作。');
  const fields = action === 'edit' || action === 'create' ? message(request) : undefined;
  if (action === 'create' && Buffer.byteLength(text) > maxBytes) throw new Error('快照不能超过 32 MB。');
  const target = await locate(file, root, action === 'create');
  if (target && (action === 'create' || action === 'list')) await hideSnapshotFolder(target.base);
  if (action === 'list') {
    const snapshots = [];
    let damaged = 0;
    if (target) {
      for (const name of await fs.readdir(target.dir)) {
        if (!name.endsWith('.json') || !validId.test(name.slice(0, -5))) continue;
        try { snapshots.push(await metadata(target.dir, name.slice(0, -5))); }
        catch { damaged++; }
      }
    }
    snapshots.sort((a, b) => b.created - a.created);
    return { snapshots, damaged };
  }
  if (!target) throw new Error('找不到版本目录。');
  const { dir, relative } = target;
  const id = action === 'create' ? randomUUID() : request.id;
  if (typeof id !== 'string' || !validId.test(id)) throw new Error('无效的快照编号。');
  const body = path.join(dir, id + '.snapshot');
  const info = path.join(dir, id + '.json');
  if (action === 'read') {
    await metadata(dir, id);
    return { content: await read(body, maxBytes) };
  }
  if (action === 'edit') {
    const snapshot = { ...await metadata(dir, id), ...fields };
    await write(info, JSON.stringify({ ...snapshot, relative }));
    return { snapshot };
  }
  const snapshot = { id, created: Date.now(), ...fields };
  // 正文不可变。最后发布元数据，列表不会看到写了一半的快照。
  await write(body, text);
  try { await write(info, JSON.stringify({ ...snapshot, relative })); }
  catch (err) {
    await fs.rm(body, { force: true });
    throw err;
  }
  return { snapshot };
}

module.exports = { versions };
