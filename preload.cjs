const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAi', {
  help: (payload) => ipcRenderer.invoke('ai:help', payload),
  chat: (payload) => ipcRenderer.invoke('ai:chat', payload),
});

contextBridge.exposeInMainWorld('electronBrowser', {
  isElectron: true,
  fetchPage: (url) => ipcRenderer.invoke('browser:fetch', { url }),
  search: (query) => ipcRenderer.invoke('browser:search', { query }),
});

contextBridge.exposeInMainWorld('electronRss', {
  fetchRss: (url) => ipcRenderer.invoke('rss:fetch', { url }),
});

contextBridge.exposeInMainWorld('electronWordPress', {
  test: (payload) => ipcRenderer.invoke('wp:test', payload),
  publish: (payload) => ipcRenderer.invoke('wp:publish', payload),
});

contextBridge.exposeInMainWorld('electronFiles', {
  getPathForFile: (file) => {
    try {
      return webUtils && typeof webUtils.getPathForFile === 'function'
        ? webUtils.getPathForFile(file)
        : '';
    } catch {
      return '';
    }
  },
  openProjectFolder: () => ipcRenderer.invoke('fs:openProject'),
  refreshProjectFolder: () => ipcRenderer.invoke('fs:refreshProject'),
  readProjectFile: (relativePath) => ipcRenderer.invoke('fs:readProjectFile', { relativePath }),
  createProjectFile: (relativePath, content) =>
    ipcRenderer.invoke('fs:createProjectFile', { relativePath, content }),
  writeProjectFile: (relativePath, content) =>
    ipcRenderer.invoke('fs:writeProjectFile', { relativePath, content }),
});
