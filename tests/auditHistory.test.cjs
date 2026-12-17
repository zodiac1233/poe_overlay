require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { mergeSales } = require('../src/shared/historySales.ts');
const handlers = {};
class Window extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { send() {} });
  static failures = 1;
  isDestroyed() { return !!this.gone; }
  destroy() { this.gone=true; this.emit('closed'); }
  focus() {}
  async loadURL() {
    await Promise.resolve();
    if (Window.failures-- > 0) {
      this.webContents.emit('did-fail-load', {}, -2, 'mock load failed', '', true);
      throw new Error('mock load failed');
    }
    this.webContents.emit('did-finish-load');
  }
}
const load = Module._load;
let cleanup, register;
try {
  Module._load = function(id, ...rest) {
    if (id === 'electron') return {
      BrowserWindow: Window,
      ipcMain: { handle(k,h){handlers[k]=h;},removeHandler(){} }
    };
    if (id.endsWith('/windowBounds.js')) return {popoutBounds:()=>({})};
    if (id.endsWith('/windowZManager.js')) return {trackOverlayWindow(){},bringToFront(){}};
    return load.call(this,id,...rest);
  };
  cleanup = require('../src/main/services/merchantHistoryCleanup.ts').MerchantHistoryCleanupService;
  register = require('../src/main/ipc/historyPopoutHandlers.ts').registerHistoryPopoutIpc;
} finally { Module._load = load; }
const sale = {item_id:'unique-id',time:1700000000,item:null,price:{amount:4,currency:'div'},note:'priced'};
const details = {item_id:'unique-id',date:'2023-11-14T22:13:20.000Z',item:{typeLine:'Ruby'}};
for (const [tag,rows] of [['price first',[sale,details]],['price last',[details,sale]]]) {
  test('refresh joins sale details and price, '+tag, () => {
    const entries = [];
    mergeSales(entries,rows);
    assert.equal(entries.length,1);
    assert.equal(entries[0].item.typeLine,'Ruby');
    assert.deepEqual(entries[0].price,sale.price);
    assert.equal(entries[0].note,sale.note);
  });
  test('disk cleanup preserves price, note and item, '+tag, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'xile-temp-history-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const f = path.join(dir,'merchant-history-poe2-Standard.json');
    const before=JSON.stringify({entries:rows,totals:{divine:4}});
    fs.writeFileSync(f,before);
    const preview = await cleanup.cleanupHistory(dir,'poe2-Standard',true);
    assert.equal(preview.removedCount,1);
    assert.equal(fs.readFileSync(f,'utf8'),before);
    const cleaned = await cleanup.cleanupHistory(dir,'poe2-Standard');
    assert.equal(cleaned.success,true);
    assert.equal(fs.readFileSync(cleaned.backupPath,'utf8'),before);
    const {entries, totals} = JSON.parse(fs.readFileSync(f,'utf8'));
    assert.equal(entries.length,1);
    assert.equal(entries[0].item.typeLine,'Ruby');
    assert.deepEqual(totals,{divine:4});
    assert.equal(entries[0].note,'priced');
  });
}
test('popout rejects a failed load and retry uses the newest pending payload', async () => {
  const ref={current:null};
  register({historyPopoutWindowRef:ref,overlayWindow:()=>null});
  const open=handlers['open-history-popout'];
  assert.equal((await open({},{})).ok,false);
  assert.equal(ref.current,null);
  const started=open({}, {items:[1]});
  const win=ref.current;
  const sends=[];
  win.webContents.send=(k,v)=>sends.push([k,v]);
  await handlers['send-history-to-popout']({}, {items:[2]});
  assert.equal((await started).ok,true);
  assert.deepEqual(sends,[['update-history-popout',{items:[2]}]]);
  win.destroy();
  assert.equal(ref.current,null);
});

test('a repeated refresh leaves the existing identity, price and note intact', () => {
  const original = {...details, ...sale, item: details.item};
  const entries = [original];
  const conflict = {...original,price:{amount:1,currency:'chaos'},note:'other'};
  const result = mergeSales(entries,[conflict]);
  assert.equal(result.newCount+result.replacedCount+result.backfilledCount,0);
  assert.equal(entries[0],original);
  assert.equal(original.price.amount,4);
  assert.equal(original.note,'priced');
});

test('later legacy price backfills exactly once across refreshes', () => {
  const entries = [];
  mergeSales(entries,[details]);
  const later = {...sale, price:undefined, amount:4,currency:'div'};
  const changed=mergeSales(entries,[later]);
  assert.equal(changed.backfilledCount,1);
  assert.equal(mergeSales(entries,[later]).backfilledCount,0);
  assert.equal(entries.length,1);
  assert.deepEqual(entries[0].price,sale.price);
  assert.equal(entries[0].item.typeLine,'Ruby');
});

test('a popout closed during load does not deliver to a replacement', async () => {
  const ref={current:null};
  register({historyPopoutWindowRef:ref,overlayWindow:()=>null});
  Window.failures=0;
  const open=handlers['open-history-popout'];
  const first=open({}, {items:[1]});
  ref.current.destroy();
  const second=open({}, {items:[2]});
  const sends=[];
  ref.current.webContents.send=(_,v)=>sends.push(v);
  assert.equal((await first).ok,false);
  assert.equal((await second).ok,true);
  assert.deepEqual(sends,[{items:[2]}]);
  ref.current.destroy();
});

test('cleanup reports an invalid file without modifying it or skipping the healthy league', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'xile-temp-history-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const broken = path.join(dir,'merchant-history-poe1-Standard.json');
  const healthy = path.join(dir,'merchant-history-poe2-Standard.json');
  fs.writeFileSync(broken,'{}');
  fs.writeFileSync(healthy,JSON.stringify({entries:[sale,details]}));
  const result = await cleanup.cleanupAllLeagues(dir);
  assert.equal(result.success,false);
  assert.equal(result.totalRemoved,1);
  assert.equal(fs.readFileSync(broken,'utf8'),'{}');
  assert.equal(JSON.parse(fs.readFileSync(healthy,'utf8')).entries.length,1);
});

test('two runs in the same second retain both original files', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xile-temp-history-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  t.mock.method(Date.prototype,'toISOString',()=> '2026-12-16T00:00:00.000Z');
  const file=path.join(dir,'merchant-history-poe2-Standard.json');
  const original=JSON.stringify({entries:[sale,details]});
  const next=JSON.stringify({entries:[details,sale]});
  fs.writeFileSync(file,original);
  const a=await cleanup.cleanupHistory(dir,'poe2-Standard');
  fs.writeFileSync(file,next);
  const b=await cleanup.cleanupHistory(dir,'poe2-Standard');
  assert.equal(fs.readFileSync(a.backupPath,'utf8'),original);
  assert.equal(fs.readFileSync(b.backupPath,'utf8'),next);
  assert.notEqual(a.backupPath,b.backupPath);
});
