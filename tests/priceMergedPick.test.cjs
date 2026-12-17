require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { elementalResistance, propertyRange } = require('../src/shared/priceStats.ts');
const { autoPick } = require('../src/main/price/pick.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { compareListings } = require('../src/main/price/compare.ts');
const { listingRow } = require('../src/main/price/market.ts');

const copy = (cls, rarity, name, ...blocks) =>
  [`Item Class: ${cls}\nRarity: ${rarity}\n${name}`, ...blocks].join('\n--------\n');

const hit = item => ({
  item: { name: 'Listed Ring', baseType: 'Iron Ring', ilvl: 80, ...item },
  listing: { price: { currency: 'chaos', amount: 10 }, indexed: '2026-08-01T02:01:20Z', account: { name: 'Seller' } }
});

function card(filters) {
  return {
    revision: 1, itemClass: 'Rings', name: 'Test Ring', base: 'Iron Ring', rarity: 'Rare',
    corrupted: false, mirrored: false, sanctified: false, unidentified: false, canRelaxBase: true,
    filters: filters.map((f, i) => ({ key: f.key ?? 'm-' + i, source: 'explicit', ...f }))
  };
}

test('elementalResistance counts only the elemental half of elemental-and-chaos rolls', () => {
  assert.equal(elementalResistance('+35% to Fire Resistance'), 35);
  assert.equal(elementalResistance('+30% to Cold Resistance'), 30);
  assert.equal(elementalResistance('+25% to Lightning Resistance'), 25);
  assert.equal(elementalResistance('+14% to Fire and Cold Resistances'), 28);
  assert.equal(elementalResistance('+12% to Cold and Lightning Resistances'), 24);
  assert.equal(elementalResistance('+15% to Fire and Lightning Resistances'), 30);
  assert.equal(elementalResistance('+10% to all Elemental Resistances'), 30);
  assert.equal(elementalResistance('+16% to Fire and Chaos Resistances'), 16);
  assert.equal(elementalResistance('+15% to Cold and Chaos Resistances'), 15);
  assert.equal(elementalResistance('+14% to Lightning and Chaos Resistances'), 14);
  assert.equal(elementalResistance('-10% to Fire and Chaos Resistances'), -10);
  assert.equal(elementalResistance('+20% to Chaos Resistance'), undefined);
  assert.equal(elementalResistance('+10% to all Resistances'), undefined);
  assert.equal(elementalResistance('+2% to maximum Fire Resistance'), undefined);
});

test('elemental-and-chaos resistance enters total-res at 1x in both games without hiding Chaos from auto-pick or comparison', async () => {
  for (const game of ['poe1', 'poe2']) {
    for (const [element, other] of [['Fire', 'Cold'], ['Cold', 'Lightning'], ['Lightning', 'Fire']]) {
      const origin = game === 'poe2' ? 'desecrated' : 'crafted';
      const plan = await planPriceCheck(copy('Rings', 'Rare', 'Chaos Loop\nIron Ring', 'Item Level: 80',
        `+40% to ${other} Resistance\n+16(13-17)% to ${element} and Chaos Resistances (${origin})`), game, 1);
      const total = plan.card.filters.find(f => f.key === 'total-res');
      const pure = plan.card.filters.find(f => f.label === `+40% to ${other} Resistance`);
      const hybrid = plan.card.filters.find(f => f.label === `+16% to ${element} and Chaos Resistances`);
      assert.ok(total && pure && hybrid, `${game} ${element}`);
      assert.equal(total.value, 56, `${game} ${element}`);
      assert.equal(total.picked, true);
      assert.ok(!pure.picked);
      assert.equal(hybrid.picked, true);
      const groups = plan.card.propertyRolls.groups.filter(g => g.keys.includes('total-res'));
      assert.equal(groups.length, 1);
      assert.deepEqual(propertyRange(plan.card, 'total-res', new Map([[groups[0], groups[0].choices[0]]])), { min: 53, max: 57 });

      const listedItem = {
        explicitMods: [`+35% to ${other} Resistance`, '+20% to Chaos Resistance'],
        [origin + 'Mods']: [`+14% to ${element} and Chaos Resistances`]
      };
      const [compared] = compareListings(plan, [{ key: 'total-res' }], [listingRow(hit(listedItem), new Set(), game)]);
      assert.deepEqual(compared.comparisons.map(c => [c.key, c.yours, c.listed, c.difference]), [
        ['total-res', '56%', '49%', -7]
      ]);
      const matchedTexts = compared.details.filter(d => typeof d !== 'string' && d.matched).map(d => d.text);
      assert.equal(matchedTexts.length, 2);
      assert.ok(matchedTexts.some(t => t.includes(`${other} Resistance`)));
      assert.ok(matchedTexts.some(t => t.includes(`${element} and Chaos Resistances`)));
      assert.ok(!matchedTexts.some(t => t.endsWith('to Chaos Resistance')));
    }
  }
});

test('merged rolls without f.tier score their best contributor tier in both games', async () => {
  for (const game of ['poe1', 'poe2']) {
    const plan = await planPriceCheck(copy('Helmets', 'Rare', 'Crown of Luck\nIron Hat', 'Item Level: 80',
      '{ Prefix Modifier "Strong" (Tier: 1) }\n+90 to maximum Life',
      '{ Suffix Modifier "of Flame" (Tier: 1) }\n+40% to Fire Resistance',
      '{ Suffix Modifier "of Ice" (Tier: 2) }\n+38% to Cold Resistance',
      '{ Prefix Modifier "First" (Tier: 1) }\n12(11-13)% increased Rarity of Items found',
      '{ Suffix Modifier "Second" (Tier: 4) }\n9(8-10)% increased Rarity of Items found',
      '{ Suffix Modifier "of the Bear" (Tier: 2) }\n+45 to Strength'), game, 1);
    const rarity = plan.card.filters.find(f => /Rarity/.test(f.label));
    const strength = plan.card.filters.find(f => /Strength/.test(f.label));
    assert.ok(rarity && strength, game);
    assert.equal(rarity.tier, undefined);
    assert.deepEqual(rarity.contributors.map(c => c.tier), [1, 4]);
    assert.equal(rarity.picked, true, game);
    assert.ok(!strength.picked, game);
  }
});

test('autoPick uses best contributor tier for merged mana and generic rolls while keeping pure elemental totals suppressed', () => {
  const manaItem = card([
    { label: '+90 to maximum Life', value: 90 },
    { key: 'total-res', label: 'Total elemental resistance %', source: 'total', value: 80 },
    { label: '+75 to maximum Mana + +25 to maximum Mana', value: 100, contributors: [{ tier: 4 }, { tier: 2 }] },
    { label: '+30 to Dexterity', value: 30, source: 'fractured', tier: 1 }
  ]);
  autoPick(manaItem);
  assert.equal(manaItem.filters[2].picked, true);
  assert.ok(!manaItem.filters[3].picked);

  const tierTwoItem = card([
    { label: '+10% increased Light Radius', value: 10, tier: 1 },
    { label: '+40 to Intelligence + +20 to Intelligence', value: 60, contributors: [{ tier: undefined }, { tier: 2 }] },
    { label: '+30 to Dexterity + +15 to Dexterity', value: 45, contributors: [{ tier: 3 }, { tier: 4 }] },
    { label: '+50 to maximum Mana + +20 to maximum Mana', value: 70, contributors: [{ tier: 3 }, { tier: 4 }] }
  ]);
  autoPick(tierTwoItem);
  assert.deepEqual(tierTwoItem.filters.filter(f => f.picked).map(f => f.label), [
    '+40 to Intelligence + +20 to Intelligence'
  ]);

  const resItem = card([
    { key: 'total-res', label: 'Total elemental resistance %', source: 'total', value: 90 },
    { label: '+45% to Fire Resistance + +30% to Fire Resistance', value: 75, contributors: [{ tier: 1 }, { tier: undefined }] },
    { label: '+15% to Cold and Chaos Resistances + +12% to Cold and Chaos Resistances', value: 27, contributors: [{ tier: 3 }, { tier: undefined }] }
  ]);
  autoPick(resItem);
  assert.equal(resItem.filters[0].picked, true);
  assert.ok(!resItem.filters[1].picked);
  assert.equal(resItem.filters[2].picked, true);
});
