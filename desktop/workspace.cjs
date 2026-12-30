const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { blank, extensions, readDocument, saveDocument, FolderTree } = require('./files.cjs');

const filters = [
  { name: 'Markdown', extensions: extensions.filter(ext => ext !== 'txt') },
  { name: '纯文本', extensions: ['txt'] },
];

function fileKey(file) {
  const absolute = path.resolve(file);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

class Workspace {
  // 只缓存磁盘版本。编辑中的内容和撤销历史由渲染进程保管。
  documents = new Map();
  tree = new FolderTree();

  constructor(win, dialog) {
    this.win = win;
    this.dialog = dialog;
  }

  // 原始字节用于冲突检测。只有混合换行需要额外保留正文，用来识别未改动的另存。
  cache(id, doc) {
    this.documents.set(id, doc.mixed ? doc : { ...doc, text: undefined });
  }

  async pick(folder) {
    const { filePaths } = await this.dialog.showOpenDialog(this.win, {
      properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
      defaultPath: this.tree.root,
      filters: folder ? undefined : filters,
    });
    return filePaths;
  }

  find(file) {
    const key = fileKey(file);
    for (const [id, doc] of this.documents) {
      if (fileKey(doc.file) === key) return { id, file: doc.file };
    }
  }

  async open(files) {
    const opened = [];
    const errors = [];
    for (const file of files) {
      const existing = this.find(file);
      if (existing) {
        opened.push(existing);
        continue;
      }
      try {
        const doc = await readDocument(file);
        const id = randomUUID();
        this.cache(id, doc);
        opened.push({ id, file, text: doc.text });
      } catch (error) {
        errors.push(path.basename(file) + '：' + error.message);
      }
    }
    return { opened, error: errors.join('\n') };
  }

  async save(id, text, as = false) {
    const doc = this.documents.get(id) ?? (id?.startsWith('draft-') ? blank() : null);
    if (!doc) throw new Error('文档已关闭。');
    let file = doc.file;
    if (as || !file) {
      const { canceled, filePath } = await this.dialog.showSaveDialog(this.win, {
        title: '保存文档', filters,
        defaultPath: file || path.join(this.tree.root || '', '未命名.md'),
      });
      if (canceled || !filePath) return {};
      const existing = this.find(filePath);
      if (existing && existing.id !== id) throw new Error('目标文件已在编辑器中打开，请选择其他文件名。');
      file = existing?.file ?? filePath;
    }
    let next = await saveDocument(doc, file, text);
    if (!next) {
      const { response } = await this.dialog.showMessageBox(this.win, {
        type: 'warning', title: '文件已变化', message: '磁盘上的文件已被修改或移除。',
        detail: '覆盖会替换磁盘上的内容。也可以选择另存为，保留两个版本。',
        buttons: ['另存为', '取消', '覆盖'], cancelId: 1, defaultId: 0,
      });
      if (response === 0) return this.save(id, text, true);
      if (response !== 2) return {};
      next = await saveDocument(doc, file, text, true);
    }
    this.cache(id, next);
    return { saved: file };
  }

  async run(action, text, id, external, request) {
    if (typeof text !== 'string') throw new Error('无效的文档内容。');
    if (action === 'version') {
      const { versions } = require('./versions.cjs');
      return versions(this.documents.get(id)?.file, this.tree.root, request, text);
    }
    if (action === 'save' || action === 'saveAs') {
      return this.save(id, text, action === 'saveAs');
    }
    if (action === 'folder' || action === 'refresh') {
      const root = action === 'folder' ? (await this.pick(true))[0] : this.tree.root;
      return root ? { folder: await this.tree.open(root) } : {};
    }
    switch (action) {
      case 'release':
        this.documents.delete(id);
        return {};
      case 'close': return { close: true };
      case 'open': return this.open(await this.pick(false));
      case 'entry': return this.open([this.tree.resolve(id)]);
      case 'external':
        if (!external) return {};
        if (this.find(external)) return this.open([external]);
        if ((await fs.stat(external)).isDirectory()) return { folder: await this.tree.open(external) };
        return this.open([external]);
      default: throw new Error('未知操作。');
    }
  }
}

module.exports = { Workspace };
