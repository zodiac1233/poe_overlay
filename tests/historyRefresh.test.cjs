require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeSales, saleKey } = require('../src/shared/historySales.ts');
const { HistoryAutoRefresh } = require('../src/renderer/overlay/history/autoRefresh.ts');
const { confirmManualRefresh } = require('../src/renderer/overlay/history/refreshButton.ts');

const time = 1700000000;
const date = new Date(time * 1000).toISOString();
const item = { id: 'example', typeLine: 'Ruby' };
const price = { amount: 4, currency: 'divine' };

test('repeated sale within one response and across date formats counts once', () => {
  const entries = [];
  const sale = {time, item, price};
  assert.equal(mergeSales(entries, [sale, sale]).newCount, 1);
  assert.equal(mergeSales(entries, [{date, itemId: item.id, item, price}]).newCount, 0);
  assert.equal(saleKey({listedAt: date, data: {item}}), saleKey({item_id:item.id, ts:time*1000}));
  assert.equal(entries.length, 1);
  assert.equal(mergeSales(entries, [{...sale, time:time+1}, {...sale, item:{...item,id:'another'}}]).newCount, 2);
});

test('a later complete item fills a placeholder without losing price or note', () => {
  const entries = [];
  const placeholder = {item_id:item.id, item:null, time, price, note:'saved'};
  const counts = mergeSales(entries, [placeholder, {date, data:{item}}, placeholder]);
  assert.equal(counts.newCount, 1);
  assert.equal(counts.replacedCount, 1);
  assert.equal(entries[0].item, item);
  assert.equal(entries[0].price, price);
  assert.equal(entries[0].note, 'saved');
  assert.equal(entries.length, 1);
});

test('ID-less sales preserve multiplicity, different prices and unpriced entries on refresh', () => {
  const entries = [];
  const sale = {time, item: {typeLine:'Ruby'}, price};
  const rows = [sale, sale, {...sale, price:{...price, amount:3}}, {time, item:null}];
  assert.equal(mergeSales(entries, rows).newCount, 4);
  assert.equal(mergeSales(entries, rows).newCount, 0);
  assert.equal(mergeSales(entries, [sale, ...rows]).newCount, 1);
  assert.equal(entries.length, 5);
  assert.equal(saleKey(sale), undefined);
});

test('closing manual refresh by click or Escape always releases the document handler', async t => {
  const handlers = new Set();
  const clicks = {};
  global.document = {
    body: { appendChild() {} },
    createElement: () => ({
      style:{}, appendChild() {}, remove() {},
      querySelector: id => ({addEventListener: (_, fn) => { clicks[id] = fn; }})
    }),
    addEventListener: (_, fn) => handlers.add(fn),
    removeEventListener: (_, fn) => handlers.delete(fn),
  };
  t.after(() => { delete global.document; });
  for (const id of ['#cancelRefresh', '#confirmRefresh', 'Escape']) {
    const result = confirmManualRefresh();
    assert.equal(handlers.size, 1);
    if (id === 'Escape') for (const fn of handlers) fn({key:id});
    else clicks[id]();
    assert.equal(await result, id === '#confirmRefresh');
    assert.equal(handlers.size, 0);
  }
});

test('manual refresh schedules one full interval and preserves stricter limits and disabled state', t => {
  const timers = new Map();
  t.mock.method(global, 'setTimeout', (fn, ms) => {timers.set(fn, ms);return fn;});
  t.mock.method(global, 'clearTimeout', fn => timers.delete(fn));
  t.mock.method(Date, 'now', () => 1000);
  const loop = new HistoryAutoRefresh();
  let blockedUntil = 0;
  loop.configure(true, 30);
  loop.startAutoRefresh(async () => {}, () => blockedUntil);
  assert.deepEqual([...timers.values()], [3000]);
  loop.reschedule();
  assert.deepEqual([...timers.values()], [1800000]);
  blockedUntil = 3601000;
  loop.reschedule();
  assert.deepEqual([...timers.values()], [3600000]);
  loop.configure(false, 30);
  loop.reschedule();
  assert.equal(timers.size, 0);
});
