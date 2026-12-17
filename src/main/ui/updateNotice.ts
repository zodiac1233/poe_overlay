import { BrowserWindow, screen } from 'electron';

// Windows can discard tray balloons. Show the installed version once the
// updated app is ready, without making its main window visible or active.
export function showUpdateNotice(version: string, inTray: boolean): BrowserWindow {
    const area = screen.getPrimaryDisplay().workArea;
    const width = 318, height = 78, inset = 16;
    const title = 'XileHUD update complete';
    const win = new BrowserWindow({
        title, width, height,
        x: area.x + area.width - width - inset,
        y: area.y + area.height - height - inset,
        show: false, frame: false, focusable: false, skipTaskbar: true,
        alwaysOnTop: true, resizable: false, movable: false,
        backgroundColor: '#1d1e24',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    win.setIgnoreMouseEvents(true);
    const close = () => { if (!win.isDestroyed()) win.destroy(); };
    let timer = setTimeout(close, 10000); // Also dispose of a stalled renderer.
    win.once('closed', () => clearTimeout(timer));
    win.once('ready-to-show', () => {
        clearTimeout(timer);
        win.showInactive();
        timer = setTimeout(close, 4000);
    });
    const html = `<!doctype html><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
        <title>${title}</title>
        <style>
          body { margin:0; box-sizing:border-box; height:100vh; display:flex; align-items:center;
            gap:14px; padding:0 18px; border:1px solid #947549; border-left:4px solid #f4bf71;
            background:#1d1e24; color:#eeeae6; font:14px "Segoe UI",sans-serif; user-select:none }
          strong { font-size:16px; font-weight:600 }
          p { margin:4px 0 0; color:#c6c6cc }
        </style>
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="#f4bf71">
          <circle cx="16" cy="16" r="15"/><path d="M9 16l5 5 9-10" stroke-width="2.5"/>
        </svg>
        <div><strong>XileHUD updated to ${version.replace(/[^a-z0-9.+-]/gi, '')}</strong>
        <p>${inTray ? 'Running in the system tray.' : 'The update is complete.'}</p></div>`;
    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(close);
    return win;
}
