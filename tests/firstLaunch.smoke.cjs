// Exercise both real setup prompts and the first guide in a fresh, offline profile.
const {app, dialog, globalShortcut, session, BrowserWindow} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(),'xilehud-first-'));
app.setPath('appData',dir);
app.setPath('userData',dir);
app.commandLine.appendSwitch('disable-background-networking');
app.once('ready', () => session.defaultSession.webRequest.onBeforeRequest(
  {urls:['http://*/*','https://*/*']}, (_,cb)=>cb({cancel:true})));
global.fetch = async () => { throw Error('offline'); };
globalShortcut.register = () => false;
dialog.showMessageBox = async () => ({response:1});
dialog.showErrorBox = (...args) => {console.error(...args);app.exit(1);};
let finished = false;
app.on('before-quit', () => { if (!finished) app.exit(1); });
app.on('quit', () => fs.rmSync(dir,{force:true,recursive:true}));
async function find(selector) {
  for(let i = 0; i<300; i++){
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isLoadingMainFrame()) continue;
      if (await win.webContents.executeJavaScript('!!document.querySelector('+JSON.stringify(selector)+')').catch(()=>false)) return win;
    }
    await delay(50);
  }
  throw Error('Waiting for '+selector);
}
async function main() {
  await app.whenReady();
  const prompt = await find('[data-version="poe2"]');
  await prompt.webContents.executeJavaScript('setTimeout(()=>document.querySelector(\'[data-version="poe2"]\').click(), 10);true');
  const features = await find('#feat-modifiers');
  await features.webContents.executeJavaScript(`
    for(const id of ['modifiers','crafting','character','items','merchant','tools-regex'])
      document.getElementById('feat-'+id).checked=false;
    document.getElementById('feat-tools').checked=true;
    document.getElementById('feat-tools-poe2-leveling').checked=true;
    setTimeout(()=>document.querySelector('.btn-primary').click(), 10);true`);
  const guide = await find('.leveling-group');
  const profile = JSON.parse(fs.readFileSync(join(dir,'XileHUD','config','settings.json')));
  assert.equal(profile.overlayVersion,'poe2');
  assert.equal(profile.enabledFeatures.tools.subcategories.poe2Leveling,true);
  assert.equal(require('../dist/main/hotkeys/uiohook-trigger.js').isUiohookActive(),false);
  assert.equal(BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().endsWith('/overlay.html')),false);
  await guide.webContents.executeJavaScript("require('electron').ipcRenderer.invoke('get-bundled-image-path','missing.png')");
  console.log('PASS: fresh version choice, feature selection, leveling-only guide, image IPC and idle keyboard.');
  finished = true;
  app.quit();
}
require('../dist/main/main.js');
main().catch(error=>{console.error(error);app.exit(1);});
