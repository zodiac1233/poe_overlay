// Focused tests for hybrid dual-defence plain copies, split-family tier numbering,
// requiredLevel metadata, and affix-fallback selection (with automatic 20% quality).
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { propertyRange } = require('../src/shared/priceStats.ts');

function copy(cls, name, ...blocks) {
  return [`Item Class: ${cls}\nRarity: Rare\n${name}`, ...blocks].join('\n--------\n');
}

function sections(game, file) {
  const mods = require(`../data/${game}/${game === 'poe1' ? 'PoE1Modifiers' : 'Rise of the Abyssal'}/${file}`);
  const grouped = new Map();
  for (const mod of mods) {
    if (!/^(prefix|suffix)$/i.test(mod.side)) continue;
    const domain = mod.domain || 'normal';
    const key = domain + ':' + mod.side;
    if (!grouped.has(key)) grouped.set(key, { domain, side: mod.side, mods: [] });
    grouped.get(key).mods.push(mod);
  }
  return [...grouped.values()];
}

test('plain copies pair flat dual defence lines with their normal family so T1 replaces copied values on both games', async () => {
  for (const [game, base, t1Ar, t1Ev, unpolishedT1Ar, requiredLevel] of [
    ['poe1', "General's Brigandine", { min: 841, max: 930 }, { min: 721, max: 810 }, { min: 701, max: 775 }, 79],
    ['poe2', 'Scale Mail', { min: 660, max: 684 }, { min: 530, max: 553 }, { min: 550, max: 570 }, 75]
  ]) {
    const read = async () => sections(game, 'Body_Armours_str_dex.json');
    const plan = await planPriceCheck(
      copy('Body Armours', 'Dusk Shell\n' + base,
        'Armour: 500\nEvasion Rating: 400',
        'Item Level: 86',
        '+100 to Armour\n+100 to Evasion Rating'),
      game, 1, read);

    const flat = plan.card.propertyRolls.groups.find(g => g.label === 'Flat Armour + Flat Evasion');
    assert.ok(flat, game);
    assert.deepEqual(flat.current, ['+100 to Armour', '+100 to Evasion Rating']);
    assert.ok(!plan.card.propertyRolls.fixed.includes('+100 to Armour'), game);
    assert.ok(!plan.card.propertyRolls.fixed.includes('+100 to Evasion Rating'), game);
    assert.equal(flat.choices[0].name, 'Versatile');
    assert.equal(flat.choices[0].tier, 1);
    assert.equal(flat.choices[0].requiredLevel, requiredLevel);

    // Eligible uncorrupted 0% quality gear automatically projects to 20% quality.
    assert.deepEqual(propertyRange(plan.card, 'p-ar', new Map()), { min: 600, max: 600 });
    assert.deepEqual(propertyRange(plan.card, 'p-ev', new Map()), { min: 480, max: 480 });
    assert.deepEqual(propertyRange(plan.card, 'p-ar', new Map([[flat, flat.choices[0]]])), t1Ar);
    assert.deepEqual(propertyRange(plan.card, 'p-ev', new Map([[flat, flat.choices[0]]])), t1Ev);
    assert.deepEqual(propertyRange(plan.card, 'p-ar', new Map([[flat, null]])), { min: 480, max: 480 });
    assert.deepEqual(propertyRange(plan.card, 'p-ev', new Map([[flat, null]])), { min: 360, max: 360 });

    // Corrupted gear is ineligible for automatic 20% quality but still replaces copied flat rolls.
    const corrupted = await planPriceCheck(
      copy('Body Armours', 'Dusk Shell\n' + base,
        'Armour: 500\nEvasion Rating: 400',
        'Item Level: 86',
        '+100 to Armour\n+100 to Evasion Rating',
        'Corrupted'),
      game, 2, read);
    const corruptedFlat = corrupted.card.propertyRolls.groups.find(g => g.label === 'Flat Armour + Flat Evasion');
    assert.deepEqual(propertyRange(corrupted.card, 'p-ar', new Map()), { min: 500, max: 500 });
    assert.deepEqual(propertyRange(corrupted.card, 'p-ar', new Map([[corruptedFlat, corruptedFlat.choices[0]]])), unpolishedT1Ar);
  }
});

test('plain copies keep single-line tri-defence variants separate from crafted mismatches', async () => {
  const regalia = await planPriceCheck(
    copy('Body Armours', 'Fixture\nGrand Regalia',
      'Armour: 700\nEvasion Rating: 500\nEnergy Shield: 110',
      'Item Level: 84',
      '+160 to Armour\n+150 to Evasion Rating'),
    'poe2', 1, async () => sections('poe2', 'Body_Armours_str_dex_int.json'));
  const flat = regalia.card.propertyRolls.groups.find(g => g.label === 'Flat defences');
  assert.ok(flat);
  assert.deepEqual(flat.current, ['+160 to Armour', '+150 to Evasion Rating']);
  assert.equal(flat.selected, undefined);
  const singleAr = flat.choices.find(c => c.name === 'Impervious');
  const dual = flat.choices.find(c => c.name === 'Versatile');
  assert.equal(singleAr.variant, 'Flat Armour');
  assert.equal(singleAr.tier, 1);
  assert.equal(singleAr.requiredLevel, 79);
  assert.equal(dual.variant, 'Flat Armour + Flat Evasion');
  assert.equal(dual.tier, 1);
  assert.equal(dual.requiredLevel, 75);

  const mixed = await planPriceCheck(
    copy('Body Armours', "Dusk Shell\nGeneral's Brigandine",
      'Armour: 500\nEvasion Rating: 400',
      'Item Level: 86',
      '+100 to Armour\n+60 to Evasion Rating (crafted)'),
    'poe1', 2, async () => sections('poe1', 'Body_Armours_str_dex.json'));
  const dualMixed = mixed.card.propertyRolls.groups.find(g => g.label === 'Flat Armour + Flat Evasion');
  assert.deepEqual(dualMixed.current, []);
  assert.ok(mixed.card.propertyRolls.fixed.includes('+100 to Armour'));
  assert.ok(mixed.card.propertyRolls.fixed.includes('+60 to Evasion Rating'));
});

test('multi-effect families number each split from T1 with requiredLevel and fall back to affix for selection', async () => {
  const read = async () => sections('poe1', 'Body_Armours_int.json');
  const expectedLife = [
    [1, "Exarch's", 78],
    [2, "Abbot's", 62],
    [3, "Prior's", 46],
    [4, "Monk's", 30]
  ];
  const expectedMana = [
    [1, "Bishop's", 78],
    [2, "Priest's", 62],
    [3, "Deacon's", 46],
    [4, "Acolyte's", 30]
  ];

  const withTier = await planPriceCheck(
    copy('Body Armours', 'Storm Coat\nVaal Regalia',
      'Energy Shield: 200',
      'Item Level: 86',
      '{ Prefix Modifier "Exarch\'s" (Tier: 1) }\n+28(26-30) to maximum Energy Shield\n+36(34-38) to maximum Life'),
    'poe1', 1, read);

  const hybrid = withTier.card.propertyRolls.groups.find(g => g.label === 'Hybrid flat defences');
  assert.ok(hybrid);
  assert.equal(hybrid.selected, 0);
  assert.equal(hybrid.choices[0].name, "Exarch's");
  assert.deepEqual(
    hybrid.choices.filter(c => c.variant === 'Flat Energy Shield + Flat Life').map(c => [c.tier, c.name, c.requiredLevel]),
    expectedLife);
  assert.deepEqual(
    hybrid.choices.filter(c => c.variant === 'Flat Energy Shield + Flat Mana').map(c => [c.tier, c.name, c.requiredLevel]),
    expectedMana);

  // Automatic 20% quality on uncorrupted 0Q Vaal Regalia: 200 * 1.2 = 240; T1 ES 26-30 -> 238-242.
  assert.deepEqual(propertyRange(withTier.card, 'p-es', new Map()), { min: 240, max: 240 });
  assert.deepEqual(propertyRange(withTier.card, 'p-es', new Map([[hybrid, hybrid.choices[0]]])), { min: 238, max: 242 });

  // TierChoice entries and pickOptions counts also use split-family numbering and requiredLevel.
  const esRow = withTier.card.filters.find(f => f.label === '+28 to maximum Energy Shield');
  const lifeRow = withTier.card.filters.find(f => f.label === '+36 to maximum Life');
  const esLifeTiers = esRow.tierGroups.find(g => g.choices[0]?.name === "Exarch's");
  const esManaTiers = esRow.tierGroups.find(g => g.choices[0]?.name === "Bishop's");
  const lifeTiers = lifeRow.tierGroups.find(g => g.choices[0]?.name === "Exarch's");
  assert.deepEqual(esLifeTiers.choices.map(c => [c.tier, c.name, c.requiredLevel]), expectedLife);
  assert.deepEqual(esManaTiers.choices.map(c => [c.tier, c.name, c.requiredLevel]), expectedMana);
  assert.deepEqual(lifeTiers.choices.map(c => [c.tier, c.name, c.requiredLevel]), expectedLife);
  assert.equal(withTier.card.pickOptions.find(o => o.id === esLifeTiers.id).count, 4);
  assert.equal(withTier.card.pickOptions.find(o => o.id === esManaTiers.id).count, 4);

  // Without an explicit (Tier: N), recoverTiers yields the raw combined index (5),
  // so property roll selection must fall back to matching the affix name ("Exarch's").
  const withoutTier = await planPriceCheck(
    copy('Body Armours', 'Storm Coat\nVaal Regalia',
      'Energy Shield: 200',
      'Item Level: 86',
      '{ Prefix Modifier "Exarch\'s" }\n+28(26-30) to maximum Energy Shield\n+36(34-38) to maximum Life'),
    'poe1', 2, read);
  const recovered = withoutTier.card.propertyRolls.groups.find(g => g.label === 'Hybrid flat defences');
  assert.equal(recovered.selected, 0);
  assert.equal(recovered.choices[recovered.selected].name, "Exarch's");
  assert.equal(recovered.choices[recovered.selected].tier, 1);
  assert.equal(recovered.choices[recovered.selected].requiredLevel, 78);
});
