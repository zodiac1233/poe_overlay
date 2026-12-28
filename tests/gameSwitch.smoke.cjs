// Switch games in the real app. The restart question must belong to a window that stays open.
// Args: the game to start in, and "closed" to hide the main window first.
const { app, BrowserWindow, globalShortcut, session, dialog } = require('electron');
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const from = process.argv.includes('poe1') ? 'poe1' : 'poe2';
const to = from === 'poe1' ? 'poe2' : 'poe1';
const hidden = process.argv.includes('closed');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-switch-'));
app.setPath('appData', dir);
app.setPath('userData', dir);
const config = join(dir, 'XileHUD', 'config');
fs.mkdirSync(config, { recursive: true });
const profile = join(config, 'settings.json');
fs.writeFileSync(profile, JSON.stringify({ overlayVersion: from, seenFeatureSplash: true,
  featureSplashSeen: { poe1: true, poe2: true }, enabledFeatures: require('../dist/main/features/featureTypes.js').DEFAULT_FEATURES }));
app.once('ready', () => session.defaultSession.webRequest.onBeforeRequest(
  { urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true })));
global.fetch = async () => { throw Error('offline'); };
globalShortcut.register = () => false;
dialog.showErrorBox = (...args) => { console.error(...args); app.exit(1); };

const questions = [];
let answer = 1; // Later
dialog.showMessageBox = async (...args) => {
  const owner = args.length > 1 ? args[0] : undefined;
  const question = { message: args.at(-1).message, owner, orphaned: false };
  questions.push(question);
  owner?.once('closed', () => { question.orphaned = true; });
  await delay(400);
  return { response: answer };
};
let relaunched = 0, finished = false;
app.relaunch = () => { relaunched++; };
app.on('before-quit', () => { if (!relaunched) app.exit(1); });
app.on('will-quit', () => { finished = true; });
app.on('quit', () => {
  fs.rmSync(dir, { recursive: true, force: true });
  if (finished) console.log('PASS game switch', from, 'to', to, hidden ? 'main window closed' : 'main window open');
});

async function until(check, message) {
  for (let i = 0; i < 200; i++) { const value = await check(); if (value) return value; await delay(50); }
  assert.fail(message);
}
async function switchGame(hud) {
  const before = new Set(BrowserWindow.getAllWindows());
  const count = questions.length;
  void hud.openSettings();
  const win = await until(() => BrowserWindow.getAllWindows().find(w => !before.has(w) && w.isVisible()), 'settings opens');
  await until(() => win.webContents.executeJavaScript("document.readyState === 'complete'"), 'settings loads');
  await win.webContents.executeJavaScript(`document.querySelector('[data-overlay-version=${to}]').click();
    document.getElementById('saveOverlayVersionBtn').click()`);
  await until(() => questions.length > count, 'the restart question is asked');
  const question = questions.at(-1);
  assert.equal(question.message, 'Overlay version changed');
  assert.ok(win.isDestroyed(), 'settings is gone before the question');
  if (!hidden) assert.equal(question.owner, hud.overlayWindow, 'the question sits in front of the main window');
  await delay(300);
  assert.equal(question.orphaned, false, 'its owner stays open');
  assert.equal(JSON.parse(fs.readFileSync(profile)).overlayVersion, to);
}

require('../dist/main/main.js');
app.whenReady().then(async () => {
  const hud = global.__overlayAppInstance;
  await until(() => hud.overlayWindow?.isVisible(), 'the overlay opens');
  assert.equal(hud.overlayVersion, from);
  if (hidden) { hud.hideOverlay(); await until(() => !hud.overlayWindow.isVisible(), 'the overlay hides'); }
  await switchGame(hud);
  await delay(400);
  assert.equal(relaunched, 0, 'Later keeps running');
  assert.equal(questions.length, 1);
  // Choosing the game again after Later must still offer the restart.
  answer = 0;
  await switchGame(hud);
  await until(() => relaunched === 1, 'Restart relaunches');
  setTimeout(() => { console.error('the app did not quit'); app.exit(1); }, 3000).unref();
}).catch(error => { console.error(error); app.exit(1); });
