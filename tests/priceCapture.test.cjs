require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { stripItemWarning } = require('../src/shared/gameText.ts');
const { PriceCapture } = require('../src/main/hotkeys/priceCapture.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');

const item = 'Item Class: Rings\r\nRarity: Unique\r\nThe Taming\r\nPrismatic Ring\r\n--------\r\nItem Level: 80';
const warning = 'You cannot use this item. Its stats will be ignored.\r\n--------\r\n';
function clipboard(text = item) {
  return {
    reads: 0,
    availableFormats: () => ['text/plain'],
    readText() { this.reads++; return text; }
  };
}
const focused = () => true;

test('price capture waits through a clear, busy writer and fresh text then reads once', async () => {
  const clip = clipboard(warning + item);
  let rev = 5, probes = 0;
  clip.availableFormats = () => {
    if (++probes === 1) throw Error('busy');
    if (probes === 2) return [];
    if (probes === 3) rev++;
    return ['text/plain;charset=utf-8'];
  };
  const text = await PriceCapture.start().waitForText(4, () => rev, clip, focused, 1000);
  assert.equal(clip.reads, 1);
  assert.equal(probes, 4);
  assert.equal(stripItemWarning(text), item);
  assert.equal((await planPriceCheck(text, 'poe2', 1)).card.base, 'Prismatic Ring');
  assert.equal(stripItemWarning('Other chat\n' + item), 'Other chat\n' + item);
});

test('only a new copy in the same game permits a read, even for identical items', async () => {
  const clip = clipboard();
  for (const [before, after, active] of [[1,1,true],[1,0,true],[0,1,true],[1,2,false]]) {
    assert.equal(await PriceCapture.start().waitForText(before, () => after, clip, () => active, 25), undefined);
  }
  assert.equal(clip.reads, 0);
  for (const n of [1,2]) assert.equal(await PriceCapture.start().waitForText(n, () => n+1, clip, focused, 500), item);
  assert.equal(clip.reads, 2);
});

test('a fresh press cancels a pending miss without interrupting Craft or overlapping synthetic keys', async () => {
  const craft = new AbortController();
  assert.equal(PriceCapture.start(craft), undefined);
  assert.equal(craft.signal.aborted, false);
  const first = PriceCapture.start();
  assert.equal(PriceCapture.start(first), undefined);
  const clip = clipboard();
  let rev = 11;
  const pending = first.waitForText(rev, () => rev, clip, focused, 500);
  const second = PriceCapture.start(first);
  assert.ok(second && first.signal.aborted);
  rev++;
  assert.equal(await second.waitForText(11, () => rev, clip, focused, 500), item);
  assert.equal(await pending, undefined);
  assert.equal(clip.reads, 1);
});
