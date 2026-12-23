import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('liveSocket', {
  onCommand: (callback: (command: unknown) => void) => { ipcRenderer.on('live-socket:command', (_event, command) => callback(command)); },
  send: (message: unknown) => ipcRenderer.send('live-socket:event', message)
});
