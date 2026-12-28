require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { listingRow } = require('../src/main/price/market.ts');
const { matchingSales, saleReader } = require('../src/main/price/sales.ts');
const copy = ['Item Class: Rings','Rarity: Rare','Bramble Knot','Iron Ring','--------','Item Level: 84',
  '--------','+78 to maximum Life (fractured)','+42% to Fire Resistance','+36% to Lightning Resistance'].join('\n');
const ring = {name:'Dragon Coil',baseType:'Iron Ring',ilvl:82,frameType:2,
  explicitMods:['+85 to maximum Life','+41% to Fire Resistance','+40% to Cold Resistance']};
const sale = (item,amount=9,currency='c',time=1700000000) => ({item,price:{amount,currency},time});
const search = {revision:1,league:'Standard',exactBase:false,includeCorrupted:false,filters:[]};

test('personal sales can satisfy total attributes with any split, independently of resistance', async () => {
  const p = await planPriceCheck(copy+'\n+27 to Strength\n+26 to Dexterity','poe2',1);
  const filters = [{key:'total-attributes',min:50,max:60},{key:'total-res',min:35}];
  const entries = [[16,40],[18,39],[21,50],[18,25]].map(([all,res])=>sale({...ring,
    implicitMods:['+'+all+' to all Attributes'],explicitMods:['+'+res+'% to Lightning Resistance']}));
  const results = matchingSales(p,{...search,filters},entries);
  assert.equal(results.length,1);
  assert.deepEqual(results[0].comparisons.map(c=>c.amount),[39,54]);
});

test('personal sales match the selected ranges, not names of rares, sellers or affix origins', async () => {
  const p = await planPriceCheck(copy,'poe2',1);
  const life = p.card.filters.find(f=>f.source==='fractured').key;
  const s = {...search, currencies:['chaos','divine'], filters:[{key:life,min:80,max:90},{key:'total-res',min:75},{key:'p-ilvl',max:83}]};
  const entries = [sale(ring), {data:{item:{...ring,baseType:'Ruby Ring'}},amount:2,currency:'div',time:'2026-01-01T00:00:00Z'},
    sale({...ring,corrupted:true}), sale({...ring,baseType:'Amber Amulet'}), sale({...ring,ilvl:84}),
    sale({...ring,league:'Hardcore'}), sale({...ring,frameType:3}),sale(ring,4,'exalted'),
    sale({...ring,explicitMods:['+85 to maximum Life']}),sale({...ring,explicitMods:['+42% to Fire Resistance','+41% to Cold Resistance']}),
    sale({...ring,explicitMods:['+100 to maximum Life',...ring.explicitMods.slice(1)]}),sale(null)];
  const rows = matchingSales(p,s,entries);
  assert.deepEqual(rows.map(r=>[r.kind,r.base,r.price.currency]),[['sale','Ruby Ring','divine'],['sale','Iron Ring','chaos']]);
  assert.equal(rows[1].soldAt,1700000000000);
  assert.equal(rows[0].comparisons.find(c=>c.key===life).listed,'85');
  assert.deepEqual(matchingSales(p,{...s,exactBase:true},entries),rows.slice(1));
  assert.equal(matchingSales(p,{...s,includeCorrupted:true},entries).length,3);
  assert.equal(matchingSales(p,{...s,revision:2},entries).length,0);
  const mixed=[sale(ring),sale({...ring,frameType:1}),sale({...ring,frameType:0})];
  assert.deepEqual(matchingSales(p,{...search,exactRarity:true},mixed).map(r=>r.rarity),['Rare']);
  assert.equal(matchingSales(p,{...search,exactRarity:false,baseItem:true},mixed).length,3);
  assert.equal(matchingSales(p,{...s,baseItem:true},[sale({...ring,frameType:1})]).length,0);
});
test('sales respect unique name, exact base and known open-affix counts',async()=>{
  const p=await planPriceCheck(copy,'poe1',1);
  const s={...search,filters:[{key:'p-open-prefix',min:1}]};
  const item={...ring,extended:{mods:{explicit:[{tier:'P1'},{tier:'S1'},{tier:'S2'}]}}};
  assert.equal(matchingSales(p,s,[sale(item),sale(ring)]).length,1);
  const u=await planPriceCheck(copy.replace('Rare','Unique').replace('Bramble Knot','Blackheart'),'poe1',1);
  const unique={...ring,frameType:3,name:'Blackheart'};
  assert.equal(matchingSales(u,search,[sale(unique),sale({...unique,name:'Another ring'}),sale({...unique,baseType:'Ruby Ring'})]).length,1);
});
test('sale reader is league isolated and refreshes changed files without modifying history',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'price-sales-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const read=saleReader(name=>join(dir,name));
  const write=(league,entries)=>writeFileSync(join(dir,'Standard'),JSON.stringify({league,entries}));
  write('Hardcore',[sale(ring)]);
  assert.deepEqual(await read('Standard'),[]);
  write('Standard',[sale(ring),sale(ring,12)]);
  assert.equal((await read('Standard')).length,2);
  write('Standard',[]);
  assert.deepEqual(await read('Standard'),[]);
  await assert.rejects(read('Missing'),{code:'ENOENT'});
});

test('unordered extended.hashes match across item classes while genuine line and group mismatches reject', async () => {
  const lifeId = 'explicit.stat_3299347043';
  const fireId = 'explicit.stat_3372524247';
  const coldId = 'explicit.stat_4220027924';
  const p = await planPriceCheck(copy, 'poe1', 1);
  const life = p.card.filters.find(f => f.source === 'fractured').key;
  const fire = p.card.filters.find(f => f.label.includes('Fire Resistance')).key;
  const unorderedRing = { ...ring, extended: { hashes: { explicit: [[fireId, [1]], [coldId, [2]], [lifeId, [0]]] } } };
  const built = listingRow({ item: unorderedRing, listing: { price: { amount: 9, currency: 'chaos' } } }, new Set(), 'poe1');
  assert.ok(built.details.filter(d => typeof d === 'object').every(d => d.statId === undefined));
  const matched = matchingSales(p, { ...search, filters: [{ key: life, min: 80 }, { key: fire, min: 40 }] }, [
    sale(unorderedRing),
    sale({ ...ring, extended: { hashes: { explicit: [[fireId, [1]], ['explicit.stat_999', [0]]] } } }),
    sale({ ...ring, explicitMods: [{ description: '+85 to maximum Life', hash: 'explicit.stat_999' }, '+41% to Fire Resistance'],
      extended: { hashes: { explicit: [[lifeId, [0]], [fireId, [1]]] } } }),
    sale({ ...ring, explicitMods: [{ description: '+85 to maximum Life', hash: lifeId }, '+41% to Fire Resistance'] })
  ]);
  assert.equal(matched.length, 2);
  assert.equal(matched[0].comparisons.find(c => c.key === life).listed, '85');
  assert.equal(matched[0].comparisons.find(c => c.key === fire).listed, '41%');
  assert.equal(matchingSales(p, { ...search, filters: [{ key: fire, min: 40 }] }, [
    sale({ ...ring, extended: { hashes: { explicit: [[fireId, [1]], ['explicit.stat_999', [0]]] } } })
  ]).length, 1);

  const jewelPlan = await planPriceCheck(['Item Class: Jewels', 'Rarity: Rare', 'Honour Spark', 'Ruby', '--------',
    'Item Level: 47', '--------', '12% increased Damage with Swords', '18% increased Flammability Magnitude'].join('\n'), 'poe2', 1);
  const swords = jewelPlan.card.filters.find(f => f.label.includes('Swords')).key;
  const flam = jewelPlan.card.filters.find(f => f.label.includes('Flammability')).key;
  const jewelBase = { name: 'Chimeric Glisten', baseType: 'Ruby', ilvl: 47, frameType: 2 };
  const jewelSales = [
    sale({ ...jewelBase, explicitMods: ['10% increased Damage with Swords', '17% increased Flammability Magnitude'],
      extended: { hashes: { explicit: [['explicit.stat_2968503605', []], ['explicit.stat_83050999', []]] } } }),
    sale({ ...jewelBase, explicitMods: ['10% increased Damage with Swords', '17% increased Flammability Magnitude'],
      extended: { hashes: { explicit: [['explicit.stat_2968503605', []], ['explicit.stat_999', []]] } } }),
    sale({ ...jewelBase, explicitMods: [
      { description: '10% increased Damage with Swords', hash: 'explicit.stat_999' },
      { description: '17% increased Flammability Magnitude', hash: 'explicit.stat_2968503605' }
    ] })
  ];
  assert.equal(matchingSales(jewelPlan, { ...search, filters: [{ key: swords, min: 9 }, { key: flam, min: 15 }] }, jewelSales).length, 1);
});

test('tiered waystone and blighted / blight-ravaged map sales match parser bases and preserve tier and blight', async () => {
  const stonePlan = await planPriceCheck(['Item Class: Waystones', 'Rarity: Rare', 'Test', 'Waystone (Tier 15)', '--------',
    'Pack Size: +40%', '--------', 'Item Level: 82'].join('\n'), 'poe2', 1);
  const stoneSelection = { ...search, filters: [{ key: 'p-map_tier', min: 15, max: 15 }, { key: 'p-map_packsize', min: 36 }] };
  const stoneHits = matchingSales(stonePlan, stoneSelection, [
    sale({ name: 'Alpha', baseType: 'Waystone (Tier 15)', frameType: 2, properties: [{ name: 'Pack Size', values: [['+42%', 1]] }] }, 10, 'ex', 1700000100),
    sale({ name: 'Beta', baseType: 'Waystone', frameType: 2, properties: [{ name: 'Waystone Tier', values: [['15', 0]] }, { name: 'Pack Size', values: [['+40%', 1]] }] }, 11, 'ex', 1700000200),
    sale({ name: 'LowTier', baseType: 'Waystone (Tier 14)', frameType: 2, properties: [{ name: 'Pack Size', values: [['+50%', 1]] }] }, 12, 'ex', 1700000300)
  ]);
  assert.deepEqual(stoneHits.map(h => [h.title, h.values['p-map_tier']]), [['Beta', 15], ['Alpha', 15]]);

  const blightedPlan = await planPriceCheck(['Item Class: Maps', 'Rarity: Rare', 'Spore', 'Blighted Map (Tier 14)', '--------',
    'Item Level: 81'].join('\n'), 'poe1', 1);
  const blightedHits = matchingSales(blightedPlan, { ...search, filters: [{ key: 'p-map_tier', min: 14, max: 14 }] }, [
    sale({ name: 'ByName', baseType: 'Blighted Map (Tier 14)', frameType: 2 }, 5, 'c', 1700000100),
    sale({ name: 'ByProp', baseType: 'Blighted Map', frameType: 2, properties: [{ name: 'Map Tier', values: [['14', 0]] }] }, 6, 'c', 1700000200),
    sale({ name: 'ByFlag', baseType: 'Map', blighted: true, frameType: 2, properties: [{ name: 'Map Tier', values: [['14', 0]] }] }, 7, 'c', 1700000300),
    sale({ name: 'Plain', baseType: 'Map (Tier 14)', frameType: 2 }),
    sale({ name: 'Ravaged', baseType: 'Blight-ravaged Map (Tier 14)', frameType: 2 }),
    sale({ name: 'RavagedFlagged', baseType: 'Blight-ravaged Map (Tier 14)', blighted: true, frameType: 2 }),
    sale({ name: 'WrongTier', baseType: 'Blighted Map (Tier 13)', frameType: 2 })
  ]);
  assert.deepEqual(blightedHits.map(h => [h.title, h.values['p-map_tier']]), [['ByFlag', 14], ['ByProp', 14], ['ByName', 14]]);

  const ravagedPlan = await planPriceCheck(['Item Class: Maps', 'Rarity: Rare', 'Rot', 'Blight-ravaged Map (Tier 16)', '--------',
    'Item Level: 83'].join('\n'), 'poe1', 1);
  const ravagedHits = matchingSales(ravagedPlan, { ...search, filters: [{ key: 'p-map_tier', min: 16, max: 16 }] }, [
    sale({ name: 'RavByName', baseType: 'Blight-ravaged Map (Tier 16)', frameType: 2 }, 1, 'div', 1700000100),
    sale({ name: 'RavMixed', baseType: 'Blight-ravaged Map', blighted: true, frameType: 2, properties: [{ name: 'Map Tier', values: [['16', 0]] }] }, 1, 'div', 1700000200),
    sale({ name: 'RavFlag', baseType: 'Map', uberBlighted: true, frameType: 2, properties: [{ name: 'Map Tier', values: [['16', 0]] }] }, 1, 'div', 1700000300),
    sale({ name: 'OnlyBlighted', baseType: 'Blighted Map (Tier 16)', frameType: 2 }),
    sale({ name: 'Plain16', baseType: 'Map (Tier 16)', frameType: 2 })
  ]);
  assert.deepEqual(ravagedHits.map(h => h.title), ['RavFlag', 'RavMixed', 'RavByName']);

  const plainPlan = await planPriceCheck(['Item Class: Maps', 'Rarity: Rare', 'Cloud', 'Map (Tier 14)', '--------',
    'Item Level: 81'].join('\n'), 'poe1', 1);
  const plainHits = matchingSales(plainPlan, { ...search, filters: [{ key: 'p-map_tier', min: 14, max: 14 }] }, [
    sale({ name: 'Blighted Horror', baseType: 'Map (Tier 14)', frameType: 2 }),
    sale({ name: 'ActualBlighted', baseType: 'Blighted Map (Tier 14)', frameType: 2 }),
    sale({ name: 'ActualRavaged', baseType: 'Blight-ravaged Map (Tier 14)', frameType: 2 })
  ]);
  assert.deepEqual(plainHits.map(h => h.title), ['Blighted Horror']);
});

test('cheap prechecks avoid mod decoding and rune art on rejected rows while keeping all hits', async () => {
  const bowCopy = ['Item Class: Bows', 'Rarity: Rare', 'Wind Song', 'Warmonger Bow', '--------',
    'Physical Damage: 150-250', 'Attacks per Second: 1.20', '--------', 'Item Level: 83', '--------',
    '20% increased Attack Speed'].join('\n');
  const bowPlan = await planPriceCheck(bowCopy, 'poe2', 1);
  const speedKey = bowPlan.card.filters.find(f => f.label.includes('Attack Speed')).key;
  const bowSelection = { ...search, exactBase: true, filters: [{ key: 'p-ilvl', min: 82 }, { key: speedKey, min: 18 }] };

  let ilvlReadMods = 0, ilvlReadProps = 0, ilvlReadSockets = 0;
  const badIlvl = { name: 'Low', baseType: 'Warmonger Bow', ilvl: 75, frameType: 2, sockets: [{ group: 0 }, { group: 0 }],
    runeMods: ['36% increased Physical Damage'] };
  Object.defineProperty(badIlvl, 'explicitMods', { get() { ilvlReadMods++; return ['20% increased Attack Speed']; } });
  Object.defineProperty(badIlvl, 'properties', { get() { ilvlReadProps++; return []; } });
  Object.defineProperty(badIlvl, 'socketedItems', { get() { ilvlReadSockets++; return []; } });

  let missingModReadProps = 0, missingModReadSockets = 0;
  const missingMod = { name: 'NoSpeed', baseType: 'Warmonger Bow', ilvl: 84, frameType: 2, sockets: [{ group: 0 }, { group: 0 }],
    explicitMods: ['+50 to Accuracy Rating'], runeMods: ['36% increased Physical Damage'] };
  Object.defineProperty(missingMod, 'properties', { get() { missingModReadProps++; return []; } });
  Object.defineProperty(missingMod, 'socketedItems', { get() { missingModReadSockets++; return []; } });

  let lowRollReadSockets = 0;
  const lowRoll = { name: 'Slow', baseType: 'Warmonger Bow', ilvl: 84, frameType: 2, sockets: [{ group: 0 }, { group: 0 }],
    explicitMods: ['10% increased Attack Speed'], runeMods: ['36% increased Physical Damage'] };
  Object.defineProperty(lowRoll, 'socketedItems', { get() { lowRollReadSockets++; return []; } });

  const goodBow = { name: 'Fast', baseType: 'Warmonger Bow', ilvl: 84, frameType: 2, sockets: [{ group: 0 }, { group: 0 }],
    explicitMods: ['22% increased Attack Speed'], runeMods: ['36% increased Physical Damage'],
    socketedItems: [{ typeLine: '[Rune|Perfect Iron Rune]' }, { baseType: 'Iron Rune' }] };

  const bulk = Array.from({ length: 1500 }, (_, i) => sale({
    name: 'Filler ' + i, baseType: i % 3 === 0 ? 'Warmonger Bow' : 'Iron Ring', ilvl: i % 2 === 0 ? 70 : 84, frameType: 2,
    explicitMods: ['+50 to Accuracy Rating'], sockets: [{ group: 0 }, { group: 0 }], runeMods: ['36% increased Physical Damage']
  }, 5, 'ex', 1700000000 + i));
  const entries = [sale(badIlvl, 1, 'div', 1700005000), ...bulk, sale(missingMod, 1, 'div', 1700005001),
    sale(lowRoll, 1, 'div', 1700005002), sale(goodBow, 3, 'div', 1700005003)];

  const hits = matchingSales(bowPlan, bowSelection, entries);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].title, 'Fast');
  assert.deepEqual(hits[0].details.find(d => d.source === 'rune').runeArt.map(a => a.name), ['Perfect Iron Rune', 'Iron Rune']);
  assert.equal(ilvlReadMods, 0);
  assert.equal(ilvlReadProps, 0);
  assert.equal(ilvlReadSockets, 0);
  assert.equal(missingModReadProps, 0);
  assert.equal(missingModReadSockets, 0);
  assert.equal(lowRollReadSockets, 0);
});

test('runes count for total resistance but cannot satisfy the explicit and implicit minimum',async()=>{
  const plan=await planPriceCheck(copy,'poe2',1);
  const filters=[{key:'total-res',min:50},{key:'native-res',min:40}];
  const common={...ring,implicitMods:['+6% to all Elemental Resistances'],runeMods:['+12% to Fire Resistance']};
  const entries=[10,11].map(n=>sale({...common,explicitMods:['+'+n+'% to Fire and Cold Resistances']},n));
  const results=matchingSales(plan,{...search,filters},entries);
  assert.deepEqual(results.map(r=>r.price.amount),[11]);
  assert.deepEqual(results[0].comparisons.map(c=>c.amount),[52,40]);
  // A crafted roll counts even when it is the only resistance besides the rune.
  const crafted=matchingSales(plan,{...search,filters},[sale({...ring,runeMods:common.runeMods,explicitMods:[],craftedMods:['+45% to Cold Resistance']},12)]);
  assert.deepEqual(crafted.map(r=>r.comparisons.map(c=>c.amount)),[[57,45]]);
});
