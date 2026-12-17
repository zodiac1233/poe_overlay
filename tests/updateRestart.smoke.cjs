// Offline Electron startup with the same arguments the Windows installers pass.
const { app, BrowserWindow, globalShortcut, session, dialog, Tray } = require('electron');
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
const messages = [];
Tray.prototype.displayBalloon = options => messages.push(options);
let shown = 0;
app.on('browser-window-created', (_, win) => {
  if (win.isVisible()) shown++;
  win.on('show', () => shown++);
});
let finished = false;
app.on('before-quit', () => { if (!finished) app.exit(1); });
app.on('quit', () => fs.rmSync(dir, {recursive:true,force:true}));
async function check() {
  for (let i=0; i<200 && !messages.length; i++) await delay(50);
  const hud = global.__overlayAppInstance;
  assert.equal(hud.levelingOnlyMode, guide);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].title.includes(require('../package.json').version));
  assert.equal(messages[0].noSound, true);
  if (background) {
    assert.equal(shown, 0, 'no splash, guide or overlay during background restart');
    assert.match(messages[0].content, /tray/);
    hud.tray.emit('double-click');
  }
  for (let i=0; i<100 && !BrowserWindow.getAllWindows().some(w=>w.isVisible()); i++) await delay(50);
  const win = guide ? hud.levelingWindow.window : hud.overlayWindow;
  assert.ok(win?.isVisible(), 'the normal view is accessible after the update');
  assert.equal(messages.length, 1);
  console.log('PASS update restart', guide ? 'guide' : 'overlay', background ? 'tray' : 'visible');
  finished = true;
  app.quit();
}
require('../dist/main/main.js');
app.whenReady().then(check).catch(error => { console.error(error); app.exit(1); });
