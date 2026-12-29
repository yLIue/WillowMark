import './styles.css';
import { createLiveEditor } from './editor';
import { getStats, getOutline } from './document';
import { desktop, fileName, fileRow, renderTree } from './desktop';
import type { Folder } from './desktop';

const el = (id: string) => document.getElementById(id)!;
const theme = el('theme-select') as HTMLSelectElement;
const host = el('editor-host');
const root = document.documentElement;
const list = el('file-list');
const saveDialog = el('save-dialog') as HTMLDialogElement;
const expanded = new Set<string>();
const draftKey = 'willowmark.web.draft';
let folder: Folder | undefined;
let file = '';
let saved = '';
let source = false;
let pending = Promise.resolve();
let closePending = false;
let outline = getOutline('');

root.classList.toggle('desktop', !!desktop);
const editor = createLiveEditor(host, desktop ? '' : localStorage.getItem(draftKey) || '', text => {
  if (!desktop) localStorage.setItem(draftKey, text);
  updateDocument(text);
});

function updateDocument(text: string) {
  const dirty = !!desktop && text !== saved;
  const title = fileName(file);
  document.title = (dirty ? '* ' : '') + title + ' — WillowMark';
  el('doc-title').textContent = title;
  el('doc-title').title = file;
  el('doc-title').classList.toggle('dirty', dirty);
  el('doc-path').textContent = file;
  el('save-state').textContent = !desktop ? '浏览器草稿' : dirty ? '未保存' : file ? '已保存' : '新文档';
  el('blank-hint').hidden = !!text || source;
  const stats = getStats(text);
  el('status-words').textContent = stats.words + ' 字';
  el('status-lines').textContent = stats.lines + ' 行';
  el('status-read').textContent = '约 ' + stats.minutes + ' 分钟';
  const next = getOutline(text);
  if (JSON.stringify(next) === JSON.stringify(outline) && el('outline-list').childElementCount) return;
  outline = next;
  const links = outline.map(item => {
    const btn = document.createElement('button');
    btn.className = 'outline-link outline-level-' + item.level;
    btn.textContent = item.text;
    btn.onclick = () => editor.reveal(item.pos);
    return btn;
  });
  el('outline-list').replaceChildren(...links);
  if (!links.length) el('outline-list').innerHTML = '<p class="sidebar-empty">输入标题后会在这里显示。</p>';
}

function selectTab(tab: string) {
  for (const btn of document.querySelectorAll<HTMLElement>('.tab-button')) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  el('files-panel').classList.toggle('is-hidden', tab !== 'files');
  el('outline-panel').classList.toggle('is-hidden', tab !== 'outline');
}

function updateTree() {
  el('folder-name').textContent = folder?.name ?? '当前文档';
  el('refresh').hidden = !folder;
  if (folder) {
    renderTree(list, folder.items, () => file, id => enqueue('entry', id), expanded);
  } else {
    const row = fileRow(fileName(file), file);
    row.classList.add('is-active');
    row.onclick = () => editor.focus();
    list.replaceChildren(row);
    if (desktop) {
      const tip = document.createElement('p');
      tip.className = 'sidebar-empty';
      tip.textContent = '拖入文件夹，在这里浏览笔记。';
      list.append(tip);
    }
  }
}

function setSource(enabled: boolean) {
  source = enabled;
  editor.setSource(enabled);
  el('view-toggle').textContent = source ? '实时预览' : '源码模式';
  el('view-toggle').setAttribute('aria-pressed', String(source));
  el('blank-hint').hidden = source || !!editor.getText();
}

function openDocument(path: string, text: string) {
  file = path;
  saved = text;
  editor.setDoc(text);
  if (source) setSource(false);
  updateDocument(text);
  updateTree();
  el('workspace').scrollTop = 0;
}

async function perform(action: string, id?: string) {
  if (action === 'sidebar') {
    root.classList.remove('focus');
    el('app').classList.toggle('sidebar-collapsed');
  } else if (action === 'focus') {
    root.classList.toggle('focus');
  } else if (action === 'source') {
    setSource(!source);
  } else if (!desktop) {
    if (action === 'new') {
      if (editor.getText() && !confirm('清空当前浏览器草稿？')) return;
      localStorage.removeItem(draftKey);
      openDocument('', '');
    }
  } else {
    // 同一时刻只处理一个文件请求，防止打开对话框期间继续编辑被替换的文档。
    const text = editor.getText();
    host.inert = true;
    try {
      const result = await desktop.run(action, text, id);
      if (result.error) throw new Error(result.error);
      if (result.opened) openDocument(result.opened.file, result.opened.text);
      if (result.folder) {
        if (action !== 'refresh') {
          expanded.clear();
          root.classList.remove('focus');
          el('app').classList.remove('sidebar-collapsed');
          selectTab('files');
        }
        folder = result.folder;
        updateTree();
      }
      if (result.saved) {
        const changed = file !== result.saved;
        file = result.saved;
        saved = text;
        updateDocument(text);
        if (changed && folder) enqueue('refresh');
        else if (changed) updateTree();
      }
    } finally {
      host.inert = false;
    }
  }
  editor.focus();
}

function askToSave(name: string) {
  el('save-filename').textContent = name;
  // Esc 关闭时不会更新 returnValue，不能沿用上次的选择。
  saveDialog.returnValue = 'cancel';
  saveDialog.showModal();
  return new Promise<string>(resolve => {
    saveDialog.addEventListener('close', () => resolve(saveDialog.returnValue), { once: true });
  });
}

function enqueue(action: string, id?: string) {
  if (saveDialog.open && action !== 'external') return;
  if (action === 'close') {
    if (closePending) return;
    closePending = true;
  }
  pending = pending.then(() => perform(action, id)).catch(error => {
    alert(error.message);
    editor.focus();
  }).finally(() => {
    if (action === 'close') closePending = false;
  });
}

function setTheme() {
  root.dataset.theme = theme.value;
  localStorage.setItem('willowmark.theme', theme.value);
  desktop?.theme(theme.value === 'night');
}

for (const [button, action] of Object.entries({
  'new-doc': 'new', open: 'open', save: 'save', 'save-as': 'saveAs', folder: 'folder',
  'sidebar-toggle': 'sidebar', 'view-toggle': 'source', refresh: 'refresh', focus: 'focus',
})) el(button).onclick = () => enqueue(action);
el('file-menu').onclick = () => desktop?.menu();
for (const btn of document.querySelectorAll<HTMLElement>('.tab-button')) {
  btn.onclick = () => selectTab(btn.dataset.tab!);
}

const shortcuts: Record<string, string> = {
  n: 'new', o: 'open', 'shift+o': 'folder', s: 'save', 'shift+s': 'saveAs',
  'shift+l': 'sidebar', '/': 'source',
};

document.addEventListener('keydown', event => {
  if (saveDialog.open || event.isComposing || event.defaultPrevented || event.altKey) return;
  const key = event.key.toLowerCase();
  let action: string | undefined;
  if (event.ctrlKey || event.metaKey) {
    action = shortcuts[(event.shiftKey ? 'shift+' : '') + key];
  } else if (key === 'f8' || (key === 'escape' && root.classList.contains('focus'))) {
    action = 'focus';
  }
  if (!action || (!desktop && !['source', 'focus'].includes(action))) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) enqueue(action);
}, true);

theme.value = localStorage.getItem('willowmark.theme') || 'classic';
if (!theme.value) theme.value = 'classic';
theme.onchange = setTheme;
setTheme();
updateTree();
updateDocument(editor.getText());
desktop?.listen(enqueue, askToSave);
editor.focus();

if (import.meta.env.DEV) Object.assign(window, { __willowDev: { editor } });
