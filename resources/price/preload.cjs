const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('priceCheck', {
  start: () => ipcRenderer.invoke('price-start'),
  ready: () => ipcRenderer.send('price-ready'),
  onTradeLimits: callback => { ipcRenderer.on('price-limits', (_, limits) => callback(limits)); },
  onViewport: callback => { ipcRenderer.on('price-viewport', (_, view) => callback(view)); },
  paste: (text, fromHotkey) => ipcRenderer.invoke('price-paste', text, fromHotkey),
  project: (revision, edit) => ipcRenderer.invoke('price-project', revision, edit),
  sales: selection => ipcRenderer.invoke('price-sales', selection),
  panelLayout: layout => ipcRenderer.send('price-panel-layout', layout),
  onCapture: callback => { ipcRenderer.on('price-capture', (_, text) => callback(text)); },
  search: (selection, automatic) => ipcRenderer.invoke('price-search', selection, automatic),
  rates: (revision, league, currency) => ipcRenderer.invoke('price-rates', revision, league, currency),
  openTrade: selection => ipcRenderer.invoke('price-open', selection),
  addLive: selection => ipcRenderer.invoke('price-add-live', selection),
  travel: (listingId, confirm) => ipcRenderer.invoke('price-travel', listingId, confirm),
  onTravel: callback => { ipcRenderer.on('price-travel-state', (_, listingId, state) => callback(listingId, state)); },
  cancel: () => ipcRenderer.send('price-cancel'),
  close: () => ipcRenderer.send('price-close'),
  login: () => ipcRenderer.send('price-login'),
  onSession: callback => { ipcRenderer.on('price-session', (_, loggedIn) => callback(loggedIn)); },
  preferences: preferences => ipcRenderer.send('price-preferences', preferences)
});
