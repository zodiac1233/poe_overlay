require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { ItemParser } = require('../src/main/item-parser.ts');
const { prepareBases } = require('../src/renderer/overlay/items/poe1/bases/module.ts');
const { buildModifierSlugCandidates } = require('../src/renderer/overlay/crafting/bases/module.ts');

const data = join(__dirname, '..', 'data');
const poe2 = join(data, 'poe2', 'Rise of the Abyssal');

// Exercise all three header layouts independent of which rarities can
// actually drop for a given base. A magic header has a single name line.
async function checkHeaders(parser, type, name, details, expected) {
  for (const [rarity, header] of [
    ['Normal', name], ['Magic', `Fine ${name} of Brilliance`], ['Rare', 'Rune Shell\r\n' + name],
  ]) {
    const text = ['Item Class: ' + type, 'Rarity: ' + rarity, header, '--------',
      ...details, '--------', 'Item Level: 82'].join('\r\n');
    const result = await parser.parse(text);
    assert.equal(result.category.toUpperCase(), expected.toUpperCase(), `${rarity} ${name} (${type})`);
    if (rarity !== 'Magic') assert.equal(result.baseType, name);
  }
}

test('PoE1 clipboard and Bases panel agree for catalog entries with a modifier pool', async () => {
  const parser = new ItemParser('poe1');
  const { bases } = require('../data/poe1/PoE1Modules/items/bases/Bases.json');
  const labels = { armour: 'Armour', evasion: 'Evasion Rating', energyShield: 'Energy Shield', ward: 'Ward' };
  const unassigned = [];
  for (const base of prepareBases(bases)) {
    const category = base.slugCandidates[0];
    if (!category) { unassigned.push(base.name); continue; }
    assert.ok(existsSync(join(data, 'poe1', 'PoE1Modifiers', category + '.json')), category);
    const details = Object.entries(labels).filter(([key]) => base.statMap[key])
      .map(([key, label]) => label + ': ' + base.statMap[key]);
    await checkHeaders(parser, base.category.replaceAll('_', ' '), base.name, details, category);
  }
  assert.deepEqual(unassigned.sort(), [
    'Avian Slippers', 'Golden Bracers', 'Golden Caligae', 'Golden Flame', 'Golden Visage', 'Golden Wreath',
  ]);
});

test('PoE2 copied bases and modifier buttons consistently resolve to existing modifier data', async () => {
  const parser = new ItemParser('poe2');
  const { bases } = require(join(poe2, 'Bases.json'));
  const tables = new Set(readdirSync(poe2).filter(file => file.endsWith('.json') &&
    Array.isArray(require(join(poe2, file)))).map(file => file.slice(0, -5).toUpperCase()));
  let checked = 0;
  for (const [key, items] of Object.entries(bases)) {
    for (const base of items) {
      const [category] = buildModifierSlugCandidates(base, key);
      if (!category) continue;
      assert.ok(tables.has(category.toUpperCase()), `${base.name} -> ${category}`);
      const details = base.properties.map(p => p.name + ': ' + p.value);
      if (base.requirements) details.push('--------', 'Requires: ' + base.requirements);
      const type = key === 'Expedition_Logbook' ? 'Expedition Logbooks' : key.replaceAll('_', ' ');
      await checkHeaders(parser, type, base.name, details, category);
      checked++;
    }
  }
  assert.ok(checked >= 1918);
});

test('single-line headers cannot absorb properties, and status text matches each game', async () => {
  const poe1 = new ItemParser('poe1');
  const currency = await poe1.parse('Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: 6/20');
  assert.equal(currency.baseType, '');
  const tool = await poe1.parse('Item Class: Heist Tools\nRarity: Normal\nSteel Bracers\n--------\nItem Level: 65');
  assert.equal(tool.category, 'Steel_Bracers');
  const gear = await poe1.parse('Item Class: Gloves\nRarity: Rare\nRune Coil\nRunic Gages\n--------\nSockets: W-R G-B \r\n--------\nTwice Corrupted');
  assert.equal(gear.isModifiable, false);
  assert.deepEqual(gear.socketsPoe1, [['W', 'R'], ['G', 'B']]);
  const jewel = await new ItemParser('poe2').parse('Item Class: Jewels\nRarity: Rare\nSapphire Heart\nRuby\n--------\nUnidentified (Tier 4)');
  assert.equal(jewel.isIdentified, false);
  assert.equal(jewel.category, 'Ruby');
});

test('generic PoE2 Shields header keeps the catalog family for every attribute variant', async () => {
  const parser = new ItemParser('poe2');
  const { bases } = require(join(poe2, 'Bases.json'));
  for (const [group, category] of Object.entries({ Targes: 'Shields_str_dex', Tower_Shields: 'Shields_str', Crest_Shields: 'Shields_str_int' })) {
    for (const base of bases[group]) {
      const details = base.properties.map(p => p.name + ': ' + p.value);
      if (base.requirements) details.push('--------', 'Requires: ' + base.requirements);
      await checkHeaders(parser, 'Shields', base.name, details, category);
    }
  }
});
