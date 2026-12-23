import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('liveCards', {
  ready: () => ipcRenderer.send('live-cards:ready'),
  pointer: (over: boolean) => ipcRenderer.send('live-cards:pointer', over),
  size: (height: number) => ipcRenderer.send('live-cards:size', height),
  travel: (id: string, confirm = false) => ipcRenderer.send('live-cards:travel', id, confirm),
  dismiss: (id: string) => ipcRenderer.send('live-cards:dismiss', id),
  pauseAll: (paused: boolean) => ipcRenderer.send('live-cards:pause-all', paused),
  openLive: () => ipcRenderer.send('live-cards:open-live'),
  onView: (callback: (view: unknown) => void) => { ipcRenderer.on('live-cards:view', (_event, view) => callback(view)); },
  onResetPointer: (callback: () => void) => { ipcRenderer.on('live-cards:reset-pointer', () => callback()); }
});
