require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {SettingsService} = require('../src/main/services/settingsService.ts');
function profile(t, text) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xile-profile-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  t.mock.method(console,'warn',()=>{});
  const file=path.join(dir,'settings.json');
  fs.writeFileSync(file,text);
  return {dir,file};
}
test('a failed profile read blocks migration writes until a successful restart', t=>{
  const text=JSON.stringify({priceHotkey:'Ctrl+E',fontSize:125});
  const {file,dir}=profile(t,text);
  const read=fs.readFileSync;
  const lock=t.mock.method(fs,'readFileSync',function(name,...rest){
    if(name===file) throw Object.assign(Error('busy'),{code:'EBUSY'});
    return read.call(this,name,...rest);
  });
  const startup=new SettingsService(dir);
  lock.mock.restore();
  assert.match(startup.warning, /could not be read safely/);
  startup.set('clipboardDelayMigratedV3',true);
  startup.setMany({fontSize:100});
  assert.equal(fs.readFileSync(file,'utf8'),text);
  const next=new SettingsService(dir);
  next.set('clipboardDelayMigratedV3',true);
  assert.equal(next.get('fontSize'),125);
  assert.equal(JSON.parse(fs.readFileSync(file)).priceHotkey,'Ctrl+E');
});
test('truncated preferences get a byte-for-byte backup before a fresh save',t=>{
  const text='{"hotkey":{"key":"Ctrl+Q"},';
  const {dir,file}=profile(t,text);
  const startup=new SettingsService(dir);
  startup.set('fontSize',110);
  assert.equal(JSON.parse(fs.readFileSync(file)).fontSize,110);
  const backups=fs.readdirSync(dir).filter(n=>n!=='settings.json');
  assert.equal(backups.length,1);
  assert.equal(fs.readFileSync(path.join(dir,backups[0]),'utf8'),text);
});
test('a failed backup leaves the malformed profile untouched', t => {
  const text = '{"priceHotkey":';
  const {dir, file} = profile(t, text);
  const copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', function(source, ...rest) {
    if (source === file) throw Object.assign(Error('busy'), {code:'EBUSY'});
    return copy.call(this, source, ...rest);
  });
  new SettingsService(dir).set('fontSize', 110);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
});

test('failed writes keep the prior file, warn once and report recovery after a successful save', t => {
  const {file,dir} = profile(t, '{"fontSize":110}');
  const settings = new SettingsService(dir);
  const warnings = [];
  const stop = settings.watchPersistence(message => warnings.push(message));
  t.mock.method(console, 'error', () => {});
  const lock = t.mock.method(fs, 'renameSync', () => { throw Error('file in use'); });
  settings.set('fontSize', 120);
  settings.set('priceHotkey', 'Ctrl+E');
  assert.equal(warnings.length, 2);
  assert.match(warnings[1], /in memory only/);
  assert.equal(JSON.parse(fs.readFileSync(file)).fontSize, 110);
  assert.equal(fs.existsSync(file + '.tmp'), false);
  lock.mock.restore();
  settings.set('fontSize', 130);
  assert.equal(warnings[2], '');
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {fontSize:130, priceHotkey:'Ctrl+E'});
  stop();
});
