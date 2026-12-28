require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { MerchantHistoryStore } = require('../src/main/services/merchantHistoryStore.ts');
const { deleteHistoryEntry, historyState, pendingHistoryDelete } = require('../src/renderer/overlay/history/historyData.ts');

test('unreadable sales survive refresh, other leagues save, and reloading a repaired file allows writes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-history-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const files = new MerchantHistoryStore();
  const file = path.join(dir, 'first.json');
  const other = path.join(dir, 'second.json');
  const saved = { entries: [{ amount: 4 }], totals: {chaos: 4}, lastSync: 111, lastFetchAt: 222 };
  for (const damaged of ['{"entries":[', '{"entries":{}}', 'null']) {
    fs.writeFileSync(file, damaged);
    assert.equal(files.load(file, 'Standard').error, 'read_failed');
    assert.equal(files.save(file, 'Standard', saved).ok, false);
    assert.equal(fs.readFileSync(file, 'utf8'), damaged);
    assert.ok(files.save(other, 'Hardcore', saved).ok);
    assert.deepEqual(files.load(other, 'Hardcore').entries, saved.entries);
  }
  fs.writeFileSync(file, '{"entries":[]}');
  assert.deepEqual(files.load(file, 'Standard').entries, []);
  assert.ok(files.save(file, 'Standard', saved).ok);
  assert.equal(files.save(file, 'Standard', {}).ok, false);
  assert.equal(files.load(file, 'Standard').lastFetchAt, 222);
});

test('failed history deletes leave sales, totals and timestamp untouched', async t => {
  t.after(() => { delete global.window; });
  const entry = {price:{amount:1, currency:'divine'}};
  const store = {entries:[entry], totals:{divine:1}, lastSync:100};
  historyState.store = store;
  historyState.items = [entry];
  for (const historySave of [async () => ({ok:false}), async () => {throw Error('busy');}, undefined]) {
    global.window = {electronAPI:{historySave}};
    assert.equal(await deleteHistoryEntry(0), false);
    assert.equal(store.entries[0], entry);
    assert.equal(store.totals.divine, 1);
    assert.equal(store.lastSync, 100);
  }
});

test('deletion uses the filtered entry identity and commits once to the original league', async t => {
  t.after(() => { delete global.window; });
  const first = {time: 12, currency: 'chaos', amount: 2};
  const second = {...first};
  const store = {entries:[first, second], totals:{chaos:4}, lastSync:100};
  historyState.store = store;
  historyState.items = [second];
  let complete;
  global.window = {electronAPI:{historySave: next => new Promise(resolve => {
    assert.equal(next.entries.length, 1);
    assert.equal(next.entries[0], first);
    complete = resolve;
  })}};
  const deletion = deleteHistoryEntry(0);
  assert.equal(store.entries.length, 2);
  assert.equal(await deleteHistoryEntry(0), false);
  assert.equal(pendingHistoryDelete(store), deletion);
  historyState.store = {entries:[], totals:{}, lastSync:0};
  complete({ok:true});
  assert.equal(await deletion, true);
  assert.equal(store.entries.length, 1);
  assert.equal(store.entries[0], first);
  assert.equal(store.totals.chaos, 2);
  assert.equal(historyState.store.entries.length, 0);
  assert.equal(pendingHistoryDelete(store), undefined);
});

test('startup keeps healthy snapshots separate from cleanup copies, broken files and similarly named leagues',async t=>{
  const {backupMerchantHistories,getBackupStats} = require('../src/main/services/merchantHistoryBackup.ts');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xile-backup-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const prefix='merchant-history-poe2-Standard';
  const backups=path.join(dir,'merchant-history-backups');
  fs.mkdirSync(backups);
  const good=JSON.stringify({entries:[{id:1}]});
  for(const suffix of ['', '-Extra']) fs.writeFileSync(path.join(backups,prefix+suffix+'-2026-01-01_00-00-00-000Z.json'),good);
  fs.writeFileSync(path.join(dir,prefix+'-backup-2026-11-01T01-01-01.json'),good);
  const live=path.join(dir,prefix+'.json');
  for (const bad of ['{"entries":[','{}']) {
    fs.writeFileSync(live,bad);
    const result=await backupMerchantHistories(dir,1);
    assert.equal(result.totalBackups,0);
    assert.equal(result.success,false);
    assert.equal(fs.readdirSync(backups).length,2);
  }
  fs.writeFileSync(live,good);
  const unchanged=await backupMerchantHistories(dir,1);
  assert.equal(unchanged.success,true);
  assert.equal(unchanged.totalBackups,0);
  assert.equal(unchanged.cleanedOldBackups,0);
  fs.writeFileSync(live,JSON.stringify({entries:[{id:2}]}));
  const saved=await backupMerchantHistories(dir,1);
  assert.equal(saved.totalBackups,1);
  assert.equal(saved.cleanedOldBackups,1);
  for(const league of ['Standard','Standard-Extra']) assert.equal(getBackupStats(dir,'poe2',league).count,1);
});

test('a deleted sale stays deleted when Trade returns it again, also after a restart', async t => {
  const { mergeSales } = require('../src/shared/historySales.ts');
  t.after(() => { delete global.window; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-history-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = new MerchantHistoryStore(), file = path.join(dir, 'a.json');
  const sale = (id, time) => ({ item_id: id, time, price: { amount: 1, currency: 'divine' }, item: { name: 'Ring' } });
  const rows = [sale('a', '2026-12-20T10:00:00Z'), sale('b', '2026-12-20T11:00:00Z')];
  const store = { entries: [], totals: {}, lastSync: 1 };
  mergeSales(store.entries, rows);
  Object.assign(historyState, { store, items: store.entries.slice(), league: 'Standard' });
  global.window = { electronAPI: { historySave: async (next, league) => files.save(file, league, next) } };
  assert.equal(await deleteHistoryEntry(0), true);
  for (const from of [store, files.load(file, 'Standard')]) {
    assert.equal(mergeSales(from.entries, rows, from.deleted).newCount, 0);
    assert.deepEqual(from.entries.map(e => e.item_id), ['b']);
  }
  // The same item sold again later is a different sale.
  assert.equal(mergeSales(store.entries, [sale('a', '2026-12-21T10:00:00Z')], store.deleted).newCount, 1);
});
