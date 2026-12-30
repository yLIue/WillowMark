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
  documents = new Map();
  paths = new Map();
  tree = new FolderTree();

  constructor(win, dialog) {
    this.win = win;
    this.dialog = dialog;
  }

  // 更新路径和文档的双向索引。只有成功写入后，另存为才会释放原路径。
  register(id, doc) {
    const previous = this.documents.get(id);
    if (previous) this.paths.delete(fileKey(previous.file));
    if (!doc) return this.documents.delete(id);
    this.paths.set(fileKey(doc.file), id);
    this.documents.set(id, doc.original ? doc : { ...doc, text: undefined });
  }

  async pick(folder) {
    const { filePaths } = await this.dialog.showOpenDialog(this.win, {
      properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
      defaultPath: this.tree.root, filters: folder ? undefined : filters,
    });
    return filePaths;
  }

  async open(files, allowFolders = false) {
    const opened = [], errors = [];
    let folder;
    // 分批读取控制同时驻留的缓冲区数量，按传入顺序提交，最后一个文件获得焦点。
    for (let start = 0; start < files.length; start += 4) {
      const batch = files.slice(start, start + 4);
      const results = await Promise.allSettled(batch.map(async file => {
        if (this.paths.has(fileKey(file))) return;
        if (allowFolders && (await fs.stat(file)).isDirectory()) return null;
        return readDocument(file);
      }));
      for (const [i, result] of results.entries()) {
        const file = batch[i];
        try {
          if (result.status === 'rejected') throw result.reason;
          const existing = this.paths.get(fileKey(file));
          if (existing) opened.push({ id: existing, file: this.documents.get(existing).file });
          else if (result.value === null) folder = await this.tree.open(file);
          else {
            const id = randomUUID();
            this.register(id, result.value);
            opened.push({ id, file, text: result.value.text });
          }
        } catch (error) {
          errors.push(path.basename(file) + '：' + error.message);
        }
      }
    }
    return { opened, folder, error: errors.join('\n') };
  }

  async save(id, text, as = false) {
    const doc = this.documents.get(id) ?? (id?.startsWith('draft-') ? blank() : null);
    if (!doc) throw new Error('文档已关闭。');
    let file = doc.file;
    while (true) {
      if (as || !file) {
        const { canceled, filePath } = await this.dialog.showSaveDialog(this.win, {
          title: '保存文档', filters, defaultPath: doc.file || path.join(this.tree.root || '', '未命名.md'),
        });
        if (canceled || !filePath) return {};
        const existing = this.paths.get(fileKey(filePath));
        if (existing && existing !== id) throw new Error('目标文件已在编辑器中打开，请选择其他文件名。');
        file = existing ? doc.file : filePath;
      }
      let next = await saveDocument(doc, file, text);
      if (!next) {
        const { response } = await this.dialog.showMessageBox(this.win, {
          type: 'warning', title: '文件已变化', message: '磁盘上的文件已被修改或移除。',
          detail: '覆盖会替换磁盘上的内容。也可以选择另存为，保留两个版本。',
          buttons: ['另存为', '取消', '覆盖'], cancelId: 1, defaultId: 0,
        });
        if (response === 0) {
          as = true;
          continue;
        }
        if (response !== 2) return {};
        next = await saveDocument(doc, file, text, true);
      }
      this.register(id, next);
      return { saved: file };
    }
  }

  async run(action, text, id, external, request) {
    if (typeof text !== 'string') throw new Error('无效的文档内容。');
    switch (action) {
      case 'version':
        return require('./versions.cjs').versions(this.documents.get(id)?.file, this.tree.root, request, text);
      case 'save': case 'saveAs': return this.save(id, text, action === 'saveAs');
      case 'release':
        this.register(id, null);
        return {};
      case 'close': return { close: true };
      case 'open': return this.open(await this.pick(false));
      case 'entry': return this.open([this.tree.resolve(id)]);
      case 'external': return external ? this.open([].concat(external), true) : {};
      case 'folder': case 'refresh': {
        const root = action === 'folder' ? (await this.pick(true))[0] : this.tree.root;
        return root ? { folder: await this.tree.open(root) } : {};
      }
      default: throw new Error('未知操作。');
    }
  }
}

module.exports = { Workspace };
