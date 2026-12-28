require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { buildRequest, SelectionError } = require('../src/main/price/query.ts');
const { matchingSales } = require('../src/main/price/sales.ts');
const { suggestedRange } = require('../src/shared/price.ts');

const copy = (base, status = 'Unidentified') =>
  ['Item Class: Belts', 'Rarity: Unique', base, '--------', 'Item Level: 82', '--------', status].join('\n');
const selection = { revision: 1, league: 'Standard', status: 'securable', filters: [] };

test('unidentified choices are specific to the base and game and keep the unidentified filter and tier', async () => {
  for (const [game, base] of [['poe2','Heavy Belt'], ['poe1','Leather Belt']]) {
    const plan = await planPriceCheck(copy(base, game === 'poe2' ? 'Unidentified (Tier 4)' : 'Unidentified'), game, 1);
    const choices = plan.card.uniqueChoices;
    assert.ok(choices.length > 1);
    assert.equal(new Set(choices.map(c => c.name)).size, choices.length);
    assert.ok(choices.find(c => c.name === 'Headhunter').image.startsWith(game === 'poe2' ? 'uniques/' : 'poe1/uniques/'));
    const filters = plan.card.filters.filter(f => f.picked).map(f => ({ key: f.key, ...suggestedRange(f, 10) }));
    const selected = { ...selection, filters, uniqueName: 'Headhunter' };
    const both = buildRequest(plan, selected).body.query;
    assert.equal(both.name, 'Headhunter');
    assert.equal(both.filters.misc_filters?.filters.identified, undefined);
    assert.equal(both.filters.misc_filters?.filters.unidentified_tier, undefined);
    const query = buildRequest(plan, { ...selected, unidOnly: true }).body.query;
    assert.equal(query.name, 'Headhunter');
    assert.equal(query.type, base);
    assert.equal(query.filters.misc_filters.filters.identified.option, 'false');
    assert.equal(query.filters.type_filters.filters.rarity.option, 'unique');
    if (game === 'poe2') assert.equal(query.filters.misc_filters.filters.unidentified_tier.min, 4);
    const any = buildRequest(plan, selection).body.query;
    assert.equal(any.name, undefined);
    assert.equal(any.filters.misc_filters.filters.identified.option, 'false');
    assert.throws(() => buildRequest(plan, { ...selected, uniqueName: 'Astramentis' }), SelectionError);
    const identified = await planPriceCheck(copy('Headhunter\n' + base, '+50 to maximum Life'), game, 1);
    assert.equal(identified.card.uniqueChoices, undefined);
    assert.throws(() => buildRequest(identified, selected), SelectionError);
    assert.equal(buildRequest(identified, selection).body.query.filters.misc_filters?.filters.identified, undefined);
  }
});

test('unidentified sales exclude identified copies, unknown names and other uniques on the same base when picked', async () => {
  const plan = await planPriceCheck(copy('Heavy Belt'), 'poe2', 1);
  const sale = (name, identified) => ({ item: { name, baseType: 'Heavy Belt', frameType: 3, identified },
    price: { amount: 8, currency: 'div' }, time: 1700000000 });
  const sales = [sale('Headhunter', true), sale('Waistgate', false), sale('', false), sale('Headhunter', false)];
  assert.equal(matchingSales(plan, selection, sales).length, 3);
  assert.equal(matchingSales(plan, { ...selection, uniqueName: 'Headhunter' }, sales).length, 2);
  const rows = matchingSales(plan, { ...selection, uniqueName: 'Headhunter', unidOnly: true }, sales);
  assert.deepEqual(rows.map(row => row.title), ['Headhunter']);
  const tiered = await planPriceCheck(copy('Heavy Belt', 'Unidentified (Tier 4)'), 'poe2', 1);
  const withTiers = [3,4].map(unidentifiedTier => {
    const entry = sale('Headhunter', false);
    entry.item.unidentifiedTier = unidentifiedTier;
    return entry;
  });
  const filters = [{ key: 'p-unidentified_tier', min: 4 }];
  const matches = matchingSales(tiered, { ...selection, uniqueName: 'Headhunter', unidOnly: true, filters }, withTiers);
  assert.deepEqual(matches.map(row => row.comparisons[0].amount), [4]);
  const unknown = await planPriceCheck(copy('New Belt'), 'poe2', 1);
  assert.equal(unknown.card.uniqueChoices, undefined);
  assert.equal(buildRequest(unknown, selection).body.query.filters.misc_filters.filters.identified.option, 'false');
});

test('high variance defaults are game specific and can be turned off', async () => {
  for (const [game, base, name] of [['poe1', 'Prismatic Jewel', "Watcher's Eye"], ['poe1', 'Large Cluster Jewel', 'Voices'],
      ['poe2', 'Gold Ring', "Ventor's Gamble"], ['poe2', 'Stellar Amulet', 'Astramentis']]) {
    const plan = await planPriceCheck(copy(base).replace('Belts', base.endsWith('Ring') ? 'Rings' : base.endsWith('Amulet') ? 'Amulets' : 'Jewels'), game, 1);
    const search = { ...selection, uniqueName: name };
    assert.equal(buildRequest(plan, search).body.query.filters.misc_filters.filters.identified.option, 'false');
    assert.equal(buildRequest(plan, { ...search, unidOnly: false }).body.query.filters.misc_filters?.filters.identified, undefined);
  }
  const plan = await planPriceCheck(copy('Sapphire').replace('Belts','Jewels'), 'poe2', 1);
  assert.equal(plan.card.uniqueChoices.find(c => c.name === 'Voices').unidOnly, false);
});
