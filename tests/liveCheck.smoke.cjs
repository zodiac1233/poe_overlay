// Electron smoke test: the live search check window loads, its bridge works,
// and starting without a search explains what to do. No network needed.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-live-check-'));
app.setPath('userData', userData);
app.on('window-all-closed', () => {}); // Report before quitting.
const { openLiveCheck, liveCheckRequestHeaders } = require('../dist/main/live/liveCheck.js');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  try {
    openLiveCheck('poe2');
    const win = BrowserWindow.getAllWindows()[0];
    assert.ok(win, 'control window opened');
    if (win.webContents.isLoading()) await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    const js = code => win.webContents.executeJavaScript(code);
    assert.equal(await js('typeof window.liveCheck'), 'object');
    assert.equal(win.getTitle(), 'XileHUD live search check (test build)');
    await wait(300);
    const logFile = await js("document.getElementById('logFile').textContent");
    assert.ok(logFile.startsWith(path.join(userData, 'live-check')), 'log path shown: ' + logFile);
    await js("document.getElementById('ownStart').click()");
    await wait(500);
    const status = await js("document.getElementById('ownStatus').textContent");
    assert.match(status, /Paste a trade search link/);
    await js("document.getElementById('link').value = 'https://example.com/nope'; document.getElementById('ownStart').click()");
    await wait(500);
    assert.match(await js("document.getElementById('ownStatus').textContent"), /not a trade search link/);
    assert.equal(liveCheckRequestHeaders({ url: 'wss://www.pathofexile.com/api/trade2/live/poe2/x/y', webContentsId: 999999, requestHeaders: {} }), undefined);
    await js("document.getElementById('note').value = 'smoke note'; document.getElementById('saveNote').click()");
    await wait(300);
    const text = fs.readFileSync(logFile, 'utf8');
    assert.match(text, / start /);
    assert.match(text, /user-note .*smoke note/);
    win.close();
    await wait(200);
    console.log('live check smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('live check smoke: FAIL', error);
    app.exit(1);
  }
});
