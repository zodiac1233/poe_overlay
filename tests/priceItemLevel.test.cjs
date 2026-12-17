require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { ItemParser } = require('../src/main/item-parser.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { buildRequest } = require('../src/main/price/query.ts');
const { suggestedRange } = require('../src/shared/price.ts');

function copy(cls, rarity, name, ...blocks) {
  return [`Item Class: ${cls}\nRarity: ${rarity}\n${name}`, ...blocks.filter(Boolean)].join('\n--------\n');
}

function find(plan, match) {
  const row = plan.card.filters.find(f => typeof match === 'string' ? f.key === match : match.test(f.label));
  assert.ok(row, String(match));
  return row;
}

function selection(plan, options = {}) {
  return {
    revision: plan.card.revision, league: 'Standard', status: 'securable', signedInMode: false,
    includeCorrupted: false, exactBase: false,
    filters: plan.card.filters.filter(f => f.picked).map(f => ({ key: f.key, ...suggestedRange(f, 10) })),
    ...options
  };
}

test('unidentified clusters parse visible enchants and implicits and restore count, enchant and iLvl band', async () => {
  for (const [rarity, size, n, bonus, level, min, max] of [
    ['Rare', 'Large', 8, '12% increased Physical Damage', 76, 68, 83],
    ['Rare', 'Large', 12, '10% increased Spell Damage', 76, 75, 83],
    ['Magic', 'Medium', 4, '10% increased Projectile Damage', 52, 50, 67],
    ['Rare', 'Small', 3, '4% increased maximum Life', 73, 73, 74]
  ]) {
    const raw = copy('Jewels', rarity, size + ' Cluster Jewel',
      'Item Level: ' + level,
      'Adds ' + n + ' Passive Skills (enchant)\nAdded Small Passive Skills grant: ' + bonus + ' (enchant)',
      '+5% to all Elemental Resistances (implicit)',
      'Unidentified',
      '+10 to maximum Life');
    const plan = await planPriceCheck(raw, 'poe1', 1);
    assert.equal(plan.category, 'jewel.cluster');
    assert.equal(plan.card.unidentified, true);
    assert.ok(!plan.card.filters.some(f => f.source === 'explicit'));

    const implicit = find(plan, /all Elemental Resistances/);
    assert.equal(implicit.source, 'implicit');
    assert.equal(implicit.unavailable, undefined);
    assert.ok(!implicit.picked);
    const implicitTarget = plan.targets.get(implicit.key);
    assert.ok(implicitTarget && 'id' in implicitTarget && implicitTarget.id.startsWith('implicit.'));

    const ilvl = find(plan, 'p-ilvl');
    assert.ok(ilvl.picked && ilvl.basePick);
    assert.deepEqual(ilvl.suggestion, max ? { min, max } : { min }, bonus);

    const query = buildRequest(plan, selection(plan)).body.query;
    assert.equal(query.filters.misc_filters.filters.identified.option, 'false');
    assert.deepEqual(query.filters.misc_filters.filters.ilvl, max ? { min, max } : { min }, bonus);
    const stats = query.stats[0].filters;
    assert.ok(stats.some(f => f.id.startsWith('enchant.stat_3948993189|')), bonus);
    assert.deepEqual(stats.find(f => f.id === 'enchant.stat_3086156145').value,
      size === 'Medium' ? { min: 4, max: 5 } : { min: n, max: n });
  }
});

test('unidentified corrupted clusters keep count, enchant and implicit without suggesting crafting iLvl', async () => {
  const raw = copy('Jewels', 'Rare', 'Large Cluster Jewel',
    'Item Level: 84',
    '{ Enchant Modifier }\nAdds 8(8-12) Passive Skills (enchant)\n{ Enchant Modifier }\nAdded Small Passive Skills grant: 12% increased Physical Damage (enchant)',
    '{ Implicit Modifier }\n+5(5-5)% to all Elemental Resistances (implicit)',
    'Unidentified',
    'Corrupted');
  const plan = await planPriceCheck(raw, 'poe1', 2);
  const ilvl = find(plan, 'p-ilvl');
  assert.equal(ilvl.suggestion, undefined);
  assert.ok(!ilvl.picked);
  const implicit = find(plan, /all Elemental Resistances/);
  assert.equal(implicit.source, 'implicit');
  assert.equal(implicit.value, 5);
  const query = buildRequest(plan, selection(plan, { includeCorrupted: true })).body.query;
  assert.equal(query.filters.misc_filters.filters.identified.option, 'false');
  assert.equal(query.filters.misc_filters.filters.ilvl, undefined);
  assert.deepEqual(query.stats[0].filters.find(f => f.id === 'enchant.stat_3086156145').value, { min: 8, max: 8 });
  assert.ok(query.stats[0].filters.some(f => f.id.startsWith('enchant.stat_3948993189|')));
});

test('PoE1 special base categories strip Superior and Synthesised prefixes', async () => {
  const parser = new ItemParser('poe1');
  for (const [cls, rarity, name, expected, extra] of [
    ['Helmets', 'Normal', 'Superior Runic Crown', 'Runic_Crown', 'Ward: 250'],
    ['Helmets', 'Normal', 'Synthesised Runic Crown', 'Runic_Crown', 'Ward: 250'],
    ['Helmets', 'Normal', 'Superior Synthesised Runic Crown', 'Runic_Crown', 'Ward: 250'],
    ['Helmets', 'Normal', 'Synthesised Superior Runic Crown', 'Runic_Crown', 'Ward: 250'],
    ['Helmets', 'Rare', 'Synthesised Runic Crown', 'Runic_Crown', 'Unidentified'],
    ['Helmets', 'Magic', 'Superior Runic Crown of the Bear', 'Runic_Crown', 'Ward: 250'],
    ['Helmets', 'Magic', 'Synthesised Vigorous Runic Crown', 'Runic_Crown', 'Ward: 250'],
    ['Boots', 'Normal', 'Superior Runic Sabatons', 'Runic_Sabatons', 'Ward: 180'],
    ['Gloves', 'Normal', 'Synthesised Runic Gauntlets', 'Runic_Gauntlets', 'Ward: 180'],
    ['Wands', 'Normal', 'Superior Convoking Wand', 'Convoking_Wand', ''],
    ['Shields', 'Normal', 'Synthesised Bone Spirit Shield', 'Bone_Spirit_Shield', 'Energy Shield: 90'],
    ['Utility Flasks', 'Normal', 'Superior Silver Flask', 'Silver_Flask', ''],
    ['Rings', 'Normal', 'Synthesised Bone Ring', 'Bone_Ring', ''],
    ['Helmets', 'Normal', 'Superior Hubris Circlet', 'Helmets_int', 'Energy Shield: 90'],
    ['Helmets', 'Magic', 'Superior Hubris Circlet of the Bear', 'Helmets_int', 'Energy Shield: 90']
  ]) {
    const parsed = await parser.parse(copy(cls, rarity, name, extra, 'Item Level: 86'));
    assert.equal(parsed.category, expected, `${rarity} ${name}`);
  }
});

test('Superior and Synthesised PoE1 special bases load their special tier pool for iLvl suggestions', async () => {
  const sections = [{
    domain: 'normal',
    side: 'prefix',
    mods: [{
      text_plain: '+(31-40) to maximum Life',
      tiers: [{ tier_level: 86, text_plain: '86 +(31-40) to maximum Life', weight: 100 }]
    }]
  }];
  for (const [rarity, name, extra] of [
    ['Normal', 'Superior Runic Crown', ''],
    ['Rare', 'Synthesised Runic Crown', 'Unidentified']
  ]) {
    const requested = [];
    const plan = await planPriceCheck(
      copy('Helmets', rarity, name, 'Ward: 250', 'Item Level: 86', extra),
      'poe1',
      1,
      async category => {
        requested.push(category);
        return category === 'Runic_Crown' ? sections : [];
      }
    );
    assert.equal(plan.card.base, 'Runic Crown');
    assert.deepEqual(requested, ['Runic_Crown']);
    assert.equal(plan.card.pickCategory, 'Runic_Crown');
    const ilvl = find(plan, 'p-ilvl');
    assert.ok(ilvl.picked && ilvl.basePick);
    assert.deepEqual(ilvl.suggestion, { min: 86 });
  }
});
