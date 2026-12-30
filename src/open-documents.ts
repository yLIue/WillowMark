import type { EditorState } from '@codemirror/state';
import type { EditorHandle } from './editor';
import { fileName, fileRow, type OpenedFile } from './desktop';

export interface OpenDocument {
  id: string;
  name: string;
  file: string;
  saved: string;
  dirty: boolean;
  source: boolean;
  scrollTop: number;
  state?: EditorState;
}

export function documentFormat(doc: OpenDocument) {
  return /\.txt$/i.test(doc.file) ? 'text' : 'markdown';
}

function createDocument(id: string, file: string, name: string, saved: string): OpenDocument {
  return { id, name, file, saved, dirty: false, source: false, scrollTop: 0 };
}

export class OpenDocuments {
  readonly items: OpenDocument[] = [];
  active: OpenDocument;
  private placeholder?: OpenDocument;

  constructor(private editor: EditorHandle, private workspace: HTMLElement) {
    this.active = this.addDraft();
    this.placeholder = this.active;
  }

  find(id?: string) {
    return id ? this.items.find(doc => doc.id === id) : this.active;
  }

  private addDraft() {
    let name = '未命名';
    let index = 1;
    while (this.items.some(doc => doc.name === name)) name = '未命名 ' + ++index;
    const doc = createDocument('draft-' + crypto.randomUUID(), '', name, '');
    this.items.push(doc);
    return doc;
  }

  newDraft() {
    this.placeholder = undefined;
    this.activate(this.addDraft());
  }

  open(files: OpenedFile[]) {
    if (!files.length) return;
    // 只替换启动时从未编辑过的空白页，手动新建的草稿始终保留。
    if (this.placeholder) {
      this.items.splice(this.items.indexOf(this.placeholder), 1);
      this.placeholder = undefined;
    }
    let target = this.active;
    for (const { id, file, text } of files) {
      const existing = this.find(id);
      if (existing) target = existing;
      else if (text !== undefined) {
        target = createDocument(id, file, fileName(file), text);
        this.items.push(target);
      }
    }
    this.activate(target);
  }

  activate(doc: OpenDocument) {
    if (doc === this.active) return;
    // CodeMirror 的不可变状态同时保存选区、编辑模式和独立的撤销栈。
    this.active.state = this.editor.view.state;
    this.active.scrollTop = this.workspace.scrollTop;
    this.active = doc;
    if (doc.state) {
      this.editor.view.setState(doc.state);
      doc.state = undefined;
    } else this.editor.setDoc(doc.saved);
    this.workspace.scrollTop = doc.scrollTop;
    // 首次渲染时长文的高度是估算值，浏览器可能将靠近文末的滚动位置截短。
    if (doc.scrollTop) this.editor.view.requestMeasure({
      read: () => doc.scrollTop,
      write: top => { this.workspace.scrollTop = top; },
    });
  }

  getText(doc: OpenDocument) {
    if (!doc.dirty) return doc.saved;
    return doc === this.active ? this.editor.getText() : doc.state?.doc.toString() ?? doc.saved;
  }

  changed(text: string) {
    this.placeholder = undefined;
    this.active.dirty = text !== this.active.saved;
  }

  saved(doc: OpenDocument, file: string, text: string) {
    this.placeholder = undefined;
    Object.assign(doc, { file, name: fileName(file), saved: text, dirty: false });
  }

  remove(doc: OpenDocument) {
    const index = this.items.indexOf(doc);
    this.items.splice(index, 1);
    if (!this.items.length) this.placeholder = this.addDraft();
    if (doc === this.active) this.activate(this.items[index] ?? this.items[index - 1]);
  }
}

function fileActionButton(className: string, title: string, icon: string, onClick: () => void) {
  const button = document.createElement('button');
  button.className = 'icon-button ' + className;
  button.title = title;
  button.setAttribute('aria-label', title);
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
  button.onclick = onClick;
  return button;
}

export function renderOpenFiles(list: HTMLElement, documents: OpenDocuments,
  enqueue: (action: string, id: string) => void) {
  const rows = documents.items.map(doc => {
    const row = document.createElement('div');
    row.className = 'open-file';
    row.dataset.id = doc.id;
    row.classList.toggle('is-active', doc === documents.active);
    const button = fileRow(doc.name, doc.file);
    const label = document.createElement('span');
    label.textContent = doc.name;
    button.replaceChildren(label);
    button.setAttribute('aria-current', String(doc === documents.active));
    button.onclick = () => enqueue('activate', doc.id);
    markDirty(button, doc);
    const close = fileActionButton('close-file', '关闭 ' + doc.name,
      '<path d="M6 6l12 12M18 6 6 18"/>', () => enqueue('closeDoc', doc.id));
    const versions = fileActionButton('version-file', '版本管理 · ' + doc.name,
      '<path d="M7 7v10c0-5 10-1 10-7"/><circle cx="7" cy="4.5" r="2.5"/>' +
      '<circle class="branch-tip" cx="7" cy="19.5" r="2.5"/><circle cx="17" cy="7.5" r="2.5"/>',
      () => enqueue('versions', doc.id));
    versions.setAttribute('aria-controls', 'versions');
    versions.setAttribute('aria-expanded', 'false');
    versions.title += '（拖到其他文档以对比）';
    row.append(button, close, versions);
    return row;
  });
  list.replaceChildren(...rows);
}

export function markDirty(button: HTMLElement, doc: OpenDocument) {
  button.classList.toggle('dirty', doc.dirty);
  button.setAttribute('aria-label', doc.name + (doc.dirty ? '，未保存' : ''));
}
