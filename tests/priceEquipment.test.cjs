// Offline English item copies. Exercise the same parser and Trade builder used by the window.
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { buildRequest } = require('../src/main/price/query.ts');
const { validDefaults } = require('../src/main/price/equipment.ts');
const { suggestedRange } = require('../src/shared/price.ts');
const { readLocalRates } = require('../src/main/price/localRates.ts');
const { estimate, orderedPage } = require('../src/renderer/price/comparison.ts');
const { HOUR_MS } = require('../src/shared/historyPrices.ts');

const iron = 'Greater Iron Rune';
const pair = [iron, iron];
const defaults = { weapon: iron, armour: iron };
const copy = ({ cls = 'Bows', base = 'Warmonger Bow', unique, properties = 'Physical Damage: 200-400 (augmented)\nAttacks per Second: 1.50',
  sockets = 'S S', runes, mods = '100% increased Physical Damage', state = '' } = {}) => [
  `Item Class: ${cls}\nRarity: ${unique ? 'Unique' : 'Rare'}\n${unique || 'Dusk Flight'}\n${base}`,
  properties, sockets && 'Sockets: ' + sockets, 'Item Level: 84', runes, mods, state
].filter(Boolean).join('\n--------\n');
const check = (fields, prefs, edit, game = 'poe2') => planPriceCheck(copy(fields), game, 1, undefined, prefs, edit);
const filter = (p, k) => p.card.filters.find(f => f.key === 'p-' + k);
const value = (p, k) => filter(p, k)?.value;
const gear = p => p.card.gear;

test('default damage filters follow non-rune rolls while totals include runes', async () => {
  const fields = { properties: 'Physical Damage: 100-200\nLightning Damage: 2-60\nAttacks per Second: 1.50',
    runes: 'Adds 2 to 60 Lightning Damage (rune)', mods: 'Adds 2 to 4 Fire Damage to Spells' };
  const plain = await check(fields);
  assert.equal(value(plain,'dps'), 317);
  for (const key of ['ilvl','pdps','edps']) {
    assert.ok(filter(plain,key).secondary);
    assert.ok(!filter(plain,key).picked);
  }
  assert.ok(filter(plain,'dps').picked);
  const rolled = await check({ ...fields, mods: '110(100-120)% increased Physical Damage' });
  assert.ok(!filter(rolled,'pdps').secondary);
  assert.ok(filter(rolled,'edps').secondary);
  const preview = await check({mods:'12% increased Attack Speed'}, { defaults });
  assert.ok(filter(preview,'pdps').secondary);
  assert.ok(filter(preview,'quality').secondary);
  assert.ok(value(preview,'dps') > 450);
});

test('PoE2 crit chance uses the weapon stat on weapons and the global stat elsewhere', async () => {
  const ids = async (cls, base, wording = 'increased', source = '') => {
    const p = await check({ cls, base, properties: '', sockets: '', mods: '18(15-20)% ' + wording + ' Critical Hit Chance' + source });
    const row = p.card.filters.find(f => f.label.includes('Critical Hit Chance') && f.key.startsWith('m-'));
    const { body } = buildRequest(p, { revision: 1, league: p.card.league ?? require('../src/shared/poe2Leagues.ts').POE2_TRADE_LEAGUES[0],
      status: 'securable', filters: [{ key: row.key, min: 1 }] });
    return body.query.stats[0].filters.map(f => f.id);
  };
  for (const wording of ['increased', 'reduced']) for (const source of ['', ' (fractured)', ' (desecrated)']) {
    for (const [cls, base] of [['Helmets','Skycrown Tiara'], ['Gloves','Vaal Gloves'], ['Rings','Ruby Ring'], ['Amulets','Gold Amulet'], ['Quivers','Broadhead Quiver']])
      assert.deepEqual(await ids(cls, base, wording, source), ['explicit.stat_587431675'], cls);
    for (const [cls, base] of [['Bows','Warmonger Bow'], ['Wands','Withered Wand']])
      assert.deepEqual(await ids(cls, base, wording, source), ['explicit.stat_2375316951'], cls);
  }
});

const leagueFor = game => (game === 'poe1' ? require('../src/shared/poe1Leagues.ts').POE1_TRADE_LEAGUES
  : require('../src/shared/poe2Leagues.ts').POE2_TRADE_LEAGUES)[0];
const queryFor = async (cls, base, mod, { game = 'poe2', ...rest } = {}) => {
  const p = await check({ cls, base, properties: '', sockets: '', mods: mod, ...rest }, undefined, undefined, game);
  const row = p.card.filters.find(f => f.key.startsWith('m-'));
  const { query } = buildRequest(p, { revision: 1, league: leagueFor(game), status: 'securable',
    filters: row && !row.unavailable ? [{ key: row.key, min: row.value }] : [] }).body;
  return { row, query, stats: query.stats.flatMap(g => g.filters.map(f => f.id)) };
};

test('PoE2 shield searches use the category of their family', async () => {
  for (const [cls, base, category] of [['Shields','Effigial Tower Shield','towershield'], ['Shields','Polished Targe','targe'],
    ['Targes','Polished Targe','targe'], ['Shields','Sigil Crest Shield','crestshield'], ['Bucklers','Desert Buckler','buckler']]) {
    const { query, stats } = await queryFor(cls, base, '12% increased Block chance');
    assert.equal(query.filters.type_filters.filters.category.option, 'armour.' + category, base);
    assert.deepEqual(stats, ['explicit.stat_2481353198'], base);
  }
  assert.deepEqual((await queryFor('Gloves','Vaal Gloves','12% increased Block chance')).stats, ['explicit.stat_4147897060']);
  assert.deepEqual((await queryFor('Gloves','Vaal Gloves','20% increased Block chance (rune)')).stats, ['rune.stat_2481353198']);
  const { query } = await queryFor('Shields','Pine Buckler','+20 to maximum Life', { game: 'poe1' });
  assert.equal(query.filters.type_filters.filters.category.option, 'armour.shield');
});

test('stats that trade lists under several IDs or only one wording still match', async () => {
  const ids = async (...args) => (await queryFor(...args)).stats.sort();
  assert.deepEqual(await ids('Wands','Withered Wand','20% more Spell Damage'),
    ['explicit.stat_2886964002','explicit.stat_3217704906','explicit.stat_586295982']);
  assert.deepEqual(await ids('Wands','Withered Wand','+60 to maximum Runic Ward'),
    ['explicit.stat_3336230913','explicit.stat_774059442']);
  assert.deepEqual(await ids('Body Armours','Vile Robe','+60 to maximum Runic Ward'), ['explicit.stat_774059442']);
  assert.deepEqual(await ids('Rings','Ruby Ring','+60 to maximum Runic Ward'), ['explicit.stat_3336230913']);
  assert.deepEqual(await ids('Belts','Heavy Belt','Grenade Skills have +1 Cooldown Uses'), ['explicit.stat_2250681686']);
  const timer = await queryFor('Belts','Heavy Belt','-1.5 seconds to Minion Revival timer when you cast Bunkerbuster');
  assert.deepEqual(timer.stats, ['explicit.stat_153446468']);
  assert.equal(timer.row.value, 1.5);
  const jewel = await queryFor('Jewels','Time-Lost Diamond','Notable Passive Skills in Radius also grant 5% reduced Slowing Potency of Debuffs on You');
  assert.deepEqual(jewel.stats, ['explicit.stat_2580617872']);
  assert.equal(jewel.query.stats[0].filters[0].value.max, -5);
  const block = await queryFor('Shields','Pine Buckler','{ Master Crafted Suffix Modifier "of Craft" }\n5% Chance to Block Attack Damage (crafted)', { game: 'poe1' });
  for (const id of ['explicit.stat_2530372417','explicit.stat_1702195217','crafted.stat_2530372417']) assert.ok(block.stats.includes(id), id);
  assert.equal(block.query.stats[1].type, 'count');
});

test('suggested bounds face the better side and lines without a number stay exact', async () => {
  const range = async (mod, game) => suggestedRange((await queryFor('Rings','Ruby Ring', mod, { game })).row, 10);
  assert.deepEqual(await range('10% increased Damage taken','poe1'), { max: 11 });
  assert.deepEqual(await range('10% reduced Damage taken','poe1'), { min: 9 });
  assert.deepEqual(await range('10% increased Poison Duration on you','poe2'), { max: 11 });
  assert.deepEqual(await range('20% increased Cold Damage','poe2'), { min: 18 });
  assert.deepEqual(await range('You can apply one fewer Curse','poe1'), { min: -1, max: -1 });
  assert.deepEqual(await range('You can apply an additional Curse','poe1'), { min: 1 });
});

test('a base keeps no stacked prefixes and Foulborn uniques search by their normal name', async () => {
  const p = await planPriceCheck('Item Class: Helmets\nRarity: Normal\nSuperior Synthesised Iron Hat\n--------\nQuality: +5%\n--------\nItem Level: 80', 'poe1', 1);
  assert.equal(p.card.base, 'Iron Hat');
  for (const [unique, flag] of [['Foulborn Mageblood','true'], ['Mageblood','false']]) {
    const { query } = await queryFor('Belts','Heavy Belt','+40 to Dexterity', { game: 'poe1', unique });
    assert.equal(query.name, 'Mageblood');
    assert.equal(query.filters.misc_filters.filters.foulborn_item.option, flag);
  }
});

test('both games show local damage rolls and quality above 20 by default', async () => {
  for (const game of ['poe1','poe2']) for (const q of [20,21]) {
    const p = await check({properties:'Quality: +' + q + '%\nPhysical Damage: 50-100\nElemental Damage: 8-22\nAttacks per Second: 1.5',
      mods:'Adds 8(7-9) to 22(20-24) Fire Damage (fractured)\nAdds 3 to 7 Physical Damage (crafted)'}, {}, undefined, game);
    assert.ok(!filter(p,'edps').secondary);
    assert.ok(!filter(p,'pdps').secondary);
    assert.equal(!!filter(p,'quality').secondary, q === 20);
    assert.ok(!p.card.filters.some(f => f.secondary && f.picked));
  }
});

test('PoE2 uses the catalog art for every augment, including renamed idols and rune tiers', () => {
  const { priceCatalog } = require('../src/main/price/catalog.ts');
  const { augments } = require('../data/poe2/Rise of the Abyssal/Augments.json');
  const { existsSync } = require('node:fs');
  const { join } = require('node:path');
  const catalog = priceCatalog('poe2').augments;
  assert.equal(catalog.length, augments.length);
  for (const {name, imageLocal} of augments) {
    assert.equal(catalog.find(r => r.name === name)?.imageLocal, imageLocal, name);
    assert.match(imageLocal, /^augments\/[a-z0-9_-]+\.webp$/);
    assert.ok(existsSync(join(__dirname,'../bundled-images',imageLocal)), name);
  }
});

test('icons follow the actual effects on a copied sword, mixed previews and compound augments', async () => {
  const art = p => p.card.filters.filter(f => f.source === 'rune').map(f => f.runeArt.map(a => a.name));
  const sword = {cls:'Two Hand Swords',base:'Bastard Sword',unique:'Shiversting',
    runes:'14% increased Physical Damage (rune)\nAdds 4 to 6 Fire Damage (rune)'};
  assert.deepEqual(art(await check(sword)), [['Lesser Iron Rune'],['Lesser Desert Rune']]);
  assert.deepEqual(art(await check({}, {defaults})), [pair]);
  assert.deepEqual(art(await check({}, {}, {runes:[iron,'Perfect Iron Rune']})), [[iron,'Perfect Iron Rune']]);
  const body = await check({cls:'Body Armours',base:'Simple Robe',properties:'Armour: 120'},
    {}, {runes:['Rune of Foundations','']});
  assert.deepEqual(art(body), Array(3).fill(['Rune of Foundations']));
  const unknown = await check({runes:'36% increased Physical Damage (rune)'});
  assert.deepEqual(art(unknown), [[]], '20 + 16 and 18 + 18 have the same total');
  assert.deepEqual(art(await check({runes:'Unknown effect (rune)'})), [[]]);
});

test('recompute from the original, invert local increases, and send projected properties to Trade', async () => {
  const p = await check({}, { defaults });
  assert.equal(value(p,'pdps'), 637);
  assert.equal(filter(p,'pdps').original, 450);
  assert.deepEqual(gear(p).runes, pair);
  const body = buildRequest(p, { revision:1, league:'Standard', status:'securable', includeCorrupted:false,
    filters: [{key:'p-pdps', ...suggestedRange(filter(p,'pdps'), 10)}] }).body;
  assert.equal(body.query.filters.equipment_filters.filters.pdps.min, suggestedRange(filter(p,'pdps'), 10).min);
  assert.equal(value(p,'quality'), 20);
  const reset = await check({}, { defaults }, { runes:['',''] });
  assert.equal(value(reset,'pdps'), 540);
  assert.equal(filter(reset,'pdps').original, 450);
  assert.equal(value(reset,'quality'), 20);
});

test('detect summed bonuses and replace prefilled runes without double counting', async () => {
  const fields = { properties:'Physical Damage: 236-472 (augmented)\nAttacks per Second: 1.5',
    runes:'36% increased Physical Damage (rune)' };
  const current = await check(fields, { defaults });
  assert.deepEqual(gear(current).original, pair);
  assert.equal(value(current, 'pdps'), 637);
  assert.equal(filter(current, 'pdps').original, 531);
  const changed = await check(fields, {}, { runes:['Perfect Iron Rune', 'Perfect Iron Rune'] });
  assert.equal(value(changed, 'pdps'), 648);
  assert.equal(value(await check(fields, {}, { runes:['',''] }), 'pdps'), 637);
  assert.match(gear(changed).notes.join(' '), /Replaces/);
  const partial = await check({runes:'16% increased Physical Damage (rune)'}, {defaults});
  assert.deepEqual(gear(partial).runes, ['Iron Rune', iron]);
});

test('new flat damage, new eDPS, attack speed and conditional bonuses have separate effects', async () => {
  const p = await check({}, {}, { runes:['Greater Tempered Rune', 'Greater Desert Rune'] });
  assert.equal(value(p,'pdps'), 578);
  assert.equal(value(p,'edps'), 22);
  assert.equal(value(p,'dps'), 600);
  const q = await check({ properties:'Physical Damage: 200-400\nElemental Damage: 10-20, 20-30\nChaos Damage: 5-15\nAttacks per Second: 1.60' },
    {}, { runes:['Soul Core of Quipolatl', "Thane Leld's Rune of Spring"] });
  assert.equal(value(q,'aps'), 1.68);
  assert.equal(value(q,'pdps'), 605);
  assert.equal(value(q,'edps'), 67);
  assert.equal(value(q,'dps'), 689);
  const elemental = {properties:'Fire Damage: 20-40\nAttacks per Second: 2.00', mods:'+25 to Dexterity'};
  const tempered = await check(elemental, {}, {runes:['Greater Tempered Rune','']});
  assert.equal(value(tempered,'pdps'),21);
  assert.equal(value(tempered,'dps'),81);
  for (const mods of ['Deals no Physical Damage', 'No Physical Damage']) {
    const restricted = await check({...elemental,mods}, {}, {runes:['Greater Tempered Rune','']});
    assert.equal(value(restricted,'dps'),60);
    assert.equal(value(restricted,'pdps'),undefined);
  }
});

test('one socket can supply several independent rune stats and can be replaced as a unit', async () => {
  const body = {cls:'Body Armours',base:'Simple Robe',sockets:'S S',
    properties:'Armour: 200\nEvasion Rating: 100',mods:'100% increased Armour'};
  const next = await check(body, {}, {runes:['Rune of Foundations','']});
  assert.deepEqual(['ar','ev','es'].map(k=>value(next,k)), [312,156,12]);
  const rows = next.card.filters.filter(f=>f.source==='rune');
  assert.equal(rows.length,3);
  assert.ok(rows.every(f=>!f.unavailable && next.targets.has(f.key)));
  const parts = ['+30 to Evasion Rating','+10 to maximum Energy Shield','+30 to Armour'];
  for (const runes of [parts.map(l=>l+' (rune)').join('\n'),
      '+30 to Armour, +30 to Evasion Rating, +10 to maximum Energy Shield (rune)']) {
    const input = {...body,runes,properties:'Armour: 260\nEvasion Rating: 130\nEnergy Shield: 10'};
    const found = await check(input, {defaults});
    assert.deepEqual(gear(found).runes,['Rune of Foundations',iron]);
    const reset = await check(input,{}, {runes:pair});
    assert.deepEqual(['ar','ev','es'].map(k=>value(reset,k)),[283,163,undefined]);
  }
  const mace = await check({cls:'One Hand Maces',base:'Smithing Hammer',sockets:'S'}, {}, {runes:['Rune of Vital Flame']});
  assert.equal(value(mace,'edps'),22);
  assert.equal(value(mace,'dps'),562);
  assert.equal(mace.card.filters.filter(f=>f.source==='rune' && !f.unavailable).length,2);
});

test('global weapon bonuses stay in modifier rows, and crossbow reload scales inversely with local attack speed', async () => {
  const wand = await check({cls:'Wands',base:'Runic Fork',properties:'',sockets:'S'}, {}, {runes:['Greater Body Rune']});
  assert.equal(value(wand,'es'),undefined);
  assert.ok(wand.card.filters.some(f=>f.source==='rune' && /Energy Shield/.test(f.label)));
  const bow = await check({}, {}, {runes:['Soul Core of Azcapa','']});
  assert.equal(value(bow,'spirit'),undefined);
  const zalatl = await check({mods:'Recover 4% of maximum Mana on Kill'}, {}, {runes:['Soul Core of Zalatl','']});
  const manaOnKill = zalatl.card.filters.filter(f=>f.label.includes('Mana on Kill'));
  assert.deepEqual(manaOnKill.map(f=>zalatl.targets.get(f.key).id), ['rune.stat_1030153674','explicit.stat_1604736568']);
  const crossbow = {cls:'Crossbows',base:'Tense Crossbow',
    properties:'Physical Damage: 40-60\nAttacks per Second: 1.60\nReload Time: 0.85',
    mods:'10% increased Attack Speed'};
  const faster = await check(crossbow, {}, {runes:['Soul Core of Quipolatl','']});
  assert.equal(value(faster,'aps'),1.67);
  assert.equal(value(faster,'reload_time'),0.81);
  assert.equal(filter(faster,'reload_time').original,0.85);
});

test('hybrid armour, new Runic Ward and quality preview change only the right properties', async () => {
  const armour = {cls:'Body Armours', base:'Vaal Cuirass',
    properties:'Armour: 200\nEnergy Shield: 100\nEvasion Rating: 100', mods:'100% increased Armour'};
  const p = await check(armour, {defaults});
  assert.deepEqual(['ar','es','ev'].map(k => value(p,k)), [283,163,163]);
  const q = await check(armour, {}, { runes:[iron, 'Greater Ward Rune'] });
  assert.deepEqual(['ar','es','ev','ward'].map(k => value(q,k)), [262,142,142,30]);
  const shield = await check({cls:'Shields', base:'Splintered Tower Shield', sockets:'S', properties:'Chance to Block: 40%\nArmour: 100',
    mods:'10% increased Armour'}, {}, {runes:['Ox Idol']});
  assert.equal(value(shield,'block'),46);
});

test('normal maximum, existing oversockets, and fixed item states are independent', async () => {
  const extend = await check({sockets:''}, {defaults});
  assert.deepEqual([gear(extend).sockets,gear(extend).capacity,value(extend,'rune_sockets')], [0,2,2]);
  for (const state of ['Corrupted', 'Mirrored', 'Sanctified']) {
    const fixed = await check({sockets:'S',state}, {defaults});
    assert.equal(gear(fixed).canImprove,false);
    assert.equal(gear(fixed).capacity,1);
    assert.equal(gear(fixed).runes.length,1);
    assert.equal(value(fixed,'pdps'),491);
    const none = await check({sockets:'',state}, {defaults});
    assert.equal(gear(none).capacity,0);
    assert.equal(value(none,'pdps'),450);
  }
  const extra = await check({sockets:'S S S',state:'Corrupted'}, {defaults});
  assert.equal(gear(extra).capacity,3);
  assert.equal(value(extra,'pdps'),572);
  const mixed = await check({sockets:'S J'}, {defaults});
  assert.equal(gear(mixed).capacity,1);
  assert.equal(value(mixed,'rune_sockets'),1);
  const unid = await check({state:'Unidentified (Tier 4)'}, {defaults});
  assert.deepEqual(gear(unid).runes, ['','']);
  assert.ok(gear(unid).locked.every(Boolean));
  assert.equal(gear(await check({state:'Unmodifiable'}, {defaults})), undefined);
});

test('override caps, unique-only restrictions, and non-augment sockets beat saved defaults', async () => {
  const body = {cls:'Body Armours', properties:'Energy Shield: 120', mods:'20% increased Energy Shield', sockets:''};
  const cores = await check({...body,base:'Sacrificial Regalia',unique:"Atziri's Splendour"}, {defaults});
  assert.equal(gear(cores).capacity, 6);
  assert.ok(gear(cores).choices.length > 0 && gear(cores).choices.every(c=>c.name.includes('Soul Core')));
  assert.ok(gear(cores).runes.every(n=>!n));
  const jewel = await check({...body,base:'Garment',unique:'Tabula Rasa'}, {defaults});
  assert.equal(gear(jewel).capacity, 0);
  const wand = await check({cls:'Wands',base:'Runic Fork',unique:"Runeseeker's Call",sockets:'',
    properties:'Critical Hit Chance: 7.00%', mods:'100% increased effect of Socketed Runes'}, {defaults:{caster:iron}});
  assert.equal(gear(wand).capacity,5);
  assert.ok(gear(wand).choices.every(c=>/\bRune\b/.test(c.name)));
  assert.equal(gear(await check({cls:'One Hand Swords',base:'Runic Shortsword',sockets:'',mods:'+1 to maximum Sockets (implicit)'})).capacity,2);
  assert.equal(gear(await check({cls:'One Hand Maces',base:'Kalguuran Forgehammer',sockets:''})).capacity,3);
  const ring = await check({cls:'Rings',base:'Grasping Ring',properties:'',sockets:'S',mods:'+23 to maximum Life'});
  assert.ok(gear(ring).choices.some(c=>c.name===iron && /Evasion/.test(c.effect)));
  const sceptre = {cls:'Sceptres',base:'Shrine Sceptre',sockets:'S',properties:'Spirit: 100',mods:'+29 to Intelligence'};
  assert.deepEqual(gear(await check(sceptre,{defaults:{caster:'Greater Adept Rune'}})).runes,['']);
  assert.equal(value(await check(sceptre,{}, {runes:['Rabbit Idol']}), 'spirit'), 115);
});

test('unknown or bound effects are retained. Invalid, limited and wrong-class choices cannot enter the preview', async () => {
  const p = await check({runes:'Adds one crafted modifier (rune)'}, {defaults}, {runes:pair});
  assert.deepEqual(gear(p).locked,[true,true]);
  assert.equal(value(p,'pdps'),540);
  assert.deepEqual(validDefaults({weapon:'bad',caster:'Greater Tempered Rune',armour:iron}), {armour:iron});
  assert.ok(gear(p).choices.every(c=>c.name!=="Serle's Triumph" && c.name!=='Masterwork Rune'));
  await assert.rejects(check({}, {}, {runes:['Greater Ward Rune']}), /Choose a rune/);
  await assert.rejects(check({}, {}, {runes:['Soul Core of Jiquani','Soul Core of Jiquani']}), /only one/);
});

test('PoE1 keeps socket links and never applies PoE2 defaults. Quality remains available.', async () => {
  const fields={base:'Spine Bow',sockets:'R-G-G-B-R-W'};
  const p=await check(fields,{defaults},undefined,'poe1');
  assert.equal(value(p,'pdps'),540);
  assert.equal(value(p,'links'),6);
  assert.equal(value(p,'sockets'),6);
  assert.equal(value(p,'rune_sockets'),undefined);
  assert.deepEqual(gear(p).runes,[]);
  const locked=await check({...fields,state:'Corrupted'},{defaults},undefined,'poe1');
  assert.equal(gear(locked),undefined);
  assert.equal(value(locked,'pdps'),450);
});

test('price comparison uses only the selected league, most recent closed hours and cached PoE1 fallback', async () => {
  const now = 1008 * HOUR_MS;
  const reader = {read:async(game,league,wanted,online)=>{
    assert.equal(online,false);
    assert.equal(league,game==='poe1'?'Standard':'Hardcore');
    assert.deepEqual(wanted.map(([id])=>id).sort(), ['chaos','exalted','regal']);
    assert.ok(wanted.every(([,hours])=>hours.length===24 && hours[0]===1007 && hours.at(-1)===984));
    return {prices:{chaos:{1008:0.04,1007:0.005,1004:0.01},exalted:{1007:-1,1005:0.02}},daily:{regal:{41:0.001}}};
  }};
  const a = await readLocalRates(reader, 'poe2','Hardcore',['c','Ex','div','r'],now);
  assert.equal(a.regal,undefined);
  const b = await readLocalRates(reader, 'poe1','Standard',['regal'],now);
  assert.equal(b.regal.daily,true);
  const row=(amount,currency)=>({price:{amount,currency}});
  const rows=[row(1,'divine'),row(5,'exalted'),row(1,'greater-exalted-orb'),row(18,'c'),row(3,'unknown')];
  const page=orderedPage(rows,'chaos',a);
  assert.deepEqual(page.map(p=>p.price.amount), [18,20,200,undefined,undefined]);
  assert.equal(page[1].price.at,1005 * HOUR_MS);
  assert.equal(page[3].row,rows[2]);
  assert.equal(rows[0].price.amount,1);
  assert.equal(orderedPage(rows)[0].row,rows[0]);
  assert.equal(estimate(row(1,'regal'),'divine',b).daily,true);
  assert.equal(estimate(rows[0],'exalted',{}).amount, undefined);
  assert.equal(estimate(rows[3],'chaos',{}).amount,18);
});

test('occupied sockets disambiguate combined effects regardless of clipboard line order', async () => {
  const cold = 'Adds 9 to 15 Cold Damage (rune)';
  const dex = '+15 to Dexterity (rune)';
  // Each line alone can be one or two runes. Together they must be one each.
  for (const lines of [[cold, dex], [dex, cold]]) {
    const fields = {runes:lines.join('\n'), properties:'Physical Damage: 200-400\nCold Damage: 9-15\nAttacks per Second: 1.5'};
    const current = await check(fields, {defaults});
    assert.deepEqual([...gear(current).original].sort(), ['Greater Glacial Rune','Perfect Adept Rune']);
    assert.deepEqual(gear(current).locked, [false, false]);
    const changed = await check(fields, {}, {runes:pair});
    assert.equal(value(changed,'edps'), undefined);
    assert.equal(value(changed,'pdps'), 637);
  }
  const triple = await check({runes:dex+'\n36% increased Physical Damage (rune)',sockets:'S S S',state:'Corrupted'}, {defaults});
  assert.deepEqual(gear(triple).original, ['Perfect Adept Rune',iron,iron]);
  assert.deepEqual(gear(await check({runes:cold}, {defaults})).locked, [true,true]);
  assert.deepEqual(gear(await check({runes:dex+'\n'+cold,sockets:'S S S'}, {defaults})).locked, [true,true,true]);
  assert.ok(!gear(await check({runes:dex,sockets:''}, {defaults})).runes.includes(iron));
});

test('combined rune totals retain the divisor and obey one-per-item limits', async () => {
  const body = {cls:'Body Armours',base:'Chain Mail',properties:'Armour: 100',mods:'+10 to maximum Life'};
  const ward = 'Warding Rune of Glancing';
  const paired = await check({...body,runes:'+6 to Deflection Rating per 10 maximum Runic Ward (rune)'});
  assert.deepEqual(gear(paired).original,[ward,ward]);
  const single = await check(body,{}, {runes:[ward,ward]});
  assert.equal(single.card.filters.find(f=>f.source==='rune').label,'+6 to Deflection Rating per 10 maximum Runic Ward');
  const recovery = await check({...body,runes:'Regenerate 1.95% of maximum Life per second (rune)'});
  assert.deepEqual([...gear(recovery).original].sort(),['Greater Rebirth Rune',"Tecrod's Gaze"]);
  const impossible = await check({...body,runes:'Regenerate 3% of maximum Life per second (rune)'});
  assert.deepEqual(gear(impossible).locked,[true,true]);
});

test('replacing a compound rune retains the other contribution to the shared line', async () => {
  const body = {cls:'Body Armours',base:'Chain Mail',properties:'Armour: 100',mods:'+10 to maximum Life',
    runes:'+26% to all Elemental Resistances (rune)\n-10% to all Maximum Elemental Resistances (rune)'};
  const paired=await check(body);
  assert.deepEqual(gear(paired).original,['Rune of the Prism','Soul Core of Citaqualotl']);
  const swap=await check(body, {}, {runes:[iron,'']});
  const lines = p => p.card.filters.filter(f=>f.source==='rune').map(f=>f.label);
  assert.ok(lines(swap).includes('+6% to all Elemental Resistances'));
  assert.ok(!lines(swap).some(l=>l.includes('Maximum Elemental')));
  const bow=await check({runes:'Meta Skills gain 50% increased Energy (rune)\n25% reduced Spirit (rune)'});
  assert.deepEqual(gear(bow).original,['Idol of the Martyr','Greater Rune of Tithing']);
  const unknown=await check({...body,runes:body.runes.replace('+26%','+21%')},{defaults});
  assert.deepEqual(gear(unknown).locked,[true,true]);
});

test('local defence rolls fold into totals and keep distinct affix tiers in both games', async () => {
  for (const game of ['poe1','poe2']) {
    const fields = {cls:'Boots', base:'Rawhide Boots', sockets:'',
      properties:'Evasion Rating: 372 (augmented)\nArmour: 110 (augmented)',
      mods:['{ Prefix Modifier "Agile" (Tier: 9) }','+56 to Evasion Rating',
        '{ Prefix Modifier "Sturdy" (Tier: 4) }','+36 to Evasion Rating','+20 to Armour',
        '{ Prefix Modifier "Light" (Tier: 4) }','24% increased Evasion Rating',
        '{ Suffix Modifier "of Safety" (Tier: 2) }','30% increased Evasion Rating while moving'].join('\n')};
    const p = await check(fields, {}, undefined, game);
    const ev = filter(p,'ev');
    assert.equal(ev.value,446);
    assert.deepEqual(ev.propertyTiers.map(x=>[x.tier,x.label]), [
      [9,'+56 to Evasion Rating'],[4,'+36 to Evasion Rating'],[4,'24% increased Evasion Rating']]);
    assert.deepEqual(filter(p,'ar').propertyTiers.map(x=>x.tier),[4]);
    const rolls = p.card.filters.filter(f=>f.source==='explicit');
    assert.deepEqual(rolls.filter(f=>f.secondary).map(f=>f.value),[92,20,24]);
    assert.ok(!rolls.at(-1).secondary);
    const body = buildRequest(p, { revision:1, league:'Standard', status:'securable', includeCorrupted:true,
      filters:[{key:ev.key,min:340}] }).body;
    assert.equal(body.query.filters[game==='poe2'?'equipment_filters':'armour_filters'].filters.ev.min,340);
    assert.ok(!body.query.stats.some(g=>g.filters.length));
    const hybrid = await check({...fields, mods:'{ Prefix Modifier "Test" (Tier: 3) }\n30% increased Armour and Evasion'}, {}, undefined, game);
    for (const k of ['ar','ev']) assert.equal(filter(hybrid,k).propertyTiers[0].tier,3);
    assert.ok(hybrid.card.filters.at(-1).secondary);
    const missing = await check({...fields,properties:'Armour: 110',mods:'30% increased Armour and Evasion'}, {}, undefined, game);
    assert.ok(!missing.card.filters.at(-1).secondary);
    const ring = await check({cls:'Rings', base:'Iron Ring', properties:'', sockets:'',mods:'+56 to Evasion Rating'}, {}, undefined, game);
    assert.ok(!ring.card.filters.at(-1).secondary);
  }
});

test('weapon tiers follow the local damage type, never socket effects or added spell damage', async () => {
  const p = await check({properties:'Physical Damage: 100-150\nElemental Damage: 2-40\nAttacks per Second: 1.5',
    mods:['{ Prefix Modifier "Flaming" (Tier: 3) }','Adds 1 to 12 Fire Damage',
      '{ Prefix Modifier "Cold" (Tier: 1) }','Adds 1 to 16 Cold Damage',
      '{ Prefix Modifier "Magic" (Tier: 2) }','Adds 1 to 12 Lightning Damage to Spells',
      '{ Suffix Modifier "Quick" (Tier: 1) }','15% increased Attack Speed'].join('\n'),
    runes:'Adds 1 to 12 Lightning Damage (rune)'});
  assert.deepEqual(filter(p,'edps').propertyTiers.map(t=>t.tier),[3,1]);
  assert.equal(filter(p,'pdps').propertyTiers,undefined);
  assert.equal(filter(p,'aps').propertyTiers[0].side,'Suffix');
  assert.ok(!p.card.filters.find(f=>f.label.includes('to Spells')).secondary);
});

test('fractional socket effects contribute to final DPS and defence totals',async()=>{
  const w=await check({mods:'100% increased Physical Damage\n50% increased effect of Socketed Runes'}, {},
    {runes:['Greater Tempered Rune','Greater Desert Rune']});
  assert.equal(value(w,'pdps'),596);
  assert.ok(value(w,'edps')>=32);
  const body=await check({cls:'Body Armours',base:'Vaal Cuirass',properties:'Armour: 200\nEvasion Rating: 100\nEnergy Shield: 50',
    sockets:'S', mods:'25% increased effect of Socketed Runes'},{},{runes:['Rune of Foundations','']});
  assert.deepEqual(['ar','ev','es'].map(k=>value(body,k)),[285,165,75]);
});
test('ambiguous rune choices prefer legal combinations, impossible copies stay readable',async()=>{
  const staff=await check({cls:'Staves',base:'Ashen Staff',properties:'',runes:'20% increased Critical Hit Chance for Spells (rune)',mods:'+10 to Intelligence'});
  assert.equal(gear(staff).original[0],'Vision Rune');
  assert.equal(gear(staff).uncertain[0],true);
  const fields={cls:'Body Armours',base:'Vaal Cuirass',properties:'Armour: 400',mods:'+10 to Intelligence'};
  const old=await check({...fields,runes:'+2 to Armour per 1 Spirit (rune)\n15% of Chaos Damage from Hits taken as Damage of a random Element (rune)'});
  assert.ok(gear(old).locked.every(Boolean));
  const body=await check({...fields,base:'Grand Regalia',unique:'Morior Invictus',sockets:'S S S S',
    runes:'+2 to Armour per 1 Spirit (rune)\nRegenerate 1.5% of maximum Life per second (rune)'});
  assert.equal(gear(body).original.filter(n=>n==='Perfect Rebirth Rune').length,3);
});
test('Spiritbone Crown socket count follows the copied variant',async()=>{
  for (const [implicit,capacity] of [['Every 5 seconds, gain a Verisium Infusion',1],['Has 3 Sockets',3]]) {
    const item=await check({cls:'Helmets',base:'Runemastered Spiritbone Crown',properties:'Armour: 116',sockets:'S',mods:implicit+' (implicit)'},{defaults});
    assert.equal(gear(item).capacity,capacity);
  }
});

const {propertyRange}=require('../src/shared/priceStats.ts');
function firstTierRange({card}, key) {
  const groups = card.propertyRolls.groups.filter(g=>g.keys.includes(key));
  assert.ok(groups.length, key);
  return propertyRange(card,key,new Map(groups.map(g=>[g,g.choices[0]])));
}

test('property tiers use endpoint rolls, local multipliers, APS, crit and inverse reload', async () => {
  const p=await check({cls:'Crossbows',base:'Siege Crossbow',properties:[
    'Physical Damage: 220-440', 'Elemental Damage: 20-30', 'Fire Damage: 20-30', 'Chaos Damage: 5-15',
    'Attacks per Second: 1.80','Critical Hit Chance: 7.50%','Reload Time: 1.20'].join('\n'),
    mods:['100(90-110)% increased Physical Damage','Adds 10(8-12) to 20(18-22) Physical Damage',
      'Adds 20(10-30) to 30(20-40) Fire Damage','20(10-30)% increased Attack Speed',
      '50(40-60)% increased Critical Hit Chance','90(80-100)% increased Critical Hit Chance for Spells',
      'Adds 10(1-20) to 30(25-40) Fire Damage to Spells'].join('\n')});
  assert.deepEqual(firstTierRange(p,'p-pdps'),{min:613,max:820});
  assert.deepEqual(firstTierRange(p,'p-edps'),{min:25,max:68});
  assert.deepEqual(firstTierRange(p,'p-dps'),{min:654,max:908});
  assert.deepEqual(firstTierRange(p,'p-aps'),{min:1.65,max:1.95});
  assert.deepEqual(firstTierRange(p,'p-crit'),{min:7,max:8});
  assert.deepEqual(firstTierRange(p,'p-reload_time'),{min:1.11,max:1.31});
  for(const f of p.card.filters.filter(f=>p.card.propertyRolls.groups.some(g=>g.keys.includes(f.key)))) {
    assert.deepEqual(propertyRange(p.card,f.key,new Map()), { min:f.value, max:f.value });
  }
});

test('property tiers retain quality and replacement runes exactly once and send only final bounds',async()=>{
  const p=await check({properties:'Physical Damage: 200-400\nAttacks per Second: 1.50\nFire Damage: 13-16',
    runes:'Adds 13 to 16 Fire Damage (rune)',mods:'100(90-110)% increased Physical Damage'},
    {},{runes:['Greater Iron Rune','Greater Iron Rune']});
  assert.equal(value(p,'dps'),637);
  assert.deepEqual(propertyRange(p.card,'p-dps',new Map()),{min:637,max:637});
  const range=firstTierRange(p,'p-dps');
  assert.deepEqual(range,{min:610,max:664});
  const query=buildRequest(p,{revision:1,league:'Standard',status:'securable',includeCorrupted:true,
    filters:[{key:'p-dps',...range}]}).body.query;
  assert.deepEqual(query.filters.equipment_filters.filters.dps,range);
  assert.deepEqual(query.stats[0].filters,[]);
});

test('shared hybrid effects, defensive properties, Spirit and resistance weights',async()=>{
  for (const game of ['poe1','poe2']) {
    const p=await check({cls:'Shields',base:'Tower Shield',sockets:'',
      properties:'Armour: 300\nChance to Block: 30%',
      mods:['{ Prefix Modifier "Combined" (Tier: 2) }\n+50(40-60) to Armour\n50(40-60)% increased Armour',
        '{ Prefix Modifier "Wall" (Tier: 2) }\n20(16-24)% increased Block chance',
        '+5% to all Elemental Resistances (implicit)','+40(36-41)% to Fire Resistance',
        '+10(9-12)% to Cold and Lightning Resistances'].join('\n--------\n')}, {},undefined,game);
    assert.equal(p.card.propertyRolls.groups.filter(g=>g.keys.includes('p-ar')).length,1);
    assert.deepEqual(firstTierRange(p,'p-ar'),{min:319,max:403});
    assert.deepEqual(firstTierRange(p,'p-block'),{min:29,max:31});
    assert.deepEqual(firstTierRange(p,'total-res'),{min:69,max:80});
    assert.deepEqual(firstTierRange(p,'native-res'),{min:69,max:80});
  }
  const sceptre=await check({cls:'Sceptres',base:'Shrine Sceptre',properties:'Spirit: 150',
    mods:'50(40-60)% increased Spirit'});
  assert.deepEqual(firstTierRange(sceptre,'p-spirit'),{min:140,max:160});
});

test('both games offer pure and hybrid physical tiers even on a bow without those affixes',async()=>{
  for (const game of ['poe1','poe2']) {
    const data=game==='poe1'?require('../data/poe1/PoE1Modifiers/Bows.json'):require('../data/poe2/Rise of the Abyssal/Bows.json');
    const p=await planPriceCheck(copy({base:game==='poe1'?'Spine Bow':'Warmonger Bow',mods:'+10 to Dexterity',sockets:'',
      properties:'Physical Damage: 100-200\nAttacks per Second: 1.50'}),game,1,
      async()=>['prefix','suffix'].map(side=>({side,domain:'normal',mods:data.filter(m=>m.domain==='normal'&&m.side===side)})));
    const percent=p.card.propertyRolls.groups.filter(g=>g.label.startsWith('% Physical Damage'));
    assert.equal(percent.length,2);
    assert.deepEqual(propertyRange(p.card,'p-pdps',new Map(percent.map(g=>[g,g.choices[0]]))),{min:932,max:967});
  }
});

test('quality uses the copied state, and never applies a 20Q bonus to locked equipment', async () => {
  const normal = await check({});
  assert.match(filter(normal,'pdps').qualityPreview.title, /20%/);
  for (const state of ['Corrupted', 'Mirrored', 'Sanctified', 'Unmodifiable', 'Unidentified']) {
    const plan = await check({ state });
    assert.ok(!gear(plan)?.canImprove, state);
    assert.equal(filter(plan,'pdps')?.qualityPreview, undefined, state);
  }
  const high = await check({ properties: 'Quality: +26%\nPhysical Damage: 200-400\nAttacks per Second: 1.50' });
  assert.equal(value(high,'pdps'), 450);
  assert.ok(!gear(high)?.canImprove);
});

test('jewellery projects the selected catalyst from the original stats and respects game and slot', async () => {
  const belt = { cls:'Belts', base:'Leather Belt', properties:'', sockets:'', mods:'+50 to maximum Life\n+30% to Fire Resistance' };
  const boosted = await check(belt, undefined, {catalyst:'Life and Mana'}, 'poe1');
  assert.equal(boosted.card.filters.find(f => f.label.includes('maximum Life')).value, 60);
  assert.equal((await check(belt)).card.catalyst, undefined);
  const ring = { ...belt, cls:'Rings', base:'Ruby Ring', properties:'Quality (Lightning Modifiers): +10%',
    mods:'+33% to Lightning Resistance\n+50 to maximum Life' };
  const changed = await check(ring, undefined, {catalyst:'Life'});
  assert.equal(changed.card.filters.find(f=>f.key==='total-res').value,30);
  assert.equal(changed.card.filters.find(f=>f.label.includes('maximum Life')).value,60);
  const breach = await check({ ...ring, properties:'', base:'Breach Ring',
    mods:'Maximum Quality is 40% (implicit)\n--------\n+50 to maximum Life' }, undefined, {catalyst:'Life'});
  assert.equal(breach.card.filters.find(f=>f.label.includes('maximum Life')).value,70);
  for (const state of ['Corrupted','Mirrored','Sanctified','Unidentified']) {
    assert.equal((await check({...ring, state}, undefined, {catalyst:'Life'})).card.catalyst, undefined);
  }
});
