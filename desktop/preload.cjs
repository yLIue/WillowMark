const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('willow', {
  menu: () => ipcRenderer.send('menu'),
  run: (action, text, id, request) => ipcRenderer.invoke('workspace', action, text, id, request),
  children: id => ipcRenderer.invoke('children', id),
  theme: dark => ipcRenderer.send('theme', dark),
  listen(callback) {
    ipcRenderer.on('action', (_, action, id) => callback(action, id));
    ipcRenderer.send('ready');
  },
});

window.addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
}, true);
window.addEventListener('drop', event => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.isTrusted) return;
  const files = Array.from(event.dataTransfer.files, item => webUtils.getPathForFile(item)).filter(Boolean);
  if (files.length) ipcRenderer.send('drop', files);
}, true);
