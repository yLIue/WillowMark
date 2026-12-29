const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { Workspace } = require('./workspace.cjs');

const entry = path.join(__dirname, '../dist/index.html');
const pending = new Map();
let win, ready = false, allowClose = false;

function action(name, id) {
  if (ready && !win.isDestroyed()) win.webContents.send('action', name, id);
}

function requestOpen(file) {
  if (!file) return;
  const token = randomUUID();
  pending.set(token, file);
  action('external', token);
}

function commandLine(argv, cwd) {
  const arg = argv.slice(app.isPackaged ? 1 : 2).find(a => !a.startsWith('-'));
  if (arg) requestOpen(path.resolve(cwd, arg));
}

function menu() {
  const item = (label, accelerator, name) => ({ label, accelerator, click: () => action(name) });
  return Menu.buildFromTemplate([
    { label: '文件(&F)', submenu: [
      item('新建', 'CmdOrCtrl+N', 'new'), item('打开文件…', 'CmdOrCtrl+O', 'open'),
      item('打开文件夹…', 'CmdOrCtrl+Shift+O', 'folder'), { type: 'separator' },
      item('保存', 'CmdOrCtrl+S', 'save'), item('另存为…', 'CmdOrCtrl+Shift+S', 'saveAs'),
      { type: 'separator' }, { label: '退出', role: 'close' },
    ] },
    { label: '编辑(&E)', submenu: [
      { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' },
      { type: 'separator' }, { label: '剪切', role: 'cut' },
      { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' },
      { label: '全选', role: 'selectAll' },
    ] },
    { label: '视图(&V)', submenu: [
      item('显示或隐藏侧栏', 'CmdOrCtrl+Shift+L', 'sidebar'),
      item('切换源码模式', 'CmdOrCtrl+/', 'source'),
      item('专注写作', 'F8', 'focus'),
      { label: '全屏', role: 'togglefullscreen', accelerator: 'F11' },
      { type: 'separator' }, { label: '放大', role: 'zoomIn' },
      { label: '缩小', role: 'zoomOut' }, { label: '重置缩放', role: 'resetZoom' },
    ] },
    { label: '帮助(&H)', submenu: [
      { label: '关于 WillowMark', click: () => dialog.showMessageBox(win, {
        title: 'WillowMark', message: 'WillowMark ' + app.getVersion(),
        detail: '本地 Markdown 编辑器\n\nCtrl+O 打开文档    Ctrl+S 保存\nCtrl+/ 源码模式    F8 专注写作\nAlt+L 选中正文    Ctrl+B 加粗',
      }) },
    ] },
  ]);
}

function trusted(event) {
  return event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
    && event.senderFrame.url === pathToFileURL(entry).href;
}

function bindWorkspace() {
  // 文件操作等待用户选择时仍保持 busy，只有当前弹窗的回复可以继续操作。
  let confirmation;
  function askToSave(name) {
    return new Promise(resolve => {
      const id = randomUUID();
      confirmation = { id, resolve };
      win.webContents.send('confirm-change', id, name);
    });
  }
  ipcMain.on('confirm-change', (event, id, choice) => {
    if (trusted(event) && confirmation && confirmation.id === id) confirmation.resolve(choice);
  });
  const cancel = () => confirmation?.resolve('cancel');
  win.webContents.on('did-start-loading', cancel);
  win.webContents.on('render-process-gone', cancel);

  const workspace = new Workspace(win, dialog, askToSave);
  let busy = false;
  ipcMain.handle('workspace', async (event, name, text, id) => {
    if (!trusted(event) || busy) throw new Error('窗口暂时不可用。');
    busy = true;
    try {
      const file = pending.get(id);
      if (name === 'external') pending.delete(id);
      const result = await workspace.run(name, text, id, file);
      if (result.close) {
        allowClose = true;
        setImmediate(() => win.close());
      }
      return result;
    } catch (error) {
      return { error: error.message };
    } finally {
      confirmation = undefined;
      busy = false;
    }
  });
  ipcMain.handle('children', (event, id) => {
    if (!trusted(event)) throw new Error('无效的窗口。');
    return workspace.tree.children(id);
  });
  ipcMain.on('drop', (event, file) => {
    if (trusted(event)) requestOpen(file);
  });
  ipcMain.on('theme', (event, dark) => {
    if (trusted(event)) win.setTitleBarOverlay({
      color: dark ? '#202625' : '#ffffff00', symbolColor: dark ? '#f0f4ef' : '#36433d',
    });
  });
  ipcMain.on('ready', event => {
    if (!trusted(event)) return;
    ready = true;
    for (const id of pending.keys()) action('external', id);
  });
}

function launch() {
  win = new BrowserWindow({
    width: 1180, height: 810, minWidth: 760, minHeight: 510,
    title: 'WillowMark', icon: path.join(__dirname, '../assets/willow.ico'),
    show: false, autoHideMenuBar: true, backgroundColor: '#ffffff',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#ffffff00', symbolColor: '#36433d', height: 44 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  const nativeMenu = menu();
  Menu.setApplicationMenu(nativeMenu);
  ipcMain.on('menu', event => {
    if (trusted(event)) nativeMenu.popup({ window: win, x: 8, y: 42 });
  });
  bindWorkspace();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  win.on('close', event => {
    if (!allowClose && ready && !win.webContents.isCrashed()) {
      event.preventDefault();
      action('close');
    }
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(entry);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  commandLine(process.argv, process.cwd());
  app.on('second-instance', (_, argv, cwd) => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
    commandLine(argv, cwd);
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(launch);
}
