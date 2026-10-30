const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('host', {
  loadFile: (p) => ipcRenderer.invoke('load-file', p),
  openDialog: (opts) => ipcRenderer.invoke('open-dialog', opts),
  saveDialog: (opts) => ipcRenderer.invoke('save-dialog', opts),
  writeFile: (p, bytes) => ipcRenderer.invoke('write-file', p, bytes),
  ocr: (png) => ipcRenderer.invoke('ocr', png),
  clipboardWrite: (data) => ipcRenderer.invoke('clipboard-write', data),
  isHidden: () => ipcRenderer.invoke('is-hidden'),
  sigLoad: () => ipcRenderer.invoke('sig-load'),
  sigAdd: (sig) => ipcRenderer.invoke('sig-add', sig),
  sigRemove: (id) => ipcRenderer.invoke('sig-remove', id),
  sigUpdate: (id, patch) => ipcRenderer.invoke('sig-update', id, patch),
  onSignatures: (fn) => ipcRenderer.on('signatures-changed', () => fn()),
  setState: (s) => ipcRenderer.send('set-state', s),
  forceClose: () => ipcRenderer.send('force-close'),
  paste: () => ipcRenderer.send('paste'),
  confirmClose: (name) => ipcRenderer.invoke('confirm-close', name),
  openTutorial: () => ipcRenderer.send('open-tutorial'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onMenu: (fn) => ipcRenderer.on('menu', (_e, cmd) => fn(cmd)),
  onOpenPath: (fn) => ipcRenderer.on('open-path', (_e, p) => fn(p)),
});
