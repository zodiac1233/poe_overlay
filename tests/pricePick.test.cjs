require('tsx/cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {planPriceCheck} = require('../src/main/price/item.ts');

async function picks(game, cls, base, header, ...mods) {
  const raw = ['Item Class: '+cls,'Rarity: Rare','Test',base,'--------',header,
    '--------','Item Level: 83','--------',...mods].join('\n');
  const { card } = await planPriceCheck(raw,game,1);
  assert.deepEqual(card.filters.filter(f=>f.unavailable).map(f=>f.label), []);
  return card.filters.filter(f=>f.picked).map(f=>f.key.startsWith('m-') ? f.label : f.key);
}

test('attack wands use their rolled damage and caster daggers use their spells', async()=>{
  const wand = await picks('poe1','Wands','Imbued Wand','Physical Damage: 130-180\nAttacks per Second: 1.50',
    '115% increased Physical Damage','Adds 22 to 48 Physical Damage','15% increased Attack Speed','+20 to Accuracy Rating');
  assert.ok(wand.includes('p-pdps'));
  const spells = ['75% increased Spell Damage','Adds 32 to 59 Lightning Damage to Spells','+1 to Level of all Spell Skill Gems'];
  assert.deepEqual(await picks('poe1','Rune Daggers','Platinum Kris','Physical Damage: 30-70\nAttacks per Second: 1.50', ...spells),spells);
});
test('bow movement penalties do not displace damage and boot movement speed is retained', async()=>{
  const bow = await picks('poe2','Bows','Warmonger Bow','Physical Damage: 40-60\nAttacks per Second: 1.20',
    '10% reduced Movement Speed Penalty from using Skills while moving','20% increased Physical Damage',
    '25% increased Critical Damage Bonus','+4 to Level of all Projectile Skills');
  assert.deepEqual(bow,['p-pdps','25% increased Critical Damage Bonus','+4 to Level of all Projectile Skills']);
  const boots = await picks('poe2','Boots','Secured Leggings','Armour: 35',
    '25% increased Movement Speed','+71 to maximum Life','+26% to Cold Resistance','+41% to Lightning Resistance','+5 to maximum Mana');
  assert.deepEqual(boots,['total-res','25% increased Movement Speed','+71 to maximum Life']);
});
test('maximum resistance is independent of combined ordinary resistance and outranks minor mana', async()=>{
  const shield = await picks('poe1','Shields','Titanium Spirit Shield','Energy Shield: 210',
    '+44% to Cold Resistance','+39% to Fire Resistance','+3% to maximum Fire Resistance','+12 to maximum Mana');
  assert.deepEqual(shield,['p-es','total-res','+3% to maximum Fire Resistance']);
});

test('chaos attack wands and elemental hit bows retain damage filters', async()=>{
  const wand = await picks('poe1','Wands','Imbued Wand','Physical Damage: 30-40\nChaos Damage: 90-114\nAttacks per Second: 1.50',
    'Adds 90 to 114 Chaos Damage');
  assert.ok(wand.includes('p-dps'));
  const bow = await picks('poe1','Bows','Spine Bow','Physical Damage: 30-40\nElemental Damage: 150-280\nAttacks per Second: 1.50',
    'Adds 150 to 280 Fire Damage','+10% to Damage over Time Multiplier');
  assert.ok(bow.includes('p-edps'));
});

test('local Spirit contributes its tier once to the sceptre total',async()=>{
  const raw = ['Item Class: Sceptres','Rarity: Rare','Test','Shrine Sceptre','--------','Spirit: 150',
    '--------','Item Level: 85','--------','{ Prefix Modifier "Test" (Tier: 1) }','50% increased Spirit'].join('\n');
  const {card} = await planPriceCheck(raw,'poe2',1);
  const total = card.filters.find(f=>f.key==='p-spirit');
  assert.equal(total.propertyTiers?.[0].tier,1);
  assert.ok(total.picked);
  assert.ok(card.filters.find(f=>f.label==='50% increased Spirit').secondary);
});
