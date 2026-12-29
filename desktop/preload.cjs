const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('willow', {
  menu: () => ipcRenderer.send('menu'),
  run: (action, text, id) => ipcRenderer.invoke('workspace', action, text, id),
  children: id => ipcRenderer.invoke('children', id),
  theme: dark => ipcRenderer.send('theme', dark),
  listen(callback, askToSave) {
    ipcRenderer.on('action', (_, action, id) => callback(action, id));
    ipcRenderer.on('confirm-change', async (_, id, name) => {
      let choice = 'cancel';
      try {
        choice = await askToSave(name);
      } finally {
        ipcRenderer.send('confirm-change', id, choice);
      }
    });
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
  const file = webUtils.getPathForFile(event.dataTransfer.files[0]);
  if (file) ipcRenderer.send('drop', file);
}, true);
