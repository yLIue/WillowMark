import { Text, type EditorState } from '@codemirror/state';
import type { EditorHandle } from './editor';
import { desktop, fileName, fileRow, type OpenedFile } from './desktop';

const template = document.querySelector<HTMLTemplateElement>('#open-file')!.content.firstElementChild!;

export function documentFormat(doc: { file: string }) {
  return /\.txt$/i.test(doc.file) ? 'text' : 'markdown';
}

// 只为访问过的文档创建编辑器状态。磁盘基准和撤销历史共用 CodeMirror 的不可变文本。
export class OpenDocument {
  state?: EditorState;
  scrollTop = 0;
  source = false;
  dirty = false;
  readonly row = template.cloneNode(true) as HTMLElement;
  private button = this.row.querySelector<HTMLButtonElement>('.file-row')!;

  constructor(readonly id: string, public file: string, public saved: string | Text, public name = fileName(file)) {
    this.row.dataset.id = id;
    this.rename(file);
  }

  rename(file: string) {
    this.file = file;
    if (file) this.name = fileName(file);
    this.button.dataset.file = file;
    this.button.title = file || this.name;
    this.button.firstElementChild!.textContent = this.name;
    const close = this.row.querySelector<HTMLButtonElement>('.close-file')!;
    const versions = this.row.querySelector<HTMLButtonElement>('.version-file')!;
    close.ariaLabel = close.title = '关闭 ' + this.name;
    versions.ariaLabel = '版本管理 · ' + this.name;
    versions.title = versions.ariaLabel + '（拖到其他文档以对比）';
    this.markDirty(false);
  }

  markDirty(dirty: boolean) {
    this.dirty = dirty;
    this.button.classList.toggle('dirty', dirty);
    this.button.ariaLabel = this.name + (dirty ? '，未保存' : '');
  }

  select(active: boolean) {
    this.row.classList.toggle('is-active', active);
    this.button.ariaCurrent = String(active);
  }
}

export class OpenDocuments {
  readonly items = new Map<string, OpenDocument>();
  active: OpenDocument;
  private placeholder = true;

  constructor(private editor: EditorHandle, private workspace: HTMLElement,
    private list: HTMLElement, enqueue: (action: string, id?: string) => void) {
    this.active = this.draft();
    this.active.select(true);
    if (!desktop) {
      const row = fileRow('未命名', '');
      row.classList.add('is-active');
      row.onclick = () => editor.focus();
      list.replaceChildren(row);
      return;
    }
    list.onclick = event => {
      const button = (event.target as Element).closest('button');
      if (button?.dataset.action) enqueue(button.dataset.action, button.parentElement!.dataset.id);
    };
  }

  find(id?: string) {
    return id ? this.items.get(id) : this.active;
  }

  private draft() {
    const names = new Set(Array.from(this.items.values(), doc => doc.name));
    let name = '未命名';
    for (let n = 2; names.has(name); n++) name = '未命名 ' + n;
    const doc = new OpenDocument('draft-' + crypto.randomUUID(), '', Text.empty, name);
    this.items.set(doc.id, doc);
    this.list.append(doc.row);
    return doc;
  }

  newDraft() {
    this.placeholder = false;
    this.activate(this.draft());
  }

  open(files: OpenedFile[]) {
    const rows = document.createDocumentFragment();
    let target: OpenDocument | undefined;
    for (const { id, file, text } of files) {
      if (!this.items.has(id) && text !== undefined) {
        const doc = new OpenDocument(id, file, text);
        this.items.set(id, doc);
        rows.append(doc.row);
      }
      target = this.items.get(id) ?? target;
    }
    if (!target) return;
    if (this.placeholder) {
      this.active.row.remove();
      this.items.delete(this.active.id);
      this.placeholder = false;
    }
    this.list.append(rows);
    this.activate(target);
  }

  activate(doc: OpenDocument) {
    const previous = this.active;
    if (previous === doc) return;
    const { view } = this.editor;
    previous.select(false);
    if (this.items.has(previous.id)) {
      previous.state = view.state;
      previous.scrollTop = this.workspace.scrollTop;
    }
    this.active = doc;
    doc.select(true);
    if (doc.state) {
      view.setState(doc.state);
      doc.state = undefined;
    } else {
      this.editor.setDoc(doc.saved.toString(), documentFormat(doc));
      doc.saved = view.state.doc;
    }
    this.workspace.scrollTop = doc.scrollTop;
    if (doc.scrollTop) view.requestMeasure({
      read: () => doc.scrollTop,
      write: top => { if (doc === this.active) this.workspace.scrollTop = top; },
    });
  }

  getText(doc: OpenDocument) {
    return doc === this.active ? this.editor.getText() : (doc.state?.doc ?? doc.saved).toString();
  }

  changed(text: Text) {
    this.placeholder = false;
    const doc = this.active;
    const dirty = typeof doc.saved === 'string' || !text.eq(doc.saved);
    if (dirty === doc.dirty) return false;
    doc.markDirty(dirty);
    return true;
  }

  async save(doc: OpenDocument, as = false) {
    const content = doc === this.active ? this.editor.view.state.doc : doc.state!.doc;
    const result = await desktop!.run(as ? 'saveAs' : 'save', content.toString(), doc.id);
    if (result.error) throw new Error(result.error);
    if (!result.saved) return false;
    this.placeholder = false;
    doc.saved = content;
    doc.rename(result.saved);
    return true;
  }

  async close(doc: OpenDocument) {
    const result = await desktop!.run('release', '', doc.id);
    if (result.error) throw new Error(result.error);
    const neighbor = (doc.row.nextElementSibling ?? doc.row.previousElementSibling) as HTMLElement | null;
    doc.row.remove();
    this.items.delete(doc.id);
    this.placeholder = !this.items.size;
    if (doc === this.active) this.activate(neighbor ? this.items.get(neighbor.dataset.id!)! : this.draft());
  }
}
