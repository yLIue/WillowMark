import './styles.css';
import { createLiveEditor } from './editor';
import { setupClipboard } from './clipboard';
import { setupFonts } from './fonts';
import { setupStatistics } from './statistics-panel';
import './versions.css';
import { setupFileLinks } from './comparison/file-links';
import { getOutline } from './document';
import { desktop, fileRow, renderTree } from './desktop';
import { OpenDocuments, documentFormat, markDirty, renderOpenFiles, type OpenDocument } from './open-documents';
import type { Folder } from './desktop';

const el = (id: string) => document.getElementById(id)!;
const theme = el('theme-select') as HTMLSelectElement;
const host = el('editor-host');
const root = document.documentElement;
const list = el('file-list');
const saveDialog = el('save-dialog') as HTMLDialogElement;
const versionDialog = el('version-dialog') as HTMLDialogElement;
const expanded = new Set<string>();
const draftKey = 'willowmark.web.draft';
let folder: Folder | undefined;
let pending = Promise.resolve();
let closePending = false;
const outlineList = el('outline-list');
let outline: ReturnType<typeof getOutline> | undefined;

root.classList.toggle('desktop', !!desktop);
const editor = createLiveEditor(host, desktop ? '' : localStorage.getItem(draftKey) || '', text => {
  if (!desktop) localStorage.setItem(draftKey, text);
  else {
    const wasDirty = documents.active.dirty;
    documents.changed(text);
    versions?.changed();
    if (wasDirty !== documents.active.dirty) {
      updateTitle();
      markDirty(list.querySelector('.is-active .file-row')!, documents.active);
    }
  }
  updateDocument(text);
});
const documents = new OpenDocuments(editor, el('workspace'));
const copyMarkdown = setupClipboard(editor.view);
const statistics = setupStatistics();
const activeFormat = () => documentFormat(documents.active);
let versions: ReturnType<typeof import('./versions').setupVersions> | undefined;
// 首次请求在文件操作队列中初始化，点击、拖动和悬停共用同一个面板。
async function loadVersions() {
  return versions ??= (await import('./versions')).setupVersions(editor, documents, enqueue, statistics.compare);
}
if (desktop) setupFileLinks(list, id => serial(async () => (await loadVersions()).history(id)), compareFiles,
  id => enqueue('version:reference', id));
setupFonts(editor.view);

function compareFiles(source: string, target: string, snapshot?: string) {
  enqueue(async () => {
    const primary = documents.find(source);
    const reference = documents.find(target);
    if (!primary || !reference || primary === reference) return;
    documents.activate(primary);
    showActive();
    const panel = await loadVersions();
    await panel.link(reference, snapshot);
    editor.focus();
  });
}

function updateTitle() {
  const { file, dirty, name: title } = documents.active;
  const heading = el('doc-title');
  document.title = (dirty ? '* ' : '') + title + ' — WillowMark';
  heading.textContent = title;
  heading.title = file;
  heading.classList.toggle('dirty', dirty);
  el('doc-path').textContent = file;
  el('save-state').textContent = !desktop ? '浏览器草稿' : dirty ? '未保存' : file ? '已保存' : '新文档';
}

function updateDocument(text: string) {
  const { id, source } = documents.active;
  statistics.update(id, { text, format: activeFormat() });
  el('blank-hint').hidden = !!text || source;
  if (!el('outline-panel').classList.contains('is-hidden')) updateOutline(text);
}

function updateOutline(text: string) {
  const next = getOutline(text);
  if (outline?.length === next.length && outline.every(({ level, text, pos }, i) =>
    next[i].level === level && next[i].text === text && next[i].pos === pos)) return;
  outline = next;
  const links = next.map(item => {
    const btn = document.createElement('button');
    btn.className = 'outline-link outline-level-' + item.level;
    btn.textContent = item.text;
    btn.onclick = () => editor.reveal(item.pos);
    return btn;
  });
  outlineList.replaceChildren(...links);
  if (!links.length) outlineList.innerHTML = '<p class="sidebar-empty">输入标题后会在这里显示。</p>';
}

function selectTab(tab: string) {
  for (const btn of document.querySelectorAll<HTMLElement>('.tab-button')) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  el('files-panel').classList.toggle('is-hidden', tab !== 'files');
  el('outline-panel').classList.toggle('is-hidden', tab !== 'outline');
  if (tab === 'outline') updateOutline(editor.getText());
  else if (outline) {
    outline = undefined;
    outlineList.replaceChildren();
  }
}

function setSidebarOpen(open: boolean) {
  root.classList.remove('focus');
  el('sidebar').inert = !open;
  el('sidebar-toggle').setAttribute('aria-expanded', String(open));
}

function updateFiles(reveal = false) {
  if (!desktop) {
    const row = fileRow('未命名', '');
    row.classList.add('is-active');
    row.onclick = () => editor.focus();
    list.replaceChildren(row);
    return;
  }
  renderOpenFiles(list, documents, enqueue);
  if (reveal) list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  for (const row of el('folder-tree').querySelectorAll<HTMLElement>('.file-row')) {
    row.classList.toggle('is-active', row.dataset.file === documents.active.file);
  }
}

function updateTree(folder: Folder) {
  el('folder-panel').hidden = false;
  el('folder-name').textContent = folder.name;
  renderTree(el('folder-tree'), folder.items, () => documents.active.file, id => enqueue('entry', id), expanded);
}

function updateMode() {
  const { source } = documents.active;
  editor.setMode(source, activeFormat());
  el('view-toggle').textContent = source ? '实时预览' : '源码模式';
  el('view-toggle').setAttribute('aria-pressed', String(source));
  el('blank-hint').hidden = source || !!editor.view.state.doc.length;
}

function showActive(reveal = false) {
  updateMode();
  updateTitle();
  updateDocument(desktop ? documents.getText(documents.active) : editor.getText());
  updateFiles(reveal);
}

async function save(doc: OpenDocument, as = false) {
  const text = documents.getText(doc);
  const result = await desktop!.run(as ? 'saveAs' : 'save', text, doc.id);
  if (result.error) throw new Error(result.error);
  if (!result.saved) return false;
  const changed = doc.file !== result.saved;
  documents.saved(doc, result.saved, text);
  showActive();
  if (changed && folder) enqueue('refresh');
  return true;
}

async function confirmClose(doc: OpenDocument) {
  if (!doc.dirty) return true;
  const duplicate = documents.items.some(item => item !== doc && item.name === doc.name);
  const choice = await askToSave(duplicate && doc.file ? doc.file : doc.name);
  return choice === 'discard' || (choice === 'save' && await save(doc));
}

async function fileAction(action: string, id?: string) {
  if (!desktop) return;
  if (action === 'save' || action === 'saveAs') {
    await save(documents.active, action === 'saveAs');
  } else if (action === 'closeDoc') {
    const doc = documents.find(id);
    if (!doc || !await confirmClose(doc)) return;
    const result = await desktop.run('release', '', doc.id);
    if (result.error) throw new Error(result.error);
    documents.remove(doc);
    showActive();
  } else if (action === 'close') {
    // 等所有文档都确认后再退出。中途取消时，包括选择过“不保存”的草稿都还在。
    for (const doc of documents.items) {
      if (!await confirmClose(doc)) return;
    }
    await desktop.run('close', '');
  } else {
    const result = await desktop.run(action, '', id);
    if (result.opened?.length) {
      documents.open(result.opened);
      if (action !== 'entry') selectTab('files');
      showActive(action !== 'entry');
    }
    if (result.folder) {
      if (action !== 'refresh') {
        expanded.clear();
        setSidebarOpen(true);
        selectTab('files');
      }
      folder = result.folder;
      updateTree(folder);
    }
    if (result.error) throw new Error(result.error);
  }
}

async function performAction(action: string, id?: string) {
  if (action === 'sidebar') {
    setSidebarOpen(el('sidebar').inert);
  } else if (action === 'focus') {
    el('statistics').hidePopover();
    root.classList.toggle('focus');
  } else if (action === 'source') {
    documents.active.source = !documents.active.source;
    updateMode();
  } else if (!desktop) {
    if (action === 'new') {
      if (editor.view.state.doc.length && !confirm('清空当前浏览器草稿？')) return;
      localStorage.removeItem(draftKey);
      editor.setDoc('');
      documents.active.source = false;
      el('workspace').scrollTop = 0;
      showActive();
    }
  } else if (action === 'new') {
    documents.newDraft();
    selectTab('files');
    showActive(true);
  } else if (action === 'activate' || action === 'versions') {
    const doc = documents.find(id);
    if (doc) {
      documents.activate(doc);
      if (action === 'versions') (await loadVersions()).toggle(doc, !id);
      showActive();
    }
  } else if (!action.startsWith('version:')) {
    host.inert = true;
    try {
      await fileAction(action, id);
    } finally {
      host.inert = false;
    }
  }
}

async function perform(action: string, id?: string) {
  if (action === 'copyMarkdown') return copyMarkdown();
  try {
    await performAction(action, id);
  } finally {
    // 批量打开时可能只有部分文件成功，仍需同步已激活文档的对照版本。
    await versions?.perform(action, id);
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

// 桌面端一次只接受一个请求，悬停读取历史也要和文件操作串行。
function serial<T>(task: () => Promise<T>) {
  const result = pending.then(task);
  pending = result.then(() => {}, () => {});
  return result;
}

function enqueue(action: string | (() => Promise<void>), id?: string) {
  if ((saveDialog.open || versionDialog.open) && action !== 'external') return;
  if (action === 'close') {
    if (closePending) return;
    closePending = true;
  }
  serial(typeof action === 'string' ? () => perform(action, id) : action).catch(error => {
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
  n: 'new', o: 'open', 'shift+o': 'folder', s: 'save', 'shift+s': 'saveAs', w: 'closeDoc',
  'shift+l': 'sidebar', 'shift+c': 'copyMarkdown', '/': 'source',
};

document.addEventListener('keydown', event => {
  if (saveDialog.open || versionDialog.open || event.isComposing || event.defaultPrevented || event.altKey) return;
  // 输入法或键盘布局可能让斜杠键返回其他字符。
  const key = event.code === 'Slash' || event.code === 'NumpadDivide' ? '/' : event.key.toLowerCase();
  let action: string | undefined;
  if (event.ctrlKey || event.metaKey) {
    action = shortcuts[(event.shiftKey ? 'shift+' : '') + key];
  } else if (key === 'f8' || (key === 'escape' && root.classList.contains('focus'))) {
    action = 'focus';
  }
  if (!action || (!desktop && !['source', 'focus', 'copyMarkdown'].includes(action))) return;
  if (action === 'copyMarkdown' && !editor.view.contentDOM.contains(event.target as Node)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) enqueue(action);
}, true);

theme.value = localStorage.getItem('willowmark.theme') || 'classic';
if (!theme.value) theme.value = 'classic';
theme.onchange = setTheme;
setTheme();
showActive();
desktop?.listen(enqueue);
editor.focus();

if (import.meta.env.DEV) Object.assign(window, { __willowDev: { editor, statistics } });
