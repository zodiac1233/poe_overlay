// Related items in the exchange panel: names, artwork, recipes and tier order.
require('tsx/cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { exchangeFamily, exchangeFamilies } = require('../src/main/price/exchangeFamily.ts');
const { currencyId } = require('../src/shared/historyPrices.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');
const names = (game, name) => exchangeFamily(game, name)?.groups.map(g => g.items.map(i => i.name));
const recipe = (game, name) => exchangeFamily(game, name).groups.flatMap(g => g.items).find(i => i.name === name).converts;

test('every related item has a valid exchange name, one family per game and artwork that exists', () => {
  for (const game of ['poe1', 'poe2']) {
    const seen = new Map();
    for (const family of exchangeFamilies(game)) {
      const peers = family.groups.flatMap(g => g.items);
      assert.ok(peers.length > 1, family.title);
      assert.equal(family.unit, game === 'poe1' ? 'chaos' : 'exalted');
      for (const peer of peers) {
        const id = currencyId(peer.name);
        assert.ok(id, peer.name);
        // A splinter can only be the row's own family. The fragment lists reuse none.
        assert.ok(!seen.has(id), peer.name + ' is in both ' + seen.get(id) + ' and ' + family.title);
        seen.set(id, family.title);
        if (peer.converts && peer.converts.count === 3) assert.ok(peers.some(p => p.name === peer.converts.into), peer.name);
      }
      for (const { image } of [...peers, ...(family.extra ? [family.extra] : [])]) {
        if (image) assert.ok(fs.existsSync(join(__dirname, '..', 'bundled-images', image)), image);
      }
    }
  }
});

test('PoE 2 recipes stop where the bench does', () => {
  assert.deepEqual(names('poe2', 'Liquid Envy').map(l => l.length), [13, 13]);
  assert.deepEqual(recipe('poe2', 'Liquid Envy'), { count: 3, into: 'Liquid Disgust' });
  assert.equal(recipe('poe2', 'Concentrated Liquid Isolation'), undefined);
  assert.equal(recipe('poe2', 'Ancient Liquid Envy'), undefined);
  assert.equal(exchangeFamily('poe2', 'Liquid Envy').extra.name, 'Simulacrum Splinter');
  assert.deepEqual(names('poe2', 'Iron Rune'), [['Perfect Iron Rune', 'Greater Iron Rune', 'Iron Rune', 'Lesser Iron Rune']]);
  assert.deepEqual(recipe('poe2', 'Iron Rune'), { count: 3, into: 'Greater Iron Rune' });
  assert.equal(recipe('poe2', 'Greater Iron Rune'), undefined, 'no Greater to Perfect recipe');
  assert.equal(recipe('poe2', 'Greater Essence of Haste'), undefined);
  assert.equal(recipe('poe2', 'Greater Chaos Orb'), undefined);
  // Every 3 to 1 recipe on the bench except the 14 Waystone steps.
  const count = exchangeFamilies('poe2').flatMap(f => f.groups).flatMap(g => g.items).filter(i => i.converts?.count === 3).length;
  assert.equal(count, 32 + 38 + 9);
});

test('PoE 1 lists follow the current league', () => {
  const threads = exchangeFamily('poe1', 'Legion Thread');
  assert.equal(threads.groups[0].items.length, 10);
  assert.equal(threads.byPrice, true);
  assert.equal(exchangeFamily('poe1', 'Frayed Thread'), undefined);
  for (const family of exchangeFamilies('poe1')) {
    assert.ok(!family.groups.some(g => g.items.some(i => /Scarab/.test(i.name))));
  }
  assert.equal(exchangeFamily('poe1', 'Ambush Scarab'), undefined);
  assert.deepEqual(recipe('poe1', 'Clear Oil'), { count: 3, into: 'Sepia Oil' });
  assert.equal(recipe('poe1', 'Golden Oil'), undefined);
  assert.equal(recipe('poe1', 'Prismatic Oil'), undefined);
  assert.equal(names('poe1', 'Deafening Essence of Woe')[0].length, 7);
  assert.deepEqual(names('poe1', 'Deafening Essence of Scorn')[0], ['Deafening Essence of Scorn', 'Shrieking Essence of Scorn', 'Screaming Essence of Scorn']);
  assert.equal(exchangeFamily('poe1', 'Liquid Envy'), undefined, 'games stay separate');
  assert.equal(exchangeFamily('poe2', 'Golden Oil'), undefined);
});

test('a copied stack carries its related items', async () => {
  const copy = (name, cls = 'Stackable Currency') => `Item Class: ${cls}\nRarity: Currency\n${name}\n--------\nStack Size: 3/10`;
  const envy = (await planPriceCheck(copy('Liquid Envy'), 'poe2', 1, async () => [])).card;
  assert.equal(envy.stackSize, 3);
  assert.equal(envy.family.title, 'Liquid Emotions');
  const thread = (await planPriceCheck(copy('Legion Thread', 'Threads'), 'poe1', 1, async () => [])).card;
  assert.equal(thread.stackSize, 3);
  assert.equal(thread.family.title, 'Threads');
  const plain = (await planPriceCheck(copy('Scroll of Wisdom'), 'poe2', 1, async () => [])).card;
  assert.equal(plain.family, undefined);
});

test('PoE 1 prices follow the pair that trades, not a stray Divine sale', () => {
  const { watchSnapshot } = require('../src/main/services/poeWatch.ts');
  const hour = 24 * 20000 + 5;
  const at = (hour - 1) * 3600;
  const quote = (value, volume, days, extra) => ({ value, volume, timestamp: at, lastTradeAt: at, lowConfidence: false,
    history7D: days.map(([meanPrice, volume]) => ({ date: new Date(19999 * 86400000).toISOString().slice(0, 10), meanPrice, volume })), ...extra });
  const [, , azure, mirror] = watchSnapshot([
    { id: 1, name: 'Divine Orb', chaos: quote(200, 500, [[200, 9000]]) },
    { id: 2, name: 'Sepia Oil', chaos: quote(0.06, 10, [[0.06, 100]]) },
    { id: 3, name: 'Azure Oil', chaos: quote(0.4, 300, [[0.4, 300]]), divine: quote(1, 1, [[1, 1]], { lowConfidence: true }) },
    { id: 4, name: 'Mirror of Kalandra', chaos: quote(150000, 1, [[150000, 1]], { lowConfidence: true }), divine: quote(1300, 9, [[1300, 40]]) }
  ], hour);
  assert.deepEqual(Object.values(azure.hourly), [0.4 / 200]);
  assert.deepEqual(Object.values(azure.daily), [0.4 / 200]);
  assert.deepEqual(Object.values(mirror.hourly), [1300]);
  assert.deepEqual(Object.values(mirror.daily), [1300]);
});
