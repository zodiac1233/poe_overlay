// Run with node --test tests/whittling.test.cjs.
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { ItemParser } = require('../src/main/item-parser.ts');
const { formatJoinedModText, highlightText } = require('../src/renderer/overlay/utils.ts');
const { computeWhittling, buildWhittlingBadgeForTest } = require('../src/renderer/overlay/modifiers/module.ts');

test('modifier text keeps signs, acronyms and normal phrases intact, splitting only joined effects', () => {
  for (const line of ['+#% to Fire Resistance', '+# to Level of all Melee Skills', '8% increased AoE']) {
    assert.equal(formatJoinedModText(line), line);
  }
  assert.equal(formatJoinedModText('150% increased Damage# to Accuracy Rating'), '150% increased Damage<br># to Accuracy Rating');
  assert.equal(formatJoinedModText('20% increased Damage+(3-5) to Accuracy Rating'), '20% increased Damage<br>+(3-5) to Accuracy Rating');
  assert.equal(formatJoinedModText('1% less\n<br/>+7 to Fire Resistance'), '1% less<br>+7 to Fire Resistance');
});

test('modifier highlights wrap each roll exactly once and escape the remaining text', () => {
  assert.equal(highlightText('+#% to Life & Mana<br>-(1.5-2.5)% <test>'),
    '<span class="mod-value">+#%</span> to Life &amp; Mana<br><span class="mod-value">-(1.5-2.5)%</span> &lt;test&gt;');
});

const ring = [
  ['prefix', 'Zaffre', '+165(165-179) to maximum Mana', 75],
  ['prefix', 'Magmatic', '27(27-30)% increased Fire Damage', 75],
  ['suffix', 'of the Phantom', '+33(31-33) to Dexterity', 74],
  ['prefix', 'Essences', '6(4-6)% increased maximum Mana', 72],
  ['suffix', 'of the Rainbow', '+16(15-16)% to all Elemental Resistances', 68],
  ['suffix', 'of Legerdemain', '24(22-24)% increased Cast Speed (fractured)', 45],
];
const incomplete = [
  ring[3],
  ['prefix', 'Blue', '+152(150-164) to maximum Mana', 70],
  ['suffix', 'of Legerdemain', '23(22-24)% increased Cast Speed', 45],
  ['suffix', 'of Fury', '21(18-21)% increased Critical Spell Damage Bonus'],
  ['prefix', 'Maledicting', '8(7-9)% increased Curse Magnitudes'],
  ['suffix', 'of Ruin', '21(19-21)% increased Critical Hit Chance for Spells (fractured)'],
];

function clipboard(rows) {
  return rows.flatMap(([side, name, text]) => [
    `{ ${side} Modifier "${name}" }`, ...text.split('\n'),
  ]);
}

function sections(rows) {
  return rows.filter(([, , , level]) => level !== undefined).map(([side, name, text, level]) => ({
    side, domain: name === 'Essences' ? 'perfect_essence' : 'normal',
    mods: [{ tiers: [{
      tier_name: name, tier_level: level,
      text_plain: level + ' ' + text.replace(/ \(fractured\)/g, '').replace(/\d+(?=\()/g, '').replace(/\n/g, ' / '),
    }] }],
  }));
}

function resultFor(rows, status = {}) {
  return computeWhittling({ item: { modifiers: clipboard(rows), ...status }, modifiers: sections(rows) });
}

const names = pool => pool.lowestMods.map(mod => mod.tierName);

test('the fractured ring has different unrestricted and prefix-only targets, grouped PPP/SSS', () => {
  const result = resultFor(ring, { fractured: true });
  assert.deepEqual(names(result), ['of the Rainbow']);
  assert.deepEqual(names(result.prefix), ['Essences']);
  assert.deepEqual(names(result.suffix), ['of the Rainbow']);
  const html = buildWhittlingBadgeForTest(result);
  assert.match(html, /Sinistral Erasure/);
  assert.match(html, /Dextral Erasure/);
  assert.equal(html.match(/\bwhittling-remove\b/g)?.length, 1);
  assert.equal(html.match(/\bwhittling-combo\b/g)?.length, 1);
  assert.equal(html.match(/\bwhittling-locked\b/g)?.length, 1);
  assert.ok(html.indexOf('Essences') < html.indexOf('of the Phantom'));
  assert.ok(html.indexOf('of the Rainbow') < html.indexOf('of Legerdemain'));
  assert.doesNotMatch(html, /unknown/i);
});

test('missing levels on both sides warn in the header and never imply a safe target', () => {
  const result = resultFor(incomplete, { itemLevel: 84, fractured: true });
  for (const pool of [result, result.prefix, result.suffix]) {
    assert.equal(pool.uncertain, true);
    assert.deepEqual(names(pool), []);
    assert.equal(pool.lowestIlvl, null);
  }
  const html = buildWhittlingBadgeForTest(result);
  assert.match(html, /whittling-value[^>]*>[^<]*unknown iLvl/i);
  assert.match(html, /whittling-tooltip-warning/);
  assert.equal(html.match(/iLvl unknown/g)?.length, 3);
  assert.doesNotMatch(html, /whittling-remove|whittling-combo/);
});

test('only affected pools are uncertain, and an unknown fractured level is harmless', () => {
  for (const unknown of [incomplete[3], incomplete[4]]) {
    const result = resultFor([ring[4], ring[3], unknown, incomplete[5]]);
    assert.equal(result.uncertain, true);
    assert.equal(result[unknown[0]].uncertain, true);
    const other = unknown[0] === 'prefix' ? 'suffix' : 'prefix';
    assert.equal(result[other].lowestMods.length, 1);
    assert.equal(result[other].uncertain, false);
    const html = buildWhittlingBadgeForTest(result);
    assert.match(html, /whittling-combo/);
    assert.doesNotMatch(html, /whittling-remove/);
  }
  const locked = resultFor([ring[4], incomplete[5]]);
  assert.deepEqual(names(locked), ['of the Rainbow']);
  assert.equal(locked.uncertain, false);
  assert.deepEqual(names(locked.prefix), []);
  assert.match(buildWhittlingBadgeForTest(locked), /iLvl unknown/);
});

test('ties include every eligible affix at the minimum level, even across sides', () => {
  const tie = ['suffix', 'of Ties', '+42 to Accuracy Rating', 75];
  const result = resultFor([ring[0], tie, ring[1], ring[5]]);
  assert.equal(result.lowestMods.length, 3);
  assert.equal(result.prefix.lowestMods.length, 2);
  assert.equal(result.suffix.lowestMods.length, 1);
  const html = buildWhittlingBadgeForTest(result);
  assert.equal(html.match(/\bwhittling-remove\b/g)?.length, 3);
  assert.match(html, /tied/i);
  assert.doesNotMatch(html, /whittling-combo/);
});

test('veiled priority applies within each pool and never overrides a locked affix or blocked item', () => {
  const veiled = ['suffix', 'Veiled', 'Desecrated Suffix'];
  const rows = [ring[0], ring[2], veiled];
  const result = resultFor(rows);
  assert.deepEqual(names(result), ['Veiled']);
  assert.deepEqual(names(result.suffix), ['Veiled']);
  assert.deepEqual(names(result.prefix), ['Zaffre']);
  const locked = resultFor([ring[0], ['suffix', 'Veiled', 'Desecrated Suffix (fractured)']]);
  assert.deepEqual(names(locked), ['Zaffre']);
  assert.deepEqual(names(locked.suffix), []);
  for (const flag of ['corrupted', 'sanctified', 'mirrored']) {
    const blocked = resultFor(rows, { [flag]: true });
    for (const pool of [blocked, blocked.prefix, blocked.suffix]) assert.deepEqual(names(pool), []);
    const html = buildWhittlingBadgeForTest(blocked);
    assert.match(html, new RegExp(flag, 'i'));
    assert.doesNotMatch(html, /whittling-remove|whittling-combo/);
  }
});

test('an ambiguous tier, missing tier level or wrong side never silently supplies the item level', () => {
  const item = { modifiers: ['{ Prefix Modifier }', '+20 to maximum Life'], itemLevel: 81 };
  const tier = (name, level) => ({ tier_name: name, tier_level: level, text_plain: '+# to maximum Life' });
  for (const [side, tiers] of [
    ['prefix', [tier('Healthy', 1), tier('Sanguine', 12)]],
    ['prefix', [tier('Incomplete', null)]],
    ['suffix', [tier('of Life', 12)]],
  ]) {
    const result = computeWhittling({ item, modifiers: [{ side, domain: 'normal', mods: [{ ilvl: 79, tiers }] }] });
    assert.equal(result.uncertain, true);
    assert.equal(result.allMods[0].ilvl, null);
  }
});

test('parser and shipped ring database resolve the Perfect Essence prefix and ignore the fractured suffix', async () => {
  const item = await new ItemParser('poe2').parse([
    'Item Class: Rings', 'Rarity: Rare', 'Havoc Circle', 'Gold Ring', '--------', 'Item Level: 82', '--------',
    ...clipboard(ring), '--------', 'Fractured Item',
  ].join('\r\n'));
  const data = require('../data/poe2/Rise of the Abyssal/Rings.json');
  const modifiers = data.map(mod => ({ side: mod.side, domain: mod.domain, mods: [mod] }));
  const result = computeWhittling({ item, modifiers });
  assert.deepEqual(result.allMods.map(m => m.ilvl), [75, 75, 74, 72, 68, 60]);
  assert.equal(result.lowestIlvl, 68);
  assert.equal(result.prefix.lowestIlvl, 72);
  assert.equal(result.suffix.lowestIlvl, 68);
});

test('Breach caster levels are resolved when present and leave a warning when missing', () => {
  const item = { modifiers: clipboard(incomplete) };
  const data = require('../data/poe2/Rise of the Abyssal/Rings.json');
  const modifiers = data.map(mod => ({ side: mod.side, domain: mod.domain, mods: [mod] }));
  const full = computeWhittling({ item, modifiers });
  assert.deepEqual(full.allMods.map(mod => mod.ilvl), [72, 70, 60, 57, 61, 70]);
  assert.deepEqual(names(full), ['of Fury']);
  assert.deepEqual(names(full.prefix), ['Maledicting']);
  assert.deepEqual(names(full.suffix), ['of Fury']);

  const partial = computeWhittling({ item, modifiers: modifiers.filter(m => m.domain !== 'breach_caster') });
  assert.deepEqual(partial.allMods.map(mod => mod.ilvl), [72, 70, 60, null, null, null]);
  assert.ok(partial.uncertain && partial.prefix.uncertain && partial.suffix.uncertain);
  assert.doesNotMatch(buildWhittlingBadgeForTest(partial), /whittling-remove|whittling-combo/);
});

test('Dextral Erasure selects only suffixes when the default target is a prefix', () => {
  const result = resultFor([ring[2], ring[3], ring[5]]);
  assert.deepEqual(names(result), ['Essences']);
  assert.deepEqual(names(result.prefix), ['Essences']);
  assert.deepEqual(names(result.suffix), ['of the Phantom']);
  const html = buildWhittlingBadgeForTest(result);
  assert.match(html, /Dextral Erasure · iLvl 74/);
  assert.match(html, /whittling-combo[^>]*>\s*<div[^>]*>\+33\(31-33\) to Dexterity/);
});

test('plain effects, hybrids and repeated headers remain separate, including Enchanter names', async () => {
  const rows = [
    ['prefix', "Enchanter's", '10(8-12)% increased Energy Shield\n+15(12-18) to maximum Mana', 40],
    ['suffix', 'of the Enchanter', '+2 to Level of all Spell Skills', 60],
    ['prefix', 'Essences', 'Mark of the Abyssal Lord', 1],
    ring[3],
  ];
  const item = await new ItemParser('poe2').parse([
    'Item Class: Rings', 'Rarity: Rare', 'New Ring', 'Gold Ring', '--------', 'Item Level: 80', '--------',
    '{ Implicit Modifier }', '+10 to maximum Life (implicit)', '--------',
    ...clipboard(rows), '(This is a reminder)', '--------',
  ].join('\n'));
  const result = computeWhittling({ item, modifiers: sections(rows) });
  assert.deepEqual(result.allMods.map(mod => mod.ilvl), [40, 60, 1, 72]);
  assert.equal(result.allMods[0].tierName, "Enchanter's");
  assert.deepEqual(names(result.suffix), ['of the Enchanter']);
  assert.equal(result.lowestIlvl, 1);
  assert.match(result.lowestMods[0].display, /Mark of the Abyssal Lord/);
});

test('unclassified affixes are visible without guessing which side they belong to', () => {
  const unknown = ['Explicit', '<new>', '+10 to a <new> stat', 20];
  const result = resultFor([ring[3], ring[4], unknown]);
  assert.equal(result.lowestIlvl, 20);
  assert.equal(result.prefix.uncertain, true);
  assert.equal(result.suffix.uncertain, true);
  const html = buildWhittlingBadgeForTest(result);
  assert.match(html, /Unknown side/);
  assert.match(html, /&lt;new&gt;/);
  assert.doesNotMatch(html, /<new>|whittling-combo/);
});

test('the actual roll distinguishes same-name fixed tiers when the clipboard omits the tier', () => {
  const data = require('../data/poe2/Rise of the Abyssal/Gloves_dex.json');
  const modifiers = data.map(mod => ({ side: mod.side, domain: mod.domain, mods: [mod] }));
  for (const [amount, expected] of [[1, 45], [2, 65], [3, null]]) {
    const item = { modifiers: ['{ Suffix Modifier "of the Hunt" }', `+${amount} to Level of all Projectile Skills`] };
    const result = computeWhittling({ item, modifiers });
    assert.equal(result.suffix.lowestIlvl, expected);
  }
});

test('side-only veiled lines, fully locked items and absent catalogs do not give false assurances', () => {
  const item = { modifiers: [...clipboard([ring[0]]), 'Desecrated Suffix'] };
  const result = computeWhittling({ item, modifiers: sections([ring[0]]) });
  assert.equal(result.allMods.length, 2);
  assert.equal(result.suffix.lowestMods[0].isVeiled, true);
  assert.equal(result.prefix.lowestIlvl, 75);
  const locked = resultFor([ring[5]]);
  assert.equal(locked.lowestMods.length, 0);
  assert.match(buildWhittlingBadgeForTest(locked), /No target/);
  assert.equal(computeWhittling({ item: { modifiers: clipboard([ring[0]]) } }).uncertain, true);
  assert.equal(computeWhittling({ item: { modifiers: ['{ Implicit Modifier }', '10% to Fire Resistance (implicit)'] } }), null);
});

test('the Sanctified prefix is a regular affix, distinct from the item status', () => {
  const rows = [['prefix', 'Sanctified', '+47(47-71) to Armour\n+16(16-21) to maximum Energy Shield', 33]];
  const result = resultFor(rows);
  assert.equal(result.blockedReason, null);
  assert.equal(result.lowestIlvl, 33);
  assert.equal(resultFor(rows, { isSanctified: true }).lowestMods.length, 0);
});
