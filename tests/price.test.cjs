// Offline fixtures for the full clipboard -> price plan -> Trade request path.
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { buildRequest, tradeUrls, SelectionError } = require('../src/main/price/query.ts');
const { parseRoll } = require('../src/main/price/catalog.ts');
const { suggestedRange, adjustValue, selectedByRule, groupedCurrencies, baseItemPick } = require('../src/shared/price.ts');

function copy(cls, rarity, name, ...blocks) {
  return [`Item Class: ${cls}\nRarity: ${rarity}\n${name}`, ...blocks].join('\n--------\n');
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
function queryFor(plan, ...keys) {
  const filters = keys.map(k => {
    const f = find(plan, k);
    return { key: f.key, ...suggestedRange(f, 10) };
  });
  return buildRequest(plan, selection(plan, { filters })).body.query;
}

test('leveling gear uses an optional exact upper requirement independent of item level', async () => {
  for (const [game, requirement, level] of [
    ['poe1', 'Requirements:\nLevel: 64 (unmet)\nDex: 95', 64],
    ['poe2', 'Requires: Level 28, 57 (augmented) Str', 28],
    ['poe2', 'Requires Level 1', 1]
  ]) {
    const plan = await planPriceCheck(copy('Rings', 'Rare', 'Havoc Eye\nIron Ring',
      requirement, 'Item Level: 86', '+15 to maximum Life'), game, 1);
    const row = find(plan, 'p-lvl');
    assert.ok(!row.picked);
    assert.deepEqual(suggestedRange(row, 30), { max: level });
    assert.equal(buildRequest(plan, selection(plan)).body.query.filters.req_filters, undefined);
    const { filters } = queryFor(plan, 'p-lvl', 'p-ilvl');
    assert.deepEqual(filters.req_filters.filters.lvl, { max: level });
    assert.deepEqual(filters[game === 'poe2' ? 'type_filters' : 'misc_filters'].filters.ilvl, { min: game === 'poe2' ? 82 : 85 });
    for (const range of [{ max: 101 }, { max: 0 }, { max: 4.5 }, { min: 1, max: 29 }]) {
      assert.throws(() => buildRequest(plan, selection(plan, { filters: [{ key: row.key, ...range }] })), SelectionError);
    }
  }
});

test('unique items skip the leveling filter but retain their item level in both games', async () => {
  for (const [game, requirement] of [['poe1', 'Requirements:\nLevel: 42'], ['poe2', 'Requires: Level 42']]) {
    const plan = await planPriceCheck(copy('Rings', 'Unique', 'The Taming\nPrismatic Ring',
      requirement, 'Item Level: 80', '+19% to all Elemental Resistances'), game, 1);
    assert.ok(!plan.card.filters.some(f => f.key === 'p-lvl'));
    assert.ok(!plan.targets.has('p-lvl'));
    assert.equal(find(plan, 'p-ilvl').value, 80);
  }
});

test('required level cutoff excludes 65 and above and never infers a missing requirement', async () => {
  for (const [game, text] of [
    ['poe1', copy('Rings', 'Unique', 'Rare Name\nIron Ring', 'Requirements:\nLevel: 65', 'Item Level: 40')],
    ['poe2', copy('Rings', 'Normal', 'Iron Ring', 'Requires: Level 80, 84 Dex', 'Item Level: 42')],
    ['poe2', copy('Rings', 'Normal', 'Iron Ring', 'Requires: 19 Str', 'Item Level: 28')],
    ['poe1', copy('Skill Gems', 'Gem', 'Fireball', 'Level: 14', 'Item Level: 50')]
  ]) {
    const plan = await planPriceCheck(text, game, 3);
    assert.ok(!plan.targets.has('p-lvl'));
  }
});

const bow = copy('Bows', 'Rare', 'Wind Flight\nGemini Bow',
  'Quality: +20% (augmented)\nPhysical Damage: 200-300 (augmented)\nElemental Damage: 12-18 (fire), 1-49 (lightning)\nCritical Hit Chance: 8.4%\nAttacks per Second: 1.60',
  'Requirements:\nLevel: 79', 'Sockets: S S S ', 'Item Level: 85', '36% increased Physical Damage (rune)',
  '{ Prefix Modifier "Cruel" (Tier: 2) }\n120(115-129)% increased Physical Damage\n{ Suffix Modifier "of the Hunt" (Tier: 1) }\n+4(4-4) to Level of all Projectile Skills\n{ Fractured Suffix Modifier "of Speed" (Tier: 3) }\n14(12-14)% increased Attack Speed (fractured)',
  'Fractured Item', 'Note: ~price 100 divine');

test('PoE2 bow properties use current damage, never double-count runes or quality', async () => {
  const p = await planPriceCheck(bow.replace(/\n/g, '\r\n'), 'poe2', 17);
  assert.equal(p.card.itemLevel, 85);
  assert.equal(p.card.base, 'Gemini Bow');
  assert.equal(find(p, 'p-pdps').value, 400);
  assert.equal(find(p, 'p-edps').value, 64);
  assert.equal(find(p, 'p-dps').value, 464);
  assert.equal(find(p, 'p-rune_sockets').value, 3);
  assert.equal(find(p, /of all Projectile/).tier, 1);
  assert.equal(find(p, /Attack Speed/).source, 'fractured');
  assert.equal(find(p, /Attack Speed/).tier, 3);
  assert.equal(find(p, /36%/).source, 'rune');
  const request = buildRequest(p, selection(p));
  const { query } = request.body;
  assert.equal(query.filters.type_filters.filters.category.option, 'weapon.bow');
  assert.deepEqual(query.filters.equipment_filters.filters, { pdps: { min: 360 }, rune_sockets: { min: 3 } });
  assert.equal(query.stats[0].filters.length, 1);
  assert.deepEqual(query.stats[0].filters[0].value, { min: 4 });
  assert.equal(query.filters.misc_filters.filters.corrupted.option, 'false');
  assert.doesNotMatch(JSON.stringify(request), /Wind Flight|Gemini Bow|Note:|100 divine|Armour/);
  assert.equal(buildRequest(p, selection(p, {exactBase: true})).body.query.type, 'Gemini Bow');
  assert.deepEqual(queryFor(p, 'p-ilvl', 'p-quality').filters.type_filters.filters.ilvl, {min: 82});
});

test('real item classes outrank names, and item IDs distinguish local and accessory rolls', async () => {
  for (const game of ['poe1', 'poe2']) {
    const local = await planPriceCheck(copy('Bows', 'Rare', 'Test\nShort Bow', 'Item Level: 83', 'Adds 11 to 26 Fire Damage'), game, 1);
    const global = await planPriceCheck(copy('Rings', 'Rare', 'Winter\nIron Ring', 'Item Level: 84', 'Adds 11 to 26 Fire Damage'), game, 2);
    const dmg = find(local, /Adds/);
    assert.equal(dmg.value, 18.5);
    assert.equal(local.targets.get(dmg.key).id, 'explicit.stat_709508406');
    assert.notEqual(global.targets.get(find(global, /Adds/).key)?.id, 'explicit.stat_709508406');
    const boots = await planPriceCheck(copy('Boots', 'Magic', 'Crackling Daggerfoot Shoes of Haste',
      'Item Level: 84', '30% increased Movement Speed'), 'poe2', 3);
    assert.equal(boots.card.base, 'Daggerfoot Shoes');
    assert.equal(boots.category, 'armour.boots');
  }
});

test('PoE1 links, quality, ilvl, corruption and stat thresholds use PoE1 groups', async () => {
  const p = await planPriceCheck(copy('Body Armours','Rare','Demo\nAstral Plate',
    'Armour: 1042 (augmented)\nQuality: +28%','Sockets: R-G-B-B-R-W ', 'Item Level: 87',
    '{ Prefix Modifier "Strong" (Tier: 1) }\n+119(110-129) to maximum Life',
    'Corrupted'), 'poe1', 12);
  const { filters, stats } = queryFor(p, 'p-links', 'p-sockets', 'p-ar', 'p-ilvl', 'p-quality', /maximum Life/);
  assert.deepEqual(filters.socket_filters.filters, { links: { min: 6 }, sockets: { min: 6 } });
  assert.deepEqual(filters.armour_filters.filters.ar, { min: 937 });
  assert.deepEqual(filters.misc_filters.filters.ilvl, { min: 87 });
  assert.deepEqual(filters.misc_filters.filters.quality, { min: 28 });
  assert.equal(filters.misc_filters.filters.corrupted.option, 'false');
  assert.deepEqual(stats[0].filters, [{id:'explicit.stat_3299347043', value:{min:110}}]);
  assert.equal(buildRequest(p, selection(p, { includeCorrupted: true, filters: [] })).body.query.filters.misc_filters, undefined);
});

test('tiers and ranks, combined rolls and pseudo totals retain provenance without counting twice', async () => {
  const item = copy('Helmets', 'Rare', 'Thunder Peak\nIron Hat', 'Item Level: 80',
    '{ Prefix Modifier "First" (Tier: 1) }\n12(11-13)% increased Rarity of Items found\n{ Suffix Modifier "Second" (Tier: 2) }\n9(8-10)% increased Rarity of Items found\n{ Master Crafted Suffix Modifier "of Ice" (Rank: 3) }\n+35% to Cold Resistance (crafted)\n{ Suffix Modifier "of Flame" (Tier: 1) }\n+40% to Fire Resistance\n{ Implicit Modifier }\n+8% to all Elemental Resistances (implicit)');
  const p = await planPriceCheck(item, 'poe1', 1);
  const combined = find(p, /Rarity/);
  assert.equal(combined.value, 21);
  assert.equal(combined.tier, undefined);
  assert.deepEqual(combined.contributors.map(o => o.tier), [1, 2]);
  const crafted = find(p, /Cold Resistance/);
  assert.equal(crafted.rank, 3);
  assert.equal(crafted.tier, undefined);
  assert.equal(crafted.source, 'crafted');
  assert.equal(find(p, 'total-res').value, 99);
  assert.deepEqual(queryFor(p, 'total-res').stats[0].filters, [
    { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 89 } }
  ]);
  assert.equal(p.card.filters.filter(f => f.picked && /Resistance/.test(f.label)).length, 0);
});

test('inferred tiers require matching names, side, effect and unanimous tiers', async () => {
  const item = copy('Rings', 'Rare', 'Dream Spark\nIron Ring', 'Item Level: 80',
    '{ Suffix Modifier "of Heat" }\n+38(36-40)% to Fire Resistance');
  const tier = { tier_name: 'of Heat', text_plain: '70 +(36-40)% to Fire Resistance' };
  const sections = [{side:'suffix', mods:[{tiers:[tier, {tier_name:'different'}]}]}];
  const get = async () => find(await planPriceCheck(item, 'poe2', 1, async () => sections), /Fire Resistance/);
  let f = await get();
  assert.equal(f.tier, 2);
  assert.ok(f.inferred);
  sections[0].mods.push({tiers:[tier]});
  assert.equal((await get()).tier, undefined);
});

test('negative, reversed, midpoint, lower-is-better, and discrete roll ranges', () => {
  const roll = parseRoll('+14(-25-50)% to Life, 7(15--15)% reduced, +4.4(3.81-4.4)%');
  assert.deepEqual([...roll.ranges.values()], [[-25,50], [15,-15], [3.81,4.4]]);
  assert.equal(roll.label, '+14% to Life, 7% reduced, +4.4%');
  assert.deepEqual(suggestedRange({value:-30},10), {min:-33});
  assert.deepEqual(suggestedRange({value:-30,direction:-1},10), {max:-27});
  assert.deepEqual(suggestedRange({value:1.21,step:0.01,direction:-1},10), {max:1.34});
  assert.deepEqual(suggestedRange({value:1,fixed:true},10), {min:1});
  assert.deepEqual(suggestedRange({value:1},10), {min:1});
  assert.deepEqual(suggestedRange({value:-1,direction:-1},10), {max:-1});
  assert.deepEqual(suggestedRange({value:0.1,step:0.1},25), {min:0.1});
  assert.deepEqual(suggestedRange({value:15,direction:0},10), {min:15,max:15});
  assert.deepEqual(suggestedRange({value:111,bounds:{min:110,max:119}},10), {min:110});
  assert.deepEqual(suggestedRange({value:0.33,step:0.01},0), {min:0.33});
  assert.equal(adjustValue(1.27,-9,0.01,true),1.17);
  assert.equal(adjustValue(29,4,1,false),30);
});

test('negative rolls invert the correct side of an increased stat when sent to Trade', async () => {
  const p = await planPriceCheck(copy('Rings', 'Rare', 'Still\nIron Ring', 'Item Level: 83', '10% reduced Attack Speed'), 'poe1', 0);
  const row = find(p,/reduced/);
  assert.equal(row.direction,-1);
  const [filter] = queryFor(p,/reduced/).stats[0].filters;
  assert.deepEqual(filter.value, { min:-11 });
});

test('exact option IDs allow passive anointments in both editions', async () => {
  for (const [game, name] of [['poe1','Mind Drinker'],['poe2','Cooked']]) {
    const p = await planPriceCheck(copy('Amulets','Rare','Dawn\nGold Amulet','Item Level: 81','Allocates '+name+' (enchant)'),game,1);
    const [filter] = queryFor(p,/Allocates/).stats[0].filters;
    assert.match(filter.id, /^enchant\.stat_2954116742\|\d+$/);
    assert.equal(filter.value, undefined);
  }
});

test('maps, waystones, uncut gems and unidentified bases do not submit display suffixes as trade names', async () => {
  const map = await planPriceCheck(copy('Maps','Magic','Armoured Map (Tier 2)','Item Level: 71','Monster Level: 69'), 'poe1', 5);
  const m = buildRequest(map,selection(map)).body.query;
  assert.deepEqual(m.type,{discriminator:'map',option:'Map'});
  assert.deepEqual(m.filters.map_filters.filters.map_tier, {min: 2, max: 2});
  assert.ok(!map.card.filters.some(f=>f.label.startsWith('Monster Level')));
  const stone = await planPriceCheck(copy('Waystones','Rare','Delta\nWaystone (Tier 12)','Waystone Tier: 12','Item Level: 81'), 'poe2', 5);
  const w = buildRequest(stone,selection(stone)).body.query;
  assert.equal(w.type,'Waystone');
  assert.deepEqual(w.filters.map_filters.filters.map_tier, {min: 12, max: 12});
  const gem = await planPriceCheck(copy('Uncut Skill Gems','Currency','Uncut Skill Gem (Level 16)','Corrupted','Right Click to engrave a Skill Gem.'), 'poe2',5);
  const q = buildRequest(gem,selection(gem)).body.query;
  assert.equal(q.type,'Uncut Skill Gem');
  assert.equal(q.filters.misc_filters.filters.gem_level.min,16);
  const unid = await planPriceCheck(copy('Amulets','Unique','Gold Amulet','Item Level: 86','Unidentified (Tier 4)'), 'poe2',5);
  const x = buildRequest(unid,selection(unid)).body.query;
  assert.equal(x.type,'Gold Amulet');
  assert.equal(x.filters.type_filters.filters.rarity.option,'unique');
  assert.equal(x.filters.misc_filters.filters.identified.option,'false');
  assert.equal(x.filters.misc_filters.filters.unidentified_tier.min, 4);
});

test('named unique, currency and pasted text never become arbitrary query IDs or URLs', async () => {
  const p = await planPriceCheck(copy('Rings','Unique',"Ventor's Gamble\nGold Ring",'Item Level: 85','+10 to maximum Life'), 'poe1', 13);
  const { body } = buildRequest(p,selection(p));
  assert.equal(body.query.name,"Ventor's Gamble");
  assert.equal(body.query.type,'Gold Ring');
  assert.equal(body.query.stats[0].filters.length,0);
  const orb = await planPriceCheck(copy('Stackable Currency','Currency','Divine Orb','Stack Size: 1/20'), 'poe2',13);
  const request = buildRequest(orb,selection(orb,{league:'Conquerors of Wraeclast'}));
  const urls = tradeUrls(request);
  assert.equal(urls.search,'https://www.pathofexile.com/api/trade2/search/Conquerors%20of%20Wraeclast');
  const url = new URL(urls.open);
  assert.equal(url.origin,'https://pathofexile2.com');
  assert.equal(url.pathname.split('/').slice(0,-1).join('/'),'/trade/search/poe2/Conquerors%20of%20Wraeclast');
  const decoded = require('node:zlib').gunzipSync(Buffer.from(url.pathname.split('/').at(-1), 'base64url'));
  assert.deepEqual(JSON.parse(decoded),request.body.query);
  assert.equal(request.body.query.type,'Divine Orb');
  const path = tradeUrls(buildRequest(p,selection(p)));
  assert.equal(new URL(path.open).pathname,'/trade/search/Standard');
  assert.equal(path.search,'https://www.pathofexile.com/api/trade/search/Standard');
});

test('invalid items, skipped lines, stale UI edits and invalid ranges are refused before transport', async () => {
  for (const invalid of ['', 'paste text', bow+'\n'+bow, 'x'.repeat(33000), null]) {
    await assert.rejects(planPriceCheck(invalid,'poe2',1));
  }
  const p = await planPriceCheck(copy('Bows','Rare','Short\nShort Bow','Item Level: 78','+21 to a completely unlisted stat'), 'poe2',3);
  const skipped = find(p,/unlisted/);
  assert.ok(skipped.unavailable);
  assert.equal(skipped.picked,undefined);
  const row = {key:'p-ilvl',min:70};
  for (const invalid of [{revision:4},{league:'unknown'},{status:'ignore'}, {filters:[{key:skipped.key}]},
    {filters:[row,row]}, {filters:[{key:'p-ilvl',min:70,max:69}]}, {filters:[{key:'p-ilvl',max:NaN}]},
    {filters:[{key:'p-ilvl',min:-1}]}, {filters:[{key:'p-ilvl'}]}, {filters:[{key:'bogus'}]}]) {
    assert.throws(()=>buildRequest(p,selection(p,invalid)), SelectionError);
  }
});

test('PoE2 suggested projectile chance stays above whole-projectile thresholds', async () => {
  for (const [value, min] of [[90,81],[100,100],[105,100],[150,135],[200,200]]) {
    const p = await planPriceCheck(copy('Bows', 'Rare', 'Blight Song\nWarmonger Bow',
      'Physical Damage: 150-250\nAttacks per Second: 1.20', 'Item Level: 83',
      value + '% Surpassing chance to fire an additional Projectile'), 'poe2', 1);
    const row = find(p,/Surpassing/);
    assert.ok(row.picked);
    assert.deepEqual(suggestedRange(row,10),{min});
    assert.deepEqual(queryFor(p,/Surpassing/).stats[0].filters,[{id:'explicit.stat_1347539079',value:{min}}]);
  }
  const split = await planPriceCheck(copy('Bows','Rare','Dawn\nWarmonger Bow','Item Level: 83',
    '50% Surpassing chance to fire an additional Projectile\n55% Surpassing chance to fire an additional Projectile'), 'poe2', 1);
  assert.deepEqual(suggestedRange(find(split,/Surpassing/),10), {min:100});
});

test('only a corroborated weapon heading can correct a failed magic handedness lookup', async () => {
  const axe = await planPriceCheck(copy('One Hand Axes','Magic','Shadow Axe of Haste',
    'Two Handed Axe\nPhysical Damage: 25-58\nAttacks per Second: 1.22','Item Level: 55'), 'poe1', 4);
  assert.equal(axe.card.base, 'Shadow Axe');
  assert.equal(axe.category, 'weapon.twoaxe');
  const other = await planPriceCheck(copy('One Hand Axes','Magic','Shadow Axe of Haste',
    'Two Handed Sword\nPhysical Damage: 25-58\nAttacks per Second: 1.22','Item Level: 55'), 'poe1', 4);
  assert.equal(other.card.base, '');
  assert.equal(other.category, 'weapon.oneaxe');
});

test('tablet uses and relic filters use the correct PoE2 type and stat sources', async () => {
  const tablet = await planPriceCheck(copy('Tablet','Rare','Dawn Call\nRitual Tablet','Item Level: 80',
    '{ Implicit Modifier }\nAdds Ritual Altars to a Map\n10 uses remaining',
    '{ Prefix Modifier "Test" }\n15(12-18)% increased Experience gain in Map'), 'poe2', 2);
  assert.deepEqual(queryFor(tablet, /Ritual Altars/, /Experience gain/).stats[0].filters, [
    {id:'implicit.stat_3166002380',value:{min:10,max:10}},
    {id:'explicit.stat_57434274',value:{min:13}}
  ]);
  const relic = await planPriceCheck(copy('Relics','Magic','Urn Relic of Eluding','Item Level: 45',
    '+0.7 metres to Dodge Roll distance\n9% increased Honour restored'), 'poe2', 3);
  assert.deepEqual(queryFor(relic, /Dodge Roll/, /Honour/).stats[0].filters, [
    {id:'sanctum.stat_1040593638', value:{min:0.6}},
    {id:'sanctum.stat_1583320325', value:{min:8}}
  ]);
});

test('tablet usage defaults to an editable exact count without forcing an exact base', async () => {
  for (const [cls,block,count] of [
    ['Tablet','{ Implicit Modifier }\nAdds Vaal Beacons to a Map\n10 uses remaining',10],
    ['Tablets','Adds Vaal Beacons to a Map\n1 use remaining (implicit)',1],
    ['Tablet','Adds Vaal Beacons to a Map (implicit)\n4 uses remaining',4]
  ]) {
    const plan = await planPriceCheck(copy(cls,'Rare','Otherworldly Judgment\nTemple Tablet','Item Level: 80',block),'poe2',1);
    const uses = find(plan,/Vaal Beacons/);
    assert.equal(uses.picked,true);
    assert.deepEqual(suggestedRange(uses,30),{min:count,max:count});
    const query = buildRequest(plan,selection(plan)).body.query;
    assert.equal(query.type,undefined);
    assert.equal(query.filters.type_filters.filters.category.option,'map.tablet');
    assert.deepEqual(query.stats[0].filters,[{id:'implicit.stat_3035440454',value:{min:count,max:count}}]);
    const edited = buildRequest(plan,selection(plan,{filters:[{key:uses.key,min:1}]})).body.query;
    assert.deepEqual(edited.stats[0].filters[0].value,{min:1});
  }
});

test('advanced variable-word ranges preserve the chosen skill and timeless seed', async () => {
  const amulet = await planPriceCheck(copy('Amulets', 'Unique', "Replica Dragonfang's Flight\nOnyx Amulet",
    'Item Level: 81', '+3 to Level of all Defiance Banner(Fireball-Mana-Infused Staff) Gems'), 'poe1', 2);
  assert.deepEqual(queryFor(amulet,/Defiance Banner/).stats[0].filters,
    [{id:'explicit.indexable_skill_242',value:{min:3}}]);
  const jewel=await planPriceCheck(copy('Jewels', 'Unique', 'Elegant Hubris\nTimeless Jewel', 'Item Level: 85',
    '{ Unique Modifier }\nCommissioned 34567(2000-160000) coins to commemorate Cadiro(Cadiro-Victario)\nPassives in radius are Conquered by the Eternal Empire'), 'poe1', 3);
  assert.deepEqual(queryFor(jewel,/Cadiro/).stats[0].filters,
    [{id:'explicit.pseudo_timeless_jewel_cadiro',value:{min:34567,max:34567}}]);
});


test('maps use displayed pack size, quantity and waystone properties without locking incidental affixes', async () => {
  const map = await planPriceCheck(copy('Maps','Rare','Cloud Rush\nMap (Tier 14)',
    'Monster Pack Size: +30% (augmented)\nItem Quantity: +80%\nItem Rarity: +40%',
    'Item Level: 81', '{ Prefix Modifier "Sharp" (Tier: 1) }\n25% increased Monster Damage'), 'poe1', 1);
  const normal = buildRequest(map, selection(map)).body.query;
  assert.deepEqual(normal.filters.map_filters.filters.map_iiq, {min:72});
  assert.deepEqual(normal.filters.map_filters.filters.map_packsize, {min:27});
  assert.deepEqual(normal.stats[0].filters, []);
  const stone = await planPriceCheck(copy('Waystones','Rare','Test\nWaystone (Tier 15)',
    'Pack Size: +40%\nRevives Available: 2\nMonster Effectiveness: +10%\nMonster Rarity: +20%\nWaystone Drop Chance: +100%\nGold Found: +20%',
    'Item Level: 82'), 'poe2', 2);
  assert.deepEqual(buildRequest(stone,selection(stone)).body.query.filters.map_filters.filters, {
    map_tier:{min:15,max:15}, map_bonus:{min:90}, map_packsize:{min:36}
  });
  assert.deepEqual(queryFor(stone, 'p-map_revives', 'p-map_rare_monsters', 'p-map_magic_monsters', 'p-map_gold').filters.map_filters.filters, {
    map_revives:{min:2}, map_rare_monsters:{min:18}, map_magic_monsters:{min:9}, map_gold:{min:18}
  });
});

test('pure and hybrid tiers stay distinct when the search uses a combined roll', async () => {
  for (const game of ['poe1','poe2']) {
    const data = game === 'poe1' ? require('../data/poe1/PoE1Modifiers/Bows.json') :
      require('../data/poe2/Rise of the Abyssal/Bows.json');
    const mods = data.filter(m=>m.domain==='normal' && m.side==='prefix');
    const base = game === 'poe1' ? 'Spine Bow' : 'Warmonger Bow';
    const plan = lines => planPriceCheck(copy('Bows','Rare','Test\n'+base,'Item Level: 84',lines),game,1,
      async () => [{domain:'normal',side:'prefix',mods}]);
    const pure = '{ Prefix Modifier "Merciless" (Tier: 1) }\n175% increased Physical Damage';
    const hybrid = '{ Prefix Modifier "Dictator\'s" (Tier: 1) }\n78% increased Physical Damage\n+180 to Accuracy Rating';
    const both = await plan(pure+'\n'+hybrid);
    const row = find(both,/175%/);
    assert.equal(row.value,253);
    assert.equal(row.tierGroups.length,2);
    assert.deepEqual(row.tierGroups.map(g=>[g.choices[0].min,g.choices[0].max]).sort(),[[170,179],[75,79]]);
    const [one,two] = row.rules.map(({id})=>({properties:false,thresholds:{[id]:3}}));
    for (const [lines,expected] of [[pure,[true,false]],[hybrid,[false,true]],
      ['78% increased Physical Damage',[false,false]],[pure.replace('Tier: 1','Tier: 4'),[false,false]]]) {
      const single = find(await plan(lines),/increased Physical Damage/);
      assert.deepEqual([one,two].map(rule=>selectedByRule(single,rule)),expected);
    }
    const query = buildRequest(both,selection(both,{filters:[{key:row.key,min:245,max:258}]}));
    assert.deepEqual(query.body.query.stats[0].filters[0].value,{min:245,max:258});
  }
});

test('ordinary socket counts stay out of filters, corrupted and exceptional counts remain', async () => {
  for (const game of ['poe1','poe2']) {
    const poe2 = game === 'poe2';
    const base = poe2 ? 'Warmonger Bow' : 'Spine Bow';
    const sockets = poe2 ? 'S S' : 'G-G-G-G-G-G';
    for (const [extra,corrupted] of [[false,false],[true,false],[false,true]]) {
      const text = copy('Bows','Rare','Test\n'+base,'Sockets: '+sockets+(extra ? poe2 ? ' S' : ' G' : ''),
        'Item Level: 85',corrupted ? 'Corrupted' : '30% increased Physical Damage');
      const plan = await planPriceCheck(text,game,1);
      const count = find(plan,poe2?'p-rune_sockets':'p-sockets');
      assert.equal(count.hiddenSocketCount,!extra && !corrupted);
      if (count.hiddenSocketCount) assert.ok(!count.picked);
      if (!poe2) assert.equal(find(plan,'p-links').value,6);
    }
  }
});

test('combined trade searches use the pair native to each game only when both switches are on', async () => {
  for (const [game, pair, separate] of [['poe2', 'exalted', 'chaos'], ['poe1', 'chaos', 'exalted']]) {
    const plan = await planPriceCheck(copy('Rings', 'Rare', 'Havoc Eye\nIron Ring', 'Item Level: 52'),game,1);
    const options = units => groupedCurrencies(game, units).map(currencies => {
      const currency = currencies.length === 1 ? currencies[0] : undefined;
      const { query } = buildRequest(plan, selection(plan, { currencies, currency })).body;
      return query.filters.trade_filters.filters.price?.option;
    });
    assert.deepEqual(options([]), [undefined]);
    assert.deepEqual(options(['divine']), ['divine']);
    assert.deepEqual(options([pair, separate]), [pair, separate]);
    assert.deepEqual(options([pair, 'divine']), [pair + '_divine']);
    assert.deepEqual(options(['divine', 'exalted', 'chaos']), [pair + '_divine', separate]);
    assert.deepEqual(options(['divine', separate]), ['divine', separate]);
  }
});

test('open slots count hybrid headers once, include special affixes, and use the empty-mod Trade stats', async () => {
  const hybrid = '{ Prefix Modifier "Hybrid" }\n20% increased Physical Damage\n+30 to Accuracy Rating';
  const suffix = '{ Fractured Suffix Modifier "of Speed" }\n10% increased Attack Speed (fractured)';
  for (const game of ['poe1','poe2']) {
    const plan = await planPriceCheck(copy('Bows','Rare','Blood Song\nShort Bow','Item Level: 80',
      hybrid + '\n' + suffix),game,1);
    const open = plan.card.filters.filter(f => f.openAffix);
    assert.deepEqual(open.map(f => f.value), [2,2]);
    assert.ok(open.every(f => f.secondary && !f.picked));
    const filters = [{ key: open[0].key, min: 1 }, { key: open[1].key, min: 0, max: 2 }];
    assert.deepEqual(buildRequest(plan, selection(plan,{filters})).body.query.stats[0].filters, [
      { id:'pseudo.pseudo_number_of_empty_prefix_mods', value:{min:1} },
      { id:'pseudo.pseudo_number_of_empty_suffix_mods', value:{min:0,max:2} }
    ]);
    for (const min of [-1, 0.5, undefined]) assert.throws(() =>
      buildRequest(plan, selection(plan,{filters:[{ key:open[0].key, min }]})), SelectionError);
    const plain = await planPriceCheck(copy('Rings','Rare','Havoc Eye\nIron Ring','Item Level: 71','+22 to maximum Life'),game,1);
    assert.equal(find(plain,'p-open-prefix').value, undefined);
  }
  const jewel = await planPriceCheck(copy('Jewels','Rare','Bitter Song\nRuby','Item Level: 80',suffix),'poe2',1);
  assert.equal(find(jewel,'p-open-prefix').value,2);
  assert.equal(find(jewel,'p-open-suffix').value,1);
  const magic = await planPriceCheck(copy('Bows','Magic','Warmonger Bow of Speed','Item Level: 80',
    '+1 Suffix Modifier allowed (implicit)',suffix),'poe2',1);
  assert.equal(find(magic,'p-open-suffix').value,1);
});

test('rarity can be locked or relaxed independently of the exact base and preset', async () => {
  for (const game of ['poe1','poe2']) {
    for (const [rarity, name] of [['Normal','Utility Belt'], ['Magic','Iron Ring of the Ice'], ['Rare','Stone Loop\nIron Ring']]) {
      const plan = await planPriceCheck(copy(rarity==='Normal'?'Belts':'Rings',rarity,name,'Item Level: 83'), game, 1);
      for (const exactBase of [true,false]) {
        const query = exactRarity => buildRequest(plan,selection(plan,{exactRarity,exactBase,baseItem:!exactRarity})).body.query;
        assert.equal(query(true).filters.type_filters.filters.rarity.option,rarity.toLowerCase());
        assert.equal(query(false).filters.type_filters.filters.rarity.option,'nonunique');
        assert.equal(query(true).type,query(false).type);
      }
    }
  }
});

test('Base item selects fractures and Bloodforged affixes or top magic tiers and keeps rarity when scope changes', async () => {
  const rare = await planPriceCheck(copy('Bows','Rare','Stone Shot\nWarmonger Bow','Item Level: 83',
    '{ Fractured Prefix Modifier "Flaring" (Tier: 5) }\nAdds 19 to 81 Physical Damage (fractured)\n' +
    '{ Suffix Modifier "of Blood" }\nAlways Poison on Hit with Attacks\n' +
    '{ Prefix Modifier "Merciless" (Tier: 1) }\n170% increased Physical Damage'),'poe2',1);
  const filters = rare.card.filters.filter(f => baseItemPick(f, rare.card.rarity))
    .map(f => ({key:f.key,...suggestedRange(f,10)}));
  const query = buildRequest(rare,selection(rare,{baseItem:true, exactBase:true, filters})).body.query;
  assert.equal(query.type, 'Warmonger Bow');
  assert.equal(query.filters.type_filters.filters.rarity.option, 'rare');
  assert.deepEqual(query.stats[0].filters.map(f => f.id),['explicit.stat_1940865751','explicit.stat_3954735777']);
  for (const game of ['poe1','poe2']) {
    const magic = await planPriceCheck(copy('Rings','Magic','Iron Ring of the Ice','Item Level: 80',
      '{ Suffix Modifier "of the Ice" (Tier: 2) }\n+35% to Cold Resistance\n' +
      '{ Prefix Modifier "Stout" (Tier: 3) }\n+20 to maximum Life'), game,1);
    const chosen = magic.card.filters.filter(f => baseItemPick(f, magic.card.rarity));
    assert.ok(chosen.some(f => f.key === 'p-ilvl'));
    assert.deepEqual(chosen.filter(f => f.key !== 'p-ilvl').map(f => f.tier), [2]);
    assert.ok(baseItemPick({...chosen.find(f => f.tier),tier:1},'Magic'));
    const byClass = buildRequest(magic,selection(magic,{baseItem:true,exactBase:false})).body.query;
    assert.equal(byClass.type, undefined);
    assert.equal(byClass.filters.type_filters.filters.category.option, 'accessory.ring');
    assert.equal(byClass.filters.type_filters.filters.rarity.option, 'magic');
    assert.equal(buildRequest(magic,selection(magic)).body.query.filters.type_filters.filters.rarity.option,'nonunique');
  }
});

test('preview edits reuse only the same item scope and tier snapshot', async () => {
  const mods = require('../data/poe2/Rise of the Abyssal/Bows.json')
    .filter(m => m.side === 'prefix' && m.domain === 'normal');
  let reads = 0;
  const snapshot = [{ domain: 'normal', side: 'prefix', get mods() { reads++; return mods; } }];
  const plan = (name, revision, data = snapshot) => planPriceCheck(
    copy('Bows', 'Rare', name + '\nWarmonger Bow', 'Item Level: 84',
      '{ Prefix Modifier "Merciless" (Tier: 1) }\n175% increased Physical Damage'),
    'poe2', revision, async () => data);
  const first = await plan('Swift Star', 1);
  const before = reads;
  const edited = await plan('Swift Star', 2);
  assert.ok(before > 0 && first.card.pickOptions.length > 0);
  assert.equal(reads, before);
  assert.deepEqual(edited.card, { ...first.card, revision: 2 });
  await plan('Swift Storm', 3);
  assert.ok(reads > before);
  const empty = await plan('Swift Storm', 4, []);
  assert.deepEqual(empty.card.pickOptions, []);
});

test('Price Check has tiers with Craft disabled and preserves partial overlay catalogs', async t => {
  const { priceTierReader } = require('../src/main/price/tierReader.ts');
  const { ModifierDatabase } = require('../src/main/modifier-database.ts');
  const { join } = require('node:path');
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  for (const game of ['poe1', 'poe2']) {
    const dir = join(__dirname, '..', 'data', game, game === 'poe1' ? 'PoE1Modifiers' : 'Rise of the Abyssal');
    const filtered = new ModifierDatabase(dir, false, game);
    await filtered.loadAsyncFiltered(['Rings']);
    for (const shared of [filtered, null]) {
      let lookups = 0;
      const read = priceTierReader(game, () => { lookups++; return dir; }, shared);
      assert.equal(lookups, 0);
      if (shared) {
        assert.ok((await read('Rings')).length);
        assert.equal(lookups, 0);
      }
      const raw = copy('Bows','Rare','Test\n'+(game === 'poe1' ? 'Spine Bow' : 'Warmonger Bow'),
        'Item Level: 84','{ Prefix Modifier "Merciless" (Tier: 1) }\n175% increased Physical Damage');
      const result = await planPriceCheck(raw, game, 1, read);
      assert.ok(result.card.pickOptions.length);
      assert.ok(find(result, /175%/).tierGroups.length);
      await read('Bows');
      assert.equal(lookups, 1);
    }
    assert.deepEqual(await filtered.getModifiersForCategory('Bows'), []);
  }
});

test('plain unique jewels keep catalogued text-only options but ignore prose', async()=>{
  for(const [game,name,line,id] of [
    ['poe1','Forbidden Flame\nCrimson Jewel','Allocates Unstoppable if you have the matching modifier on Forbidden Flesh','explicit.stat_1190333629|5819'],
    ['poe2','From Nothing\nDiamond','Passives in Radius of Chaos Inoculation can be Allocated\nwithout being connected to your tree','explicit.stat_2422708892|56349'],
    ['poe2','Megalomaniac\nDiamond','Allocates Cooked','explicit.stat_2954116742|56776']
  ]) {
    const item=await planPriceCheck(copy('Jewels','Unique',name,'Item Level: 82',line,'A piece of flavour text.'),game,1);
    const mods=item.card.filters.filter(f=>f.source==='explicit');
    assert.equal(mods.length,1);
    assert.equal(queryFor(item,mods[0].key).stats[0].filters[0].id,id);
  }
});
test('The Taming unequal Wind Skills rolls use a single presence-only filter',async()=>{
  const item=await planPriceCheck(copy('Rings','Unique','The Taming\nPrismatic Ring','Item Level: 80',
    '{ Unique Modifier }\nWind Skills which can be boosted by Elemental Ground Surfaces have:\n28(25-50)% chance to count as being boosted by Ignited Ground,\n48(25-50)% chance to count as being boosted by Shocked Ground,\n41(25-50)% chance to count as being boosted by Chilled Ground'),'poe2',1);
  const row=find(item,/Wind Skills/);
  assert.equal(row.value,undefined);
  assert.equal(row.bounds,undefined);
  assert.deepEqual(queryFor(item,row.key).stats[0].filters,[{id:'explicit.stat_1555892157'}]);
});
test('shared armour family distinguishes pure and hybrid configurator choices',async()=>{
  const data=require('../data/poe2/Rise of the Abyssal/Body_Armours_str_dex_int.json');
  const mods=data.filter(m=>m.domain==='normal'&&m.side==='prefix');
  const gear=await planPriceCheck(copy('Body Armours','Rare','Fixture\nGrand Regalia','Armour: 700\nEvasion Rating: 500\nEnergy Shield: 110','Item Level: 84',
    '{ Prefix Modifier "Impervious" (Tier: 1) }\n+290(278-310) to Armour\n{ Prefix Modifier "Versatile" (Tier: 1) }\n+160(150-170) to Armour\n+150(142-161) to Evasion Rating'),
    'poe2',1,async()=>[{domain:'normal',side:'prefix',mods}]);
  const row=find(gear,/290.*Armour/);
  assert.equal(row.value,450);
  assert.equal(new Set(row.tierGroups.map(g=>g.id)).size,3);
  assert.equal(new Set(row.rules.map(g=>g.id)).size,2);
});

test('PoE1 attack and spell block require one matching Trade hash per selected modifier', async () => {
  const { compareListings } = require('../src/main/price/compare.ts');
  const plan = await planPriceCheck(copy('Shields', 'Rare', 'Glyph Ward\nTitanium Spirit Shield',
    'Energy Shield: 310', 'Item Level: 86', '+5% Chance to Block Attack Damage (implicit)',
    '15% Chance to Block Spell Damage\n+46% to Lightning Resistance'), 'poe1', 1);
  const block = plan.card.filters.filter(row => /Chance to Block/.test(row.label));
  assert.equal(block.length, 2);
  const selected = block.map(({key}, i) => ({key, min:i ? 14 : 4, max:i ? 17 : 8}));
  const res = plan.card.filters.find(f => f.label.includes('Lightning Resistance'));
  const { stats } = buildRequest(plan, selection(plan, {filters:[...selected,{key:res.key,min:40}]})).body.query;
  assert.equal(stats[0].filters.length, 1);
  assert.equal(stats.length, 3);
  for (const [i, ids] of [['implicit.stat_2530372417','implicit.stat_1702195217'],
                          ['explicit.stat_561307714','explicit.stat_19803471']].entries()) {
    const {min,max} = selected[i];
    assert.deepEqual(stats[i+1], {type:'count',value:{min:1},filters:ids.map(id => ({id,value:{min,max}}))});
    for (const statId of [...ids, ids[1].split('.')[1], undefined, 'explicit.stat_1234']) {
      const row = block[i];
      const [listed] = compareListings(plan, [selected[i]], [{details:[{source:row.source,text:row.label,statId}]}]);
      assert.equal(!!listed.details[0].matched, statId !== 'explicit.stat_1234');
    }
  }
});

test('crafting floors follow the actual pool, game and base, including long lists and missing weights', async t => {
  const { priceTierReader } = require('../src/main/price/tierReader.ts');
  t.mock.method(console, 'log', () => {});
  for (const game of ['poe1', 'poe2']) {
    const dir = require('node:path').join(__dirname, '..', 'data', game,
      game === 'poe1' ? 'PoE1Modifiers' : 'Rise of the Abyssal');
    const read = priceTierReader(game, () => dir, null);
    for (const [cls, base, min] of game === 'poe1' ? [
      ['Body Armours','Vaal Regalia',86], ['Helmets','Hubris Circlet',85],
      ['Rings','Amethyst Ring',85], ['Utility Flasks','Silver Flask',85]
    ] : [
      ['Shields','Crested Tower Shield',82], ['Wands','Attuned Wand',80],
      ['Sceptres','Shrine Sceptre',82], ['Life Flasks','Ultimate Life Flask',83]
    ]) {
      const p = await planPriceCheck(copy(cls,'Normal',base,'Item Level: 89'),game,1,read);
      const row = find(p,'p-ilvl');
      assert.ok(row.picked && row.basePick, base);
      assert.match(row.suggestionHint,/Unlocks a top tier/,base);
      assert.deepEqual(suggestedRange(row, 30),{min},base);
      const query = buildRequest(p,selection(p)).body.query;
      assert.deepEqual(query.filters[game === 'poe1' ? 'misc_filters' : 'type_filters'].filters.ilvl,{min},base);
    }
  }
});

test('finished rares keep the suggested level optional and locked bases stay manual', async () => {
  for (const ending of ['', 'Corrupted','Mirrored','Sanctified','Unmodifiable']) {
    const p = await planPriceCheck(copy('Body Armours','Rare','Storm Coat\nVaal Regalia',
      'Item Level: 85','+80 to maximum Life',ending),'poe1',1);
    const row = find(p,'p-ilvl');
    assert.ok(!row.picked);
    assert.deepEqual(row.suggestion, ending ? undefined : {min:84});
    assert.equal(baseItemPick(row, 'Rare'), !ending);
    assert.equal(buildRequest(p,selection(p)).body.query.filters.misc_filters?.filters.ilvl,undefined);
  }
  for (const [cls, base] of [['Jewels','Cobalt Jewel'],['Maps','Dunes Map']]) {
    const plan = await planPriceCheck(copy(cls,'Normal',base,'Item Level: 86'),'poe1',1);
    assert.equal(find(plan,'p-ilvl').suggestion,undefined);
  }
});

test('cluster searches keep exact passive stats, useful count brackets and enchant-specific iLvl bands', async () => {
  for (const [size,n,bonus,level,min,max] of [
    ['Large',8,'12% increased Physical Damage',76,68,83],
    ['Large',12,'10% increased Spell Damage',76,75,83],
    ['Large',12,'10% increased Spell Damage',84,84,undefined],
    ['Medium',4,'10% increased Projectile Damage',52,50,67],
    ['Medium',5,'10% increased Projectile Damage',49,1,49],
    ['Small',3,'4% increased maximum Life',73,73,74],
    ['Small',2,'4% increased maximum Life',81,78,83]
  ]) {
    const p = await planPriceCheck(copy('Jewels','Normal',size+' Cluster Jewel','Item Level: '+level,
      'Adds '+n+' Passive Skills (enchant)\nAdded Small Passive Skills grant: '+bonus+' (enchant)'),'poe1',1);
    const q = buildRequest(p,selection(p)).body.query;
    assert.equal(p.category,'jewel.cluster');
    assert.deepEqual(q.filters.misc_filters.filters.ilvl,max ? {min,max} : {min},bonus);
    const stats = q.stats[0].filters;
    assert.ok(stats.some(f => f.id.startsWith('enchant.stat_3948993189|')),bonus);
    assert.deepEqual(stats.find(f=>f.id === 'enchant.stat_3086156145').value,
      size === 'Medium' ? {min:4,max:5} : {min:n,max:n});
  }
});

test('item level considers only active influences, attainable tiers and the current copy', async () => {
  function pool(domain,level,weight=100) {
    const text_plain = '+(31-40) to maximum Life';
    return {domain,side:'prefix',mods:[{text_plain,tiers:[{tier_level:level,text_plain,weight}]}]};
  }
  const sections = [pool('normal',80),pool('hunter',83),pool('hunter',86,0),pool('elder',85),pool('master',86)];
  for (const [tag,level,min] of [['',86,80],['Hunter Item',86,83],['Elder Item',86,85],['Hunter Item',82,80]]) {
    const p = await planPriceCheck(copy('Rings','Rare','Havoc Eye\nIron Ring','Item Level: '+level,tag),
      'poe1',1,async()=>sections);
    assert.deepEqual(find(p,'p-ilvl').suggestion,{min},tag);
  }
});
