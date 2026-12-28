// The total without runes and enchants must count every affix on the item.
require('tsx/cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { buildRequest } = require('../src/main/price/query.ts');
const { compareListings } = require('../src/main/price/compare.ts');
const { propertyRange } = require('../src/shared/priceStats.ts');

const chest = ['Item Class: Body Armours\nRarity: Rare\nBrimstone Skin\nWarlord Cuirass',
  'Quality: +20% (augmented)\nArmour: 2039 (augmented)', 'Requires: Level 80, 121 Str', 'Sockets: S S ', 'Item Level: 82',
  '18% increased Armour, Evasion and Energy Shield (rune)\n+18% to Cold Resistance (rune)',
  '{ Implicit Modifier — Armour, Elemental }\n+21(15-25)% of Armour also applies to Elemental Damage',
  `{ Prefix Modifier "Unmoving" (Tier: 2) — Armour }
+273(249-277) to Armour
{ Prefix Modifier "Impenetrable" (Tier: 1) — Armour }
103(101-110)% increased Armour
{ Desecrated Prefix Modifier "Rapturous" (Tier: 2) — Life }
+211(200-224) to maximum Life
{ Fractured Suffix Modifier "of Quenching" (Tier: 2) — Elemental, Fire, Ailment }
53(51-55)% reduced Ignite Duration on you
{ Suffix Modifier "of Tzteosh" (Tier: 1) — Elemental, Fire, Resistance }
+42(41-45)% to Fire Resistance
{ Crafted Suffix Modifier "of the Polar Bear" (Tier: 3) — Elemental, Cold, Resistance }
+31(31-35)% to Cold Resistance`, 'Fractured Item'].join('\n--------\n');
const value = (plan, key) => plan.card.filters.find(f => f.key === key)?.value;
const select = (...filters) => ({ revision: 1, league: 'Standard', status: 'securable', filters });

test('crafted resistance counts without the rune, in the value, tiers and listings', async () => {
  const plan = await planPriceCheck(chest, 'poe2', 1, async () => []);
  assert.equal(value(plan, 'total-res'), 91);
  assert.equal(value(plan, 'native-res'), 73);
  assert.equal(plan.card.filters.find(f => f.key === 'native-res').propertyTiers.length, 2);
  // Changing the crafted roll in the picker changes this total too.
  const group = plan.card.propertyRolls.groups.find(g => g.current.some(l => /Cold Resistance/.test(l)));
  assert.ok(group.keys.includes('native-res'));
  assert.deepEqual(propertyRange(plan.card, 'native-res', new Map([[group, null]])), { min: 42, max: 42 });

  const filters = [{ key: 'native-res', min: 70 }];
  const [row] = compareListings(plan, filters, [{ title: 'x', base: 'Warlord Cuirass', rarity: 'Rare', price: { amount: 1, currency: 'divine' }, details: [
    { text: '+18% to Cold Resistance', source: 'rune' }, { text: '+5% to Fire Resistance', source: 'enchant' },
    { text: '+42% to Fire Resistance', source: 'explicit' }, { text: '+20% to Cold Resistance', source: 'crafted' },
    { text: '+10% to Lightning Resistance', source: 'fractured' }, { text: '+3% to Lightning Resistance', source: 'desecrated' }] }]);
  assert.equal(row.comparisons[0].amount, 75);
  // PoE 2's explicit ID already finds crafted rolls. Never count one twice.
  const { filters: ids } = buildRequest(plan, select(...filters)).body.query.stats.find(s => s.type === 'weight');
  assert.ok(ids.every(f => /^(explicit|implicit)\./.test(f.id)));
});

test('each affix origin counts, and a lone crafted roll still offers the total', async () => {
  for (const game of ['poe1', 'poe2']) for (const source of ['crafted', 'fractured', ...(game === 'poe2' ? ['desecrated'] : [])]) {
    const plan = await planPriceCheck('Item Class: Rings\nRarity: Rare\nMind Eye\nRuby Ring\n--------\nItem Level: 80\n--------\n+31% to Cold Resistance (' + source + ')', game, 1);
    assert.equal(value(plan, 'native-res'), 31, game + ' ' + source);
  }
  const rune = await planPriceCheck('Item Class: Boots\nRarity: Rare\nDusk Step\nApostle Leggings\n--------\nItem Level: 80\n--------\n+18% to Cold Resistance (rune)', 'poe2', 1);
  assert.equal(value(rune, 'native-res'), undefined);
});

test('PoE 1 searches crafted and fractured resistances under their own IDs', async () => {
  const plan = await planPriceCheck('Item Class: Rings\nRarity: Rare\nMind Eye\nRuby Ring\n--------\nItem Level: 80\n--------\n+31% to Cold Resistance (crafted)', 'poe1', 1);
  const { filters } = buildRequest(plan, select({ key: 'native-res', min: 30 })).body.query.stats.find(s => s.type === 'weight');
  const weights = Object.fromEntries(filters.map(f => [f.id, f.value.weight]));
  for (const source of ['explicit', 'implicit', 'fractured', 'crafted']) {
    assert.equal(weights[source + '.stat_4220027924'], 1);
    assert.equal(weights[source + '.stat_2901986750'], 3);
  }
  assert.ok(!Object.keys(weights).some(id => /^(enchant|rune)\./.test(id)));
});
