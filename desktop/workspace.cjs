const path = require('node:path');
const fs = require('node:fs/promises');
const { blank, extensions, readDocument, saveDocument, FolderTree } = require('./files.cjs');

const filters = [
  { name: 'Markdown', extensions: extensions.filter(ext => ext !== 'txt') },
  { name: '纯文本', extensions: ['txt'] },
];

class Workspace {
  doc = blank();
  tree = new FolderTree();

  constructor(win, dialog) {
    this.win = win;
    this.dialog = dialog;
  }

  async pick(folder) {
    const { filePaths } = await this.dialog.showOpenDialog(this.win, {
      properties: [folder ? 'openDirectory' : 'openFile'],
      defaultPath: this.tree.root,
      filters: folder ? undefined : filters,
    });
    return filePaths[0];
  }

  async save(text, as = false) {
    let file = this.doc.file;
    if (as || !file) {
      const { canceled, filePath } = await this.dialog.showSaveDialog(this.win, {
        title: '保存文档', filters,
        defaultPath: file || path.join(this.tree.root || '', '未命名.md'),
      });
      if (canceled || !filePath) return false;
      file = filePath;
    }
    let next = await saveDocument(this.doc, file, text);
    if (!next) {
      const { response } = await this.dialog.showMessageBox(this.win, {
        type: 'warning', title: '文件已变化', message: '磁盘上的文件已被修改或移除。',
        detail: '覆盖会替换磁盘上的内容。也可以选择另存为，保留两个版本。',
        buttons: ['另存为', '取消', '覆盖'], cancelId: 1, defaultId: 0,
      });
      if (response === 0) return this.save(text, true);
      if (response !== 2) return false;
      next = await saveDocument(this.doc, file, text, true);
    }
    this.doc = next;
    return true;
  }

  async confirmChange(text) {
    if (text === this.doc.text) return true;
    const { response } = await this.dialog.showMessageBox(this.win, {
      type: 'question', title: 'WillowMark',
      message: '保存对“' + (path.basename(this.doc.file) || '未命名') + '”的更改吗？',
      detail: '选择不保存会丢失本次修改。', buttons: ['保存', '取消', '不保存'],
      defaultId: 0, cancelId: 1,
    });
    return response === 2 || (response === 0 && await this.save(text));
  }

  async run(action, text, id, external) {
    if (typeof text !== 'string') throw new Error('无效的文档内容。');
    if (action === 'save' || action === 'saveAs') {
      if (!await this.save(text, action === 'saveAs')) return {};
      return { saved: this.doc.file };
    }
    if (action === 'folder' || action === 'refresh') {
      const root = action === 'folder' ? await this.pick(true) : this.tree.root;
      return root ? { folder: await this.tree.open(root) } : {};
    }
    if (action === 'close') return { close: await this.confirmChange(text) };
    let file;
    switch (action) {
      case 'new': break;
      case 'open': file = await this.pick(false); break;
      case 'entry': file = this.tree.resolve(id); break;
      case 'external':
        if (!external) return {};
        if ((await fs.stat(external)).isDirectory()) return { folder: await this.tree.open(external) };
        file = external;
        break;
      default: throw new Error('未知操作。');
    }
    if (action !== 'new' && (!file || file === this.doc.file)) return {};
    // 先验证目标文件，避免选择放弃修改后才发现新文件打不开。
    let next = file ? await readDocument(file) : blank();
    if (!await this.confirmChange(text)) return {};
    if (file && file === this.doc.file) next = this.doc;
    this.doc = next;
    return { opened: { file: next.file, text: next.text } };
  }
}

module.exports = { Workspace };
