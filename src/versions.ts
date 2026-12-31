import { isolateHistory } from '@codemirror/commands';
import { desktop, type Snapshot, type VersionRequest } from './desktop';
import type { EditorHandle } from './editor';
import { documentFormat, type OpenDocument, type OpenDocuments } from './open-documents';
import type { ReferenceText } from './statistics';
import { compareTexts } from './comparison/diff';
import { createRail } from './comparison/rail';
import { versionChoice } from './comparison/file-links';

const el = (id: string) => document.getElementById(id)!;

async function ask(action: 'create' | 'edit' | 'restore', snapshot?: Snapshot) {
  const dialog = el('version-dialog') as HTMLDialogElement;
  const title = el('snapshot-title') as HTMLInputElement;
  const description = el('snapshot-description') as HTMLTextAreaElement;
  const restore = action === 'restore';
  el('version-question').textContent = { create: '保存快照', edit: '编辑快照信息', restore: '回退到这个版本？' }[action];
  el('version-accept').textContent = { create: '保存快照', edit: '保存修改', restore: '回退' }[action];
  el('version-detail').textContent = restore
    ? '“' + snapshot!.title + '”将替换编辑器中的当前内容，包括未保存的修改。可以撤销，按 Ctrl+S 后才会写入原文件。'
    : action === 'edit' ? '修改标题和说明不会改变快照正文。' : '记录当前内容，包括未保存的修改。原文件保持不变。';
  el('snapshot-fields').hidden = restore;
  title.disabled = restore;
  title.value = snapshot?.title ?? '';
  description.value = snapshot?.description ?? '';
  title.setCustomValidity('');
  title.oninput = () => title.setCustomValidity(title.value.trim() ? '' : '请输入快照标题。');
  dialog.returnValue = 'cancel';
  dialog.showModal();
  if (!restore) title.select();
  await new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), { once: true }));
  if (dialog.returnValue === 'accept') return { title: title.value, description: description.value };
}

export function setupVersions(
  editor: EditorHandle,
  documents: OpenDocuments,
  enqueue: (action: string, id?: string) => void,
  onReference: (reference?: ReferenceText) => void,
) {
  const panel = el('versions');
  const list = el('version-list');
  const notice = el('version-notice');
  const create = el('snapshot-create') as HTMLButtonElement;
  const rail = createRail(editor);
  const selections = new WeakMap<OpenDocument, { file: string; id: string }>();
  let doc: OpenDocument | undefined;
  let reference: OpenDocument | undefined;
  let file = '';
  let snapshots: Snapshot[] = [];
  let baseline: { id: string; text: string } | undefined;
  let timer: number | undefined;

  el('version-close').onclick = () => enqueue('versions');
  create.onclick = () => enqueue(doc?.file ? 'version:create' : 'save');

  async function request(input: VersionRequest, text = '', owner = doc!) {
    const result = await desktop!.run('version', text, owner.id, input);
    if (result.error) throw new Error(result.error);
    return result;
  }

  function compare() {
    clearTimeout(timer);
    el('comparison').hidden = !baseline;
    if (!baseline) return rail();
    const current = editor.getText();
    rail(compareTexts(baseline.text, current), !!reference);
    const restore = list.querySelector<HTMLButtonElement>('.version-restore');
    if (restore) restore.disabled = baseline.text === current;
  }

  function renderList() {
    el('version-heading').textContent = reference ? '对照版本' : '快照历史 · ' + snapshots.length;
    const options = reference ? [undefined, ...snapshots] : snapshots;
    list.replaceChildren(...options.map(snapshot => {
      const id = snapshot?.id ?? '';
      const active = id === baseline?.id;
      const item = document.createElement('div');
      item.className = 'snapshot' + (active ? ' is-selected' : '');
      const select = versionChoice(snapshot, active);
      select.title = '对照此版本';
      select.onclick = () => enqueue(reference ? 'version:reference' : 'version:select', id);
      if (snapshot?.description) {
        const detail = document.createElement('span');
        detail.textContent = snapshot.description;
        select.append(detail);
      }
      item.append(select);
      if (active && snapshot && !reference) {
        const actions = document.createElement('div');
        actions.className = 'version-actions';
        const label = document.createElement('span');
        label.textContent = '对照中';
        const edit = document.createElement('button');
        edit.className = 'tool';
        edit.textContent = '编辑信息';
        edit.onclick = () => enqueue('version:edit', snapshot.id);
        const restore = document.createElement('button');
        restore.className = 'tool version-restore';
        restore.textContent = '回退';
        restore.disabled = baseline!.text === editor.getText();
        restore.onclick = () => enqueue('version:restore', snapshot.id);
        actions.append(label, edit, restore);
        item.append(actions);
      }
      return item;
    }));
    list.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
  }

  function select({ id, title }: Snapshot, text: string) {
    baseline = { id, text };
    onReference({ label: title, text, format: documentFormat(doc!) });
    selections.set(doc!, { file, id });
    renderList();
    compare();
  }

  function clear() {
    baseline = undefined;
    onReference();
    snapshots = [];
    compare();
    renderList();
  }

  // 文件行在文档生命周期内复用。只更新对照关系涉及的按钮。
  const marked = new Set<OpenDocument>();
  function markFiles() {
    if (doc) marked.add(doc);
    if (reference) marked.add(reference);
    for (const owner of marked) {
      const { row } = owner;
      row.classList.toggle('is-primary', !!reference && owner === doc);
      row.classList.toggle('is-reference', owner === reference);
      const button = row.querySelector<HTMLElement>('.version-file')!;
      button.ariaExpanded = String(!panel.hidden && owner === doc);
      if (owner === reference) button.dataset.snapshot = baseline?.id ?? '';
      else delete button.dataset.snapshot;
      if (owner !== doc && owner !== reference) marked.delete(owner);
    }
  }

  function heading(active: OpenDocument) {
    const title = reference ? '文件对比' : '版本管理';
    el('version-title').textContent = title;
    panel.setAttribute('aria-label', title);
    el('version-close').setAttribute('aria-label', '关闭' + title);
    el('version-file').textContent = (reference ? '主文件 · ' : '') + active.name;
    el('version-file').title = active.file;
    el('reference-file').hidden = !reference;
    el('reference-file').textContent = reference ? '对照 · ' + reference.name : '';
    el('reference-file').title = reference?.file ?? '';
    create.hidden = !!reference;
  }

  async function selectReference(id = '') {
    const owner = reference!;
    const snapshot = snapshots.find(item => item.id === id);
    if (id && !snapshot) throw new Error('找不到所选对照快照，请重新选择。');
    const text = snapshot ? (await request({ action: 'read', id }, '', owner)).content! : documents.getText(owner);
    baseline = { id, text };
    const label = owner.name + ' · ' + (snapshot?.title ?? '当前内容');
    onReference({ label, text, format: documentFormat(owner) });
    renderList();
    compare();
  }

  function close() {
    panel.hidden = true;
    doc = reference = undefined;
    clear();
  }

  async function sync(active: OpenDocument) {
    if (panel.hidden) return;
    if (reference) {
      if (doc !== active || !documents.items.has(reference.id)) close();
      else heading(active);
      return;
    }
    if (doc === active && file === active.file) return;
    doc = active;
    file = active.file;
    clear();
    heading(active);
    create.textContent = file ? '保存快照' : '先保存文档';
    notice.textContent = file ? '正在读取快照…' : '保存文档后就能为它创建快照。';
    if (!file) return;
    const result = await request({ action: 'list' });
    snapshots = result.snapshots!;
    notice.textContent = result.damaged ? '已跳过 ' + result.damaged + ' 条损坏的快照记录。'
      : snapshots.length ? '' : '还没有快照。保存第一份后，就能对照后续修改。';
    renderList();
    if (!snapshots.length) return;
    const saved = selections.get(active);
    const target = snapshots.find(s => saved?.file === file && saved.id === s.id) ?? snapshots[0];
    select(target, (await request({ action: 'read', id: target.id })).content!);
  }

  async function run(action: string, id?: string) {
    if (reference) {
      if (action === 'reference') {
        notice.textContent = '';
        await selectReference(id);
      }
      return;
    }
    if (action === 'create') {
      const fields = await ask('create');
      if (!fields) return;
      const text = editor.getText();
      const { snapshot } = await request({ action, ...fields }, text);
      snapshots.unshift(snapshot!);
      notice.textContent = '';
      select(snapshot!, text);
      return;
    }
    const snapshot = snapshots.find(s => s.id === id);
    if (!snapshot || !id) return;
    if (action === 'select') {
      select(snapshot, (await request({ action: 'read', id })).content!);
    } else if (action === 'edit') {
      const fields = await ask('edit', snapshot);
      if (!fields) return;
      Object.assign(snapshot, (await request({ action, id, ...fields })).snapshot);
      if (baseline?.id === id) onReference({ label: snapshot.title, text: baseline.text, format: documentFormat(doc!) });
      renderList();
    } else if (action === 'restore' && baseline?.id === id && await ask('restore', snapshot)) {
      const { view } = editor;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: baseline.text },
        selection: { anchor: 0 }, scrollIntoView: true,
        annotations: isolateHistory.of('full'),
      });
      compare();
    }
  }

  return {
    toggle(active: OpenDocument, dismiss: boolean) {
      if (dismiss || (!reference && doc === active)) return close();
      if (reference) close();
      panel.hidden = false;
    },
    async history(id: string) {
      const owner = documents.find(id);
      if (owner && owner === reference) return snapshots;
      return owner?.file ? (await request({ action: 'list' }, '', owner)).snapshots! : [];
    },
    async link(target: OpenDocument, snapshot?: string) {
      panel.hidden = false;
      doc = documents.active;
      reference = target;
      clear();
      heading(doc);
      markFiles();
      notice.textContent = '';
      try {
        if (!snapshot) await selectReference();
        if (target.file) {
          const result = await request({ action: 'list' }, '', target);
          snapshots = result.snapshots!;
          if (result.damaged) notice.textContent = '已跳过 ' + result.damaged + ' 条损坏的快照记录。';
          renderList();
        }
        if (snapshot) await selectReference(snapshot);
      } catch (error) {
        notice.textContent = error instanceof Error ? error.message : '无法读取对照版本。';
      } finally {
        markFiles();
      }
    },
    changed() {
      if (!baseline) return;
      clearTimeout(timer);
      timer = window.setTimeout(compare, 150);
    },
    async perform(action: string, id?: string) {
      const active = documents.active;
      try {
        await sync(active);
        if (action.startsWith('version:') && doc === active) await run(action.slice(8), id);
      } catch (error) {
        notice.textContent = error instanceof Error ? error.message : '版本操作失败，请重试。';
      } finally {
        markFiles();
      }
    },
  };
}
