// Offline Electron startup with the same arguments the Windows installers pass.
const { app, BrowserWindow, globalShortcut, session, dialog, screen } = require('electron');
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const guide = process.argv.includes('guide');
const background = process.argv.includes('--xilehud-update-tray');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-resume-'));
app.setPath('appData', dir);
app.setPath('userData', dir);
const config = join(dir, 'XileHUD', 'config');
fs.mkdirSync(config, { recursive: true });
const features = structuredClone(require('../dist/main/features/featureTypes.js').DEFAULT_FEATURES);
features.modifiers = !guide;
features.merchant = features.crafting.enabled = features.items.enabled = features.character.enabled = false;
features.tools.enabled = features.tools.subcategories.poe2Leveling = true;
features.tools.subcategories.regex = false;
fs.writeFileSync(join(config, 'settings.json'), JSON.stringify({ overlayVersion:'poe2', enabledFeatures:features }));
app.once('ready', () => session.defaultSession.webRequest.onBeforeRequest(
  {urls:['http://*/*','https://*/*']}, (_,cb)=>cb({cancel:true})));
global.fetch = async () => { throw Error('offline'); };
globalShortcut.register = () => false;
dialog.showErrorBox = (...args) => { console.error(...args); app.exit(1); };
const shown = new Set();
let noticeShows = 0;
app.on('browser-window-created', (_, win) => {
  if (win.isVisible()) shown.add(win);
  win.on('show', () => {
    shown.add(win);
    if (win.getTitle() === 'XileHUD update complete') noticeShows++;
  });
});
let finished = false;
app.on('before-quit', () => { if (!finished) app.exit(1); });
app.on('quit', () => fs.rmSync(dir, {recursive:true,force:true}));
async function check() {
  const hud = global.__overlayAppInstance;
  for (let i=0; i<200 && !hud.updateNotice?.isVisible(); i++) await delay(50);
  assert.equal(hud.levelingOnlyMode, guide);
  const notice = hud.updateNotice;
  assert.ok(notice?.isVisible(), 'the actual update notice is on screen');
  assert.equal(notice.isFocused(), false);
  const bounds = notice.getBounds();
  const area = screen.getPrimaryDisplay().workArea;
  assert.equal(bounds.x + bounds.width, area.x + area.width - 16);
  assert.equal(bounds.y + bounds.height, area.y + area.height - 16);
  const text = await notice.webContents.executeJavaScript('document.body.innerText');
  assert.ok(text.includes(require('../package.json').version));
  assert.equal(text.includes('system tray'), background);
  if (process.env.PRICE_CAPTURE) {
    const image = await notice.capturePage();
    fs.writeFileSync(join(process.env.PRICE_CAPTURE, background ? 'tray.png' : 'updated.png'), image.toPNG());
  }
  await delay(3000);
  assert.ok(notice.isVisible(), 'notice stays on screen long enough to read');
  for (let i=0; i<60 && !notice.isDestroyed(); i++) await delay(50);
  assert.ok(notice.isDestroyed(), 'notice dismisses itself');
  if (background) {
    assert.deepEqual([...shown], [notice], 'no splash, guide or overlay during background restart');
    hud.tray.emit('double-click');
  }
  for (let i=0; i<100 && !BrowserWindow.getAllWindows().some(w=>w.isVisible()); i++) await delay(50);
  const win = guide ? hud.levelingWindow.window : hud.overlayWindow;
  assert.ok(win?.isVisible(), 'the normal view is accessible after the update');
  assert.equal(noticeShows, 1);
  console.log('PASS update restart', guide ? 'guide' : 'overlay', background ? 'tray' : 'visible');
  finished = true;
  app.quit();
}
require('../dist/main/main.js');
app.whenReady().then(check).catch(error => { console.error(error); app.exit(1); });
