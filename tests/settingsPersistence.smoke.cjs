// Run with Electron. Simulate an unavailable settings directory in a temp profile.
const {app, BrowserWindow, session} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {tmpdir} = require('node:os');
const {join,resolve} = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(),'xilehud-settings-'));
app.setPath('appData',dir);
app.setPath('userData',dir);
app.on('window-all-closed',()=>{});
app.on('quit',()=>fs.rmSync(dir,{force:true,recursive:true}));
const resources = process.env.XILEHUD_TEST_RESOURCES;
const root = resources ? join(resolve(resources),'app.asar') : resolve(__dirname,'..');
async function main() {
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}));
  const {SettingsService} = require(join(root,'dist/main/services/settingsService.js'));
  const {showSettingsSplash} = require(join(root,'dist/main/ui/settingsSplash.js'));
  const config = join(dir,'config');
  const settings = new SettingsService(config);
  settings.set('overlayVersion','poe2');
  fs.renameSync(config,config+'.original');
  fs.writeFileSync(config,'busy');
  settings.set('fontSize',120);
  let restarts=0;
  const closed = showSettingsSplash({settingsService:settings, overlayVersion:'poe2',
    currentHotkey:'Ctrl+Q',priceHotkey:'Ctrl+D', priceReady:true,
    getConfigDir:()=>config, onRequestOverlayRestart:()=>restarts++,
    checkUpdates:async()=>({available:false,message:'offline'})});
  const win = BrowserWindow.getAllWindows()[0];
  const js = code=>win.webContents.executeJavaScript(code);
  const visible = async expected=>{
    for(let i=0;i<150;i++){
      if(!win.webContents.isLoadingMainFrame() && await js("document.querySelector('#saveWarning')?.hidden")===!expected)return;
      await delay(30);
    }
    throw Error('Warning did not change');
  };
  await visible(true);
  assert.match(await js("document.querySelector('#saveWarning').textContent"),/in memory only/);
  const reply = await js(`new Promise(resolve=>{
    const ipc=require('electron').ipcRenderer;
    ipc.once('settings-overlay-version-saved',(_,result)=>resolve(result));
    ipc.send('settings-save-overlay-version','poe1');
  })`);
  assert.match(reply.error,/cancelled/);
  assert.equal(settings.get('overlayVersion'),'poe2');
  fs.unlinkSync(config);
  fs.renameSync(config+'.original',config);
  settings.set('fontSize',130);
  await visible(false);
  assert.deepEqual(JSON.parse(fs.readFileSync(join(config,'settings.json'))),{overlayVersion:'poe2',fontSize:130});
  assert.equal(restarts,0);
  win.close();
  await closed;
  console.log('PASS: persistent settings warning, blocked restart and recovery');
}
app.whenReady().then(main).then(()=>app.quit(),error=>{console.error(error);app.exit(1);});
