import './versions.css';
import { isolateHistory } from '@codemirror/commands';
import { desktop, type Snapshot, type VersionRequest } from './desktop';
import type { EditorHandle } from './editor';
import type { OpenDocument } from './open-documents';
import { compareCounts, compareTexts } from './comparison/diff';
import { createRail } from './comparison/rail';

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

export function setupVersions(editor: EditorHandle, enqueue: (action: string, id?: string) => void) {
  const panel = el('versions');
  const list = el('version-list');
  const notice = el('version-notice');
  const create = el('snapshot-create') as HTMLButtonElement;
  const counts = el('version-count');
  const rail = createRail(editor);
  const selections = new WeakMap<OpenDocument, { file: string; id: string }>();
  let doc: OpenDocument | undefined;
  let file = '';
  let snapshots: Snapshot[] = [];
  let baseline: { id: string; text: string } | undefined;
  let timer: number | undefined;

  el('version-close').onclick = () => enqueue('versions');
  create.onclick = () => enqueue(doc?.file ? 'version:create' : 'save');

  async function request(input: VersionRequest, text = '') {
    const result = await desktop!.run('version', text, doc!.id, input);
    if (result.error) throw new Error(result.error);
    return result;
  }

  function compare() {
    clearTimeout(timer);
    el('comparison').hidden = counts.hidden = !baseline;
    if (!baseline) return rail();
    const current = editor.getText();
    const { total, delta } = compareCounts(baseline.text, current);
    counts.firstElementChild!.textContent = total + ' 字';
    const difference = counts.lastElementChild!;
    difference.className = delta > 0 ? 'addition' : delta < 0 ? 'deletion' : '';
    difference.textContent = delta ? (delta > 0 ? '+' : '') + delta : '±0';
    rail(compareTexts(baseline.text, current));
    const restore = list.querySelector<HTMLButtonElement>('.version-restore');
    if (restore) restore.disabled = baseline.text === current;
  }

  function renderList() {
    el('version-heading').textContent = '快照历史 · ' + snapshots.length;
    list.replaceChildren(...snapshots.map(snapshot => {
      const active = snapshot.id === baseline?.id;
      const item = document.createElement('div');
      item.className = 'snapshot' + (active ? ' is-selected' : '');
      const select = document.createElement('button');
      select.className = 'snapshot-select';
      select.setAttribute('aria-pressed', String(active));
      select.title = '对照此版本';
      select.onclick = () => enqueue('version:select', snapshot.id);
      const title = document.createElement('strong');
      title.textContent = snapshot.title;
      const time = document.createElement('time');
      time.textContent = new Date(snapshot.created).toLocaleString('zh-CN', { hour12: false });
      select.append(title, time);
      if (snapshot.description) {
        const detail = document.createElement('span');
        detail.textContent = snapshot.description;
        select.append(detail);
      }
      item.append(select);
      if (active) {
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

  function select(id: string, text: string) {
    baseline = { id, text };
    selections.set(doc!, { file, id });
    renderList();
    compare();
  }

  function clear() {
    baseline = undefined;
    snapshots = [];
    compare();
    renderList();
  }

  async function sync(active: OpenDocument) {
    document.querySelector('.open-file.is-active .version-file')?.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden || (doc === active && file === active.file)) return;
    doc = active;
    file = active.file;
    clear();
    el('version-file').textContent = doc.name;
    el('version-file').title = file;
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
    select(target.id, (await request({ action: 'read', id: target.id })).content!);
  }

  async function run(action: string, id?: string) {
    if (action === 'create') {
      const fields = await ask('create');
      if (!fields) return;
      const text = editor.getText();
      const { snapshot } = await request({ action, ...fields }, text);
      snapshots.unshift(snapshot!);
      notice.textContent = '';
      select(snapshot!.id, text);
      return;
    }
    const snapshot = snapshots.find(s => s.id === id);
    if (!snapshot || !id) return;
    if (action === 'select') {
      select(id, (await request({ action: 'read', id })).content!);
    } else if (action === 'edit') {
      const fields = await ask('edit', snapshot);
      if (!fields) return;
      Object.assign(snapshot, (await request({ action, id, ...fields })).snapshot);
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
    toggle(active: OpenDocument) {
      panel.hidden = !panel.hidden && doc === active;
      if (panel.hidden) {
        doc = undefined;
        clear();
      }
    },
    changed() {
      if (!baseline) return;
      clearTimeout(timer);
      timer = window.setTimeout(compare, 150);
    },
    async perform(active: OpenDocument, action = '', id?: string) {
      try {
        await sync(active);
        if (action.startsWith('version:') && doc === active) await run(action.slice(8), id);
      } catch (error) {
        notice.textContent = error instanceof Error ? error.message : '版本操作失败，请重试。';
      }
    },
  };
}
