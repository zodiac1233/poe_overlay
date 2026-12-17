import { BrowserWindow, ipcMain } from 'electron';
import { popoutBounds } from '../ui/windowBounds.js';
import { bringToFront, trackOverlayWindow } from '../ui/windowZManager.js';
import * as path from 'path';
import { buildHistoryPopoutHtml } from '../popouts/historyPopoutTemplate';

export interface HistoryPopoutDeps {
  overlayWindow: () => BrowserWindow | null;
  historyPopoutWindowRef: { current: BrowserWindow | null };
}

export function registerHistoryPopoutIpc(deps: HistoryPopoutDeps) {
  const { historyPopoutWindowRef, overlayWindow } = deps;
  let loadingWin: BrowserWindow | null = null;
  let pendingPayload: any = null;

  const isWindowUsable = (win: BrowserWindow | null | undefined): win is BrowserWindow => {
    if (!win || win.isDestroyed()) return false;
    const wc: any = win.webContents;
    if (!wc) return false;
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false;
    return true;
  };

  const deliverToPopout = (win: BrowserWindow, payload: any): boolean => {
    if (!isWindowUsable(win)) return false;
    if (loadingWin === win) {
      pendingPayload = payload || {};
      return true;
    }
    win.webContents.send('update-history-popout', payload);
    return true;
  };

  const notifyOverlayPopoutClosed = () => {
    const ov = overlayWindow();
    if (isWindowUsable(ov)) {
      try {
        ov.webContents.send('update-history-popout', { closed: true });
      } catch {}
    }
  };

  try { ipcMain.removeHandler('open-history-popout'); } catch {}
  ipcMain.handle('open-history-popout', async (_e, payload: any) => {
    try {
      const existing = historyPopoutWindowRef.current;
      if (isWindowUsable(existing)) {
        bringToFront('history');
        existing.focus();
        deliverToPopout(existing, payload);
        return { ok: true, exists: true };
      }
      const html = buildHistoryPopoutHtml();
      const dataUrl = 'data:text/html;base64,' + Buffer.from(html, 'utf8').toString('base64');

      const win = new BrowserWindow({
        ...popoutBounds(overlayWindow(), 380, 600),
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: false,
        resizable: true,
        transparent: true,
        backgroundColor: '#00000000',
        show: true,
        webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, '../preload.js') }
      });
      trackOverlayWindow('history', win);
      loadingWin = win;
      pendingPayload = payload || {};
      win.on('closed', () => {
        if (historyPopoutWindowRef.current === win) {
          historyPopoutWindowRef.current = null;
          notifyOverlayPopoutClosed();
        }
        if (loadingWin === win) {
          loadingWin = null;
          pendingPayload = null;
        }
      });
      historyPopoutWindowRef.current = win;

      try {
        await win.loadURL(dataUrl);
        if (loadingWin !== win || !isWindowUsable(win)) return { ok: false, error: 'closed' };
        // Updates while loading replace the initial payload.
        const initialPayload = pendingPayload;
        loadingWin = null;
        pendingPayload = null;
        win.webContents.send('update-history-popout', initialPayload);
      } catch (error) {
        // A failed load must not leave a blank window available for reuse.
        if (!win.isDestroyed()) win.destroy();
        throw error;
      }
      return { ok: true, exists: false };
    } catch (e: any) {
      return { ok: false, error: e?.message || 'failed' };
    }
  });

  try { ipcMain.removeHandler('refresh-history-popout'); } catch {}
  ipcMain.handle('refresh-history-popout', async () => {
    const ov = overlayWindow();
    if (isWindowUsable(ov)) {
      ov.webContents.send('request-history-popout-refresh');
    }
    return { ok: true };
  });

  try { ipcMain.removeHandler('send-history-to-popout'); } catch {}
  ipcMain.handle('send-history-to-popout', async (_e, payload: any) => {
    const win = historyPopoutWindowRef.current;
    if (!isWindowUsable(win)) {
      if (win) historyPopoutWindowRef.current = null;
      return { ok: true, open: false };
    }
    deliverToPopout(win, payload);
    return { ok: true, open: true };
  });
}
