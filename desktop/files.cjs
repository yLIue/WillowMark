const fs = require('node:fs/promises');
const path = require('node:path');
const { hash, randomUUID } = require('node:crypto');

const extensions = ['md', 'markdown', 'mdown', 'mkd', 'txt'];
const supported = file => extensions.includes(path.extname(file).slice(1).toLowerCase());

function blank() {
  return { file: '', text: '', bom: false, eol: '\n', original: null };
}

async function readDocument(file) {
  if (!supported(file)) throw new Error('请选择 Markdown 或纯文本文件。');
  const info = await fs.lstat(file);
  if (!info.isFile()) throw new Error('只能打开普通文件。');
  if (info.size > 32 * 1024 * 1024) throw new Error('文件超过 32 MB，暂时无法打开。');
  const original = await fs.readFile(file);
  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(original);
  } catch {
    throw new Error('文件不是有效的 UTF-8 文本，请先转换编码。');
  }
  if (content.includes('\0')) throw new Error('该文件包含二进制内容。');
  const eol = content.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  const mixed = eol === '\n' ? content.includes('\r')
    : eol === '\r' ? content.includes('\n') : /\r(?!\n)|(?<!\r)\n/.test(content);
  return {
    file, eol, digest: hash('sha256', original),
    // 普通文档用摘要检查外部修改。混合换行保留字节，以便原样另存。
    original: mixed ? original : undefined,
    bom: original.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
    text: content.replace(/\r\n?/g, '\n'),
  };
}

async function unchanged(doc) {
  try {
    return hash('sha256', await fs.readFile(doc.file)) === doc.digest;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

async function saveDocument(doc, file, text, overwrite = false) {
  if (!supported(file)) throw new Error('请使用 Markdown 或纯文本扩展名。');
  const same = file === doc.file;
  const original = text === doc.text && doc.original
    ? doc.original
    : Buffer.from((doc.bom ? '\ufeff' : '') + text.replace(/\n/g, doc.eol));
  if (original.length > 32 * 1024 * 1024) throw new Error('保存后文件会超过 32 MB，请拆分文档。');
  const temp = path.join(path.dirname(file), '.willow-' + randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx');
  try {
    try {
      await handle.writeFile(original);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (same && !overwrite && !(await unchanged(doc))) return null;
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
  if (original === doc.original) return { ...doc, file };
  return { file, text, bom: doc.bom, eol: doc.eol, digest: hash('sha256', original) };
}

// 树节点以会话内的标识符访问。只按需读取展开的目录。
class FolderTree {
  #paths = new Map();

  async open(root) {
    const tree = new FolderTree();
    tree.root = root;
    tree.#paths.set('root', root);
    const items = await tree.children('root');
    this.#paths = tree.#paths;
    this.root = root;
    return { name: path.basename(root) || root, items };
  }

  resolve(id) {
    const file = this.#paths.get(id);
    if (!file) throw new Error('文件列表有变化，请刷新后重试。');
    return file;
  }

  async children(id) {
    const folder = this.resolve(id);
    const paths = this.#paths;
    const root = this.root;
    const entries = await fs.readdir(folder, { withFileTypes: true });
    return entries
      .filter(e => !e.name.startsWith('.') && e.name !== 'node_modules' &&
        (e.isDirectory() || (e.isFile() && supported(e.name))))
      .map(e => {
        const file = path.join(folder, e.name);
        const key = './' + path.relative(root, file);
        paths.set(key, file);
        return { id: key, name: e.name, directory: e.isDirectory(), file };
      })
      .sort((a, b) => Number(b.directory) - Number(a.directory) ||
        a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  }
}

module.exports = { blank, extensions, supported, readDocument, saveDocument, FolderTree };
