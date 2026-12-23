import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('liveCheck', {
  openSite: (game: string) => ipcRenderer.invoke('live-check:open-site', game),
  ownStart: (link: string, attempt: string) => ipcRenderer.invoke('live-check:own-start', link, attempt),
  ownEvent: (payload: unknown) => ipcRenderer.send('live-check:own-event', payload),
  ownStop: (reason: string) => ipcRenderer.invoke('live-check:own-stop', reason),
  ownTravel: (id: string) => ipcRenderer.invoke('live-check:own-travel', id),
  note: (text: string) => ipcRenderer.invoke('live-check:note', text),
  openFolder: () => ipcRenderer.invoke('live-check:open-folder'),
  state: () => ipcRenderer.invoke('live-check:state'),
  onState: (callback: (state: unknown) => void) => { ipcRenderer.on('live-check:state', (_event, state) => callback(state)); },
  onOwn: (callback: (message: unknown) => void) => { ipcRenderer.on('live-check:own', (_event, message) => callback(message)); }
});
