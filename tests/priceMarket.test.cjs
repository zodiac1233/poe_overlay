// The tests inject a transport. They never contact the Trade website.
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PriceMarket, listingRow } = require('../src/main/price/market.ts');
const { gunzipSync, gzipSync } = require('node:zlib');
const browserQuery = link => JSON.parse(gunzipSync(Buffer.from(new URL(link).pathname.split('/').at(-1), 'base64url')));
const { buildRequest } = require('../src/main/price/query.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { compareListings } = require('../src/main/price/compare.ts');
const { groupAffixes, listingSide, filterSide } = require('../src/renderer/price/affixes.ts');

const life = 'explicit.stat_3299347043';
test('Total attributes combines distinct flat attributes and searches the sum in both games', async () => {
  const { propertyRange } = require('../src/shared/priceStats.ts');
  const { suggestedRange, selectedByRule } = require('../src/shared/price.ts');
  const amulet = ['Item Class: Amulets','Rarity: Rare','Dawn Heart','Lapis Amulet','--------','Item Level: 80',
    '--------','+14 to Intelligence (implicit)','--------','{ Suffix Modifier "of Dexterity" (Tier: 3) }',
    '+26(25-28) to Dexterity','{ Suffix Modifier "of Strength" (Tier: 3) }','+27(25-28) to Strength',
    '{ Suffix Modifier "of Frost" (Tier: 2) }','+39% to Cold Resistance'].join('\n');
  const key = 'total-attributes';
  for (const game of ['poe1','poe2']) {
    const plan = await planPriceCheck(amulet,game,1);
    const total = plan.card.filters.find(f=>f.key===key);
    assert.equal(total.value,67);
    assert.equal(total.source,'total');
    assert.equal(!!total.picked,false);
    assert.equal(selectedByRule(total,{properties:false,thresholds:{'property:total-attributes':0}}),true);
    assert.deepEqual(total.propertyTiers.map(t=>t.tier),[3,3]);
    assert.deepEqual(suggestedRange(total,10),{min:60});
    const groups = plan.card.propertyRolls.groups.filter(g=>g.keys.includes(key));
    assert.equal(groups.length,2);
    assert.deepEqual(propertyRange(plan.card,key,new Map(groups.map(g=>[g,g.choices[0]]))),{min:64,max:70});
    const filters = [{key,min:60,max:80},{key:'total-res',min:30}];
    const query = buildRequest(plan,{revision:1,league:'Standard',status:'securable',filters}).body.query;
    if (game==='poe2') assert.deepEqual(query.stats[0].filters[0],{id:'pseudo.pseudo_total_attributes',value:{min:60,max:80}});
    else assert.deepEqual(query.stats[1],{type:'weight',value:{min:60,max:80},filters:
      ['strength','dexterity','intelligence'].map(name=>({id:'pseudo.pseudo_total_'+name,value:{weight:1}}))});
    const item = {baseType:'Lapis Amulet',implicitMods:['+12 to all Attributes'],
      explicitMods:['+15 to Strength and Intelligence','+33% to Fire Resistance','10% increased Strength','+3 to Dexterity per Level']};
    const [row] = compareListings(plan,filters,[listingRow({...hit(),item},new Set(),game)]);
    assert.deepEqual(row.comparisons.map(c=>[c.key,c.listed,c.difference]),[['total-res','33%',-6],[key,'66',-1]]);
    assert.equal(row.details.filter(line=>line.matched).length,3);
  }
  const ring = ['Item Class: Rings','Rarity: Rare','Dawn Heart','Iron Ring','--------','Item Level: 80','--------'];
  for (const [lines,value] of [
    [['+15 to Strength (implicit)','+25 to Strength','10% increased Intelligence'],undefined],
    [['+23 to Strength','+24 to Dexterity'],47],
    [['+12 to Strength and Intelligence'],24],
    [['+10 to all Attributes'],30],
  ]) {
    const plan = await planPriceCheck([...ring,...lines].join('\n'),'poe2',1);
    assert.equal(plan.card.filters.find(f=>f.key===key)?.value,value);
  }
});

test('Death Rush corruption enhancement searches and compares only the enchant roll', async () => {
  const copy = [
    'Item Class: Rings','Rarity: Unique','Death Rush','Emerald Ring','--------','Requires: Level 26',
    '--------','Item Level: 67','--------','{ Corruption Enhancement — Mana }',
    '20(20-30)% increased Mana Regeneration Rate','--------','{ Implicit Modifier — Attack }',
    '+159(120-160) to Accuracy Rating','--------','{ Unique Modifier — Attack }',
    '+80(75-125) to Accuracy Rating','{ Unique Modifier — Evasion }','+78(75-125) to Evasion Rating',
    '{ Unique Modifier — Life, Physical, Attack }','Leech 5% of Physical Attack Damage as Life',
    '{ Unique Modifier }','You gain Onslaught for 4 seconds on Kill','--------',
    'To truly appreciate life you must be there when it ends','--------','Corrupted'
  ].join('\n');
  const plan = await planPriceCheck(copy,'poe2',1);
  const mana = plan.card.filters.find(f=>f.label.includes('Mana Regeneration'));
  assert.equal(mana.source,'enchant');
  assert.equal(mana.corruptedEnchant,true);
  assert.deepEqual(mana.bounds,{min:20,max:30});
  assert.equal(plan.card.filters.filter(f=>f.corruptedEnchant).length,1);
  assert.deepEqual(plan.card.filters.filter(f=>f.label.includes('Accuracy')).map(f=>f.source),['implicit','explicit']);
  const filters = [{key:mana.key,min:20}];
  const query = buildRequest(plan,{revision:1,league:'Standard',status:'securable',includeCorrupted:true,filters}).body.query;
  assert.deepEqual(query.stats[0].filters,[{id:'enchant.stat_789117908',value:{min:20}}]);

  const item = {name:'Death Rush',baseType:'Emerald Ring',corrupted:true,explicitMods:['25% increased Mana Regeneration Rate']};
  const [plain,enchanted] = compareListings(plan,filters,[item,{...item,enchantMods:['24% increased Mana Regeneration Rate']}]
    .map(item=>listingRow({...hit(),item},new Set(),'poe2')));
  assert.equal(plain.comparisons[0].listed,undefined);
  assert.equal(enchanted.comparisons[0].listed,'24%');
  assert.match(enchanted.comparisons[0].label,/^Vaal · /);
  const ordinary = await planPriceCheck(copy.replace('{ Corruption Enhancement — Mana }','{ Enchant Modifier — Mana }'),'poe2',1);
  assert.equal(ordinary.card.filters.find(f=>f.source==='enchant').corruptedEnchant,undefined);
});

test('special affixes search and compare by stat without requiring their origin', async () => {
  for (const game of ['poe1','poe2']) {
    const origins = game === 'poe2' ? ['fractured','desecrated','crafted','mutated','bloodforged','bloodmark','cow']
      : ['fractured','crafted','veiled','imbued'];
    for (const source of origins) {
      const copy = ['Item Class: Rings','Rarity: Rare','Havoc Eye','Iron Ring','--------','Item Level: 80','--------',
        '{ Prefix Modifier "Vigorous" (Tier: 2) }','+76 to maximum Life (' + source + ')'].join('\n');
      const plan = await planPriceCheck(copy,game,1);
      const filter = plan.card.filters.find(f=>f.label.includes('maximum Life'));
      if (['bloodforged','bloodmark','cow'].includes(source)) assert.ok(filter.bloodforged);
      else assert.equal(filter.source,source);
      const filters = [{key:filter.key,min:70,max:85}];
      const query = buildRequest(plan,{revision:1,league:'Standard',status:'securable',filters}).body.query;
      if (game === 'poe1') {
        assert.deepEqual(query.stats[1], {type:'count', value:{min:1}, filters:
          ['explicit','fractured','crafted'].map(source=>({id:life.replace('explicit',source),value:{min:70,max:85}}))});
      } else assert.deepEqual(query.stats,[{type:'and',filters:[{id:life,value:{min:70,max:85}}]}]);
      for (const group of ['explicit',...origins,'implicit']) {
        const key = ['bloodforged','bloodmark','cow'].includes(group) ? 'explicit' : group;
        const item = {baseType:'Iron Ring',[key+'Mods']:['+80 to maximum Life'],
          extended:{hashes:{[key]:[[life.replace('explicit',group),[0]]]}}};
        const [row] = compareListings(plan,filters,[listingRow({...hit(),item},new Set(),game)]);
        assert.equal(row.comparisons[0].difference,group==='implicit' ? undefined : 4,source+' vs '+group);
        assert.equal(row.details.some(line=>line.matched && line.source===key),group!=='implicit');
      }
    }
  }
});

test('special rolls preserve custom pick keys and merge with the ordinary roll once', async () => {
  for (const [game,source,domain] of [['poe2','desecrated','desecrated'],['poe1','crafted','master']]) {
    const copy = ['Item Class: Rings','Rarity: Rare','Havoc Eye','Iron Ring','--------','Item Level: 80','--------',
      '{ Prefix Modifier "Strong" (Tier: 1) }','+40 to maximum Life',
      '{ Prefix Modifier "Vigorous" (Tier: 2) }','+36 to maximum Life ('+source+')'].join('\n');
    const plan = await planPriceCheck(copy,game,1,async()=>[{domain,side:'prefix',mods:[{family:'Life',
      tiers:[{tier_name:'Vigorous',tier_level:1,text_plain:'1 +(30-40) to maximum Life'}]}]}]);
    const rows=plan.card.filters.filter(f=>f.label.includes('maximum Life'));
    assert.equal(rows.length,1);
    assert.equal(rows[0].value,76);
    assert.equal(rows[0].source,source);
    assert.equal(rows[0].rules[0].id,domain+':P:Life:0:'+life.replace('explicit',source));
    assert.equal(plan.targets.get(rows[0].key).id,life);
    if (game === 'poe1') {
      const filters = [{key:rows[0].key,min:68,max:80}];
      const group = buildRequest(plan,{revision:1,league:'Standard',status:'securable',filters}).body.query.stats[1];
      assert.deepEqual(group, { type:'weight', value:{min:68,max:80}, filters:
        ['explicit','fractured','crafted'].map(source=>({id:life.replace('explicit',source),value:{weight:1}})) });
    }
  }
});

test('a hidden veil cannot add an origin-only requirement', async () => {
  const copy = ['Item Class: Rings','Rarity: Rare','Havoc Eye','Iron Ring','--------','Item Level: 80','--------',
    'Veiled (veiled)'].join('\n');
  const plan = await planPriceCheck(copy,'poe1',1);
  const veil = plan.card.filters.find(f=>f.source==='veiled');
  assert.ok(veil.unavailable && !veil.picked && !plan.targets.has(veil.key));
});

test('checked flat attack damage compares the actual range, even on a cached or hashless listing', async () => {
  for (const game of ['poe1','poe2']) {
    const copy = ['Item Class: Boots','Rarity: Unique','Wake of Destruction','Secured Leggings','--------',
      'Armour: 54','Energy Shield: 20','--------','Item Level: 78','--------',
      'Adds 1 to 43(30-50) Lightning damage to Attacks'].join('\n');
    const plan = await planPriceCheck(copy,game,1);
    const filter = plan.card.filters.find(f=>f.label.startsWith('Adds'));
    assert.equal(filter.value,22);
    const selected = [{key:'p-ar',min:47},{key:filter.key,min:19}];
    const item = {name:'Wake of Destruction',baseType:'Secured Leggings',extended:{ar:69,es:25},
      implicitMods:['Adds 1 to 23 Lightning damage to Attacks'],
      explicitMods:['Adds 1 to 98 Lightning damage to Spells','Adds 1 to 56 Cold Damage to Attacks',
        {description:'Adds 1 to 49 [Lightning|Lightning damage] to Attacks'}]};
    const cached = listingRow({...hit(),item},new Set(),game);
    const original = structuredClone(cached);
    const [row] = compareListings(plan,selected,[cached]);
    assert.deepEqual(row.comparisons.map(s => [s.label.toLowerCase(),s.yours,s.listed,s.difference]),[
      ['lightning damage to attacks','1–43','1–49',3], ['armour','65','69',4]
    ]);
    assert.deepEqual(row.details.filter(d=>d.matched).map(d=>d.text),['Adds 1 to 49 Lightning damage to Attacks']);
    const next = await planPriceCheck(copy.replace('1 to 43','2 to 42'),game,2);
    assert.equal(compareListings(next,selected,[cached])[0].comparisons[0].yours,'2–42');
    assert.deepEqual(cached,original);
    const id = plan.targets.get(filter.key).id;
    for (const hash of [id, id.split('.')[1], 'explicit.stat_999']) {
      item.explicitMods.at(-1).hash = hash;
      const [listed] = compareListings(plan,selected,[listingRow({...hit(),item},new Set([id]),game)]);
      assert.equal(listed.comparisons[0].listed,hash === 'explicit.stat_999' ? undefined : '1–49');
    }
    item.explicitMods.pop();
    const [unknown] = compareListings(plan,selected,[listingRow({...hit(),item},new Set(),game)]);
    assert.equal(unknown.comparisons[0].listed,undefined);
    assert.equal(unknown.comparisons[0].difference,undefined);
    assert.ok(!unknown.details.some(d=>d.matched));
  }
});

test('Ruby comparisons follow selected stat text and source across Trade metadata formats', async () => {
  const plan = await planPriceCheck(['Item Class: Jewels','Rarity: Rare','Honour Spark','Ruby','--------',
    'Item Level: 47','--------','12% increased Damage with Swords','18% increased Flammability Magnitude'
  ].join('\n'),'poe2',1);
  const selected = plan.card.filters.filter(f=>f.source==='explicit').map(({key})=>({key}));
  const lines = ['10% increased Damage with [Sword|Swords]', '12% increased Thorns damage',
    '17% increased [Flammability] Magnitude', '22% increased Stun Buildup with Maces',
    '10% increased Damage with Maces', '6% increased Damage with Swords while Dual Wielding'];
  const ids = ['explicit.stat_83050999', '', 'explicit.stat_2968503605'];
  for (const variant of ['opaque','numeric','options','legacy']) {
    const item = {name:'Chimeric Glisten', baseType:'Ruby', ilvl:34, implicitMods:['9% increased Flammability Magnitude'],
      explicitMods:lines.map((description,i)=>({description, mods:[{tier:i<2?'P1':'S1'}],
        hash: variant==='opaque' ? 'display.'+i : variant==='numeric' ? ids[i]?.split('_')[1] : ids[i]+'|0'}))};
    if (variant==='legacy') {
      item.explicitMods = lines;
      item.extended = {hashes:{explicit:ids.slice().reverse().map(id=>[id,[]])}};
    }
    const [row] = compareListings(plan,selected,[listingRow({...hit(),item},new Set(),'poe2')]);
    assert.deepEqual(row.comparisons.map(s=>[s.yours,s.listed,s.difference]),[['12%','10%',-2],['18%','17%',-1]],variant);
    assert.equal(row.details.filter(d=>d.matched).length,2);
  }
});

test('selected resistance totals and explicit rolls keep their own scope and unit', async () => {
  const plan = await planPriceCheck(['Item Class: Rings','Rarity: Rare','Fire Coil','Ruby Ring','--------',
    'Item Level: 80','--------','+22% to Fire Resistance (implicit)','--------','+40% to Fire Resistance',
    '+5% to all Elemental Resistances'].join('\n'),'poe1',1);
  const selected = plan.card.filters.filter(f=>f.source==='total'||f.label.startsWith('+40')).map(({key})=>({key}));
  const item = {baseType:'Ruby Ring', implicitMods:['+20% to Fire Resistance'],
    explicitMods:['+35% to Fire Resistance','+9% to all Elemental Resistances']};
  const [row] = compareListings(plan,selected,[listingRow({...hit(),item})]);
  assert.deepEqual(row.comparisons.map(s=>[s.key,s.yours,s.listed,s.difference]),[
    ['total-res','77%','82%',5],['native-res','77%','82%',5],[selected.at(-1).key,'40%','35%',-5]
  ]);
});
const request = (extra = {}) => ({
  game: 'poe2', league: 'Standard', signedInMode: false, ...extra,
  body: { query: {status:{option:'securable'}, stats:[{type:'and', filters:[{id:life}]}], filters:{}}, sort:{ price:'asc'} }
});
const hit = (index=1) => ({
  item: {
    name:'<<set:M>>Test '+index, typeLine:'[Bows|Short Bow]', ilvl:84,
    properties:[{name:'Physical Damage',values:[['175-225',1]]}, {name:'Attacks per Second',values:[['1.50',1]]}],
    sockets:[{group:0},{group:0},{group:0},{group:1}],
    explicitMods:[{hash:life,description:'+50 to [Life|maximum Life]',mods:[{tier:'P2'}]},'20% increased Attack Speed'],
    implicitMods:['[ShamanOnlyMods|Bonded]: +4 to Strength'],
    extended:{hashes:{explicit:[[life,[0]],['explicit.stat_210067635',[1,2]]]},mods:{explicit:[{}, {tier:'S1'},{tier:'S3'}]}}
  },
  listing: {price:{currency:'divine',amount:index+1}, indexed:'2026-08-01T02:01:20Z', account:{name:'Seller '+index}}
});
const mock = (count=16) => {
  const calls=[];
  const transport = async (url, init, signed) => {
    calls.push({url,init,signed});
    return Response.json(init.method==='POST'
      ? {id:'abc-123_', result:Array.from({length:count},(_, i) => 'item'+i), total:count, inexact:count>100}
      : {result:Array.from({length:Math.min(count,10)},(_, i)=>hit(i))});
  };
  return {transport,calls};
};

test('group interleaved prefixes and suffixes without moving the trade metadata to a different stat', () => {
  const lines = ['11% increased Damage with Maces', '8% increased amount of Life Leeched',
    'Damage Penetrates 6% Fire Resistance', 'Gain 1 Rage when Hit by an Enemy'];
  const mods = ['P1','S1','P1','S1'].map(tier => ({tier}));
  for (const game of ['poe1','poe2']) {
    const item = { name:'Fulgent Joy', baseType:'Ruby', ilvl:80, implicitMods:['Implicit effect'] };
    if (game === 'poe1') {
      item.explicitMods = lines;
      item.extended = {mods:{explicit:mods}, hashes:{explicit:lines.map((_,i) => ['stat'+i,[i]])}};
    } else {
      item.explicitMods = lines.map((description,i) => ({description, hash:'stat'+i, mods:[mods[i]]}));
    }
    const {details} = listingRow({...hit(),item}, new Set(['stat1']), game);
    const original = structuredClone(details);
    const group = groupAffixes(details, listingSide);
    assert.deepEqual(group.lines.map(d => d.text ?? d),
      ['Item level 80','Implicit · Implicit effect',lines[0],lines[2],lines[1],lines[3]]);
    assert.equal(group.firstSuffix, group.lines[4]);
    assert.equal(group.firstSuffix.matched, true);
    assert.deepEqual(details, original);
  }
});

test('only separate unambiguous affixes, preserving special lines, mixed rolls and badge order', () => {
  const rune = {tiers:[]}, suffix = {tiers:['S2','S1']}, prefix = {tiers:['P4']};
  const hybrid = {tiers:['P1','S1']}, unknown = {tiers:['T1']}, crafted = {tiers:['P2']};
  const group = groupAffixes([rune,suffix,hybrid,prefix,unknown,crafted],listingSide);
  assert.deepEqual(group.lines,[rune,prefix,crafted,suffix,hybrid,unknown]);
  assert.equal(group.firstSuffix, suffix);
  assert.deepEqual(suffix.tiers,['S2','S1']);
  for (const oneSide of [[rune,suffix,hybrid],[unknown,prefix],[rune],[]]) {
    assert.deepEqual(groupAffixes(oneSide,listingSide),{lines:oneSide,firstSuffix:undefined});
  }
  const merged = {contributors:[{side:'Prefix'},{side:'Prefix'}]};
  const mixed = {contributors:[{side:'Suffix'},{side:'Prefix'}]};
  const explicit = {side:'Suffix'};
  assert.deepEqual(groupAffixes([explicit,mixed,merged],filterSide),
    {lines:[merged,explicit,mixed],firstSuffix:explicit});
});

test('rune graphics use socketed names before totals and follow the right mod in a listing', () => {
  const data = hit();
  const rune = '36% increased Physical Damage';
  Object.assign(data.item, {baseType:'Warmonger Bow', runeMods:[{description:rune,hash:'rune.stat_1'}],
    sockets:[{group:0},{group:0}], socketedItems:[
      {socket:0, typeLine:'[Rune|Perfect Iron Rune]',icon:'https://example.invalid/unknown.png'},
      {socket:1, baseType:'Iron Rune'}
    ]});
  const lines = () => listingRow(data,new Set(['rune.stat_1']),'poe2').details.filter(d=>d.runeArt);
  assert.deepEqual(lines(),[{text:rune,tiers:[],matched:true,source:'rune',statId:'rune.stat_1',runeArt:[
    {name:'Perfect Iron Rune',imageLocal:'augments/perfect_iron_rune.webp'},
    {name:'Iron Rune',imageLocal:'augments/iron_rune.webp'}
  ]}]);
  data.item.socketedItems = [{name:'Lesser Desert Rune'}, {typeLine:'Lesser Iron Rune'}];
  data.item.runeMods = ['14% increased Physical Damage','Adds 4 to 6 Fire Damage'];
  const names = () => lines().map(l=>l.runeArt.map(a=>a.name));
  assert.deepEqual(names(),[['Lesser Iron Rune'],['Lesser Desert Rune']]);
  delete data.item.socketedItems;
  assert.deepEqual(names(),[['Lesser Iron Rune'],['Lesser Desert Rune']]);
  data.item.runeMods = [rune];
  assert.deepEqual(names(),[[]]);
  data.item.socketedItems = [{typeLine:'Unknown',icon:'https://example.invalid/unknown.png'}];
  assert.deepEqual(names(),[[]]);
  assert.ok(listingRow(data,new Set(),'poe1').details.every(d=>!d.runeArt));
});

test('one search and one page, maximum ten offers, manual link reuses the same search', async () => {
  const {transport,calls}=mock(192);
  const market=new PriceMarket(transport);
  const req=request();
  const link=market.browserUrl(req);
  assert.deepEqual(browserQuery(link),req.body.query);
  assert.equal(calls.length,0);
  const result=await market.search(req);
  assert.equal(result.message,undefined);
  assert.equal(result.rows.length,10);
  assert.equal(result.total,192);
  assert.equal(result.inexact,true);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,'https://www.pathofexile.com/api/trade2/search/Standard');
  assert.deepEqual(JSON.parse(calls[0].init.body),req.body);
  assert.equal(calls[0].init.method,'POST');
  assert.equal(calls[0].init.credentials,'omit');
  assert.equal(calls[0].init.redirect,'error');
  assert.equal(calls[1].init.method,'GET');
  assert.equal(calls[1].url,'https://www.pathofexile.com/api/trade2/fetch/item0,item1,item2,item3,item4,item5,item6,item7,item8,item9?query=abc-123_');
  assert.equal(market.browserUrl(req),'https://pathofexile2.com/trade/search/poe2/Standard/abc-123_');
  const first = result.rows[0];
  assert.equal(first.kind,'listing');
  assert.equal(first.title,'Test 0');
  assert.equal(first.price.currency,'divine');
  assert.equal(first.seller,'Seller 0');
  assert.equal(first.listedAt,Date.parse('2026-08-01T02:01:20Z'));
  assert.equal(first.base,'Short Bow');
  assert.deepEqual(first.summary,['300 pDPS','1.5 APS']);
  assert.ok(first.details.includes('Sockets 4'));
  assert.ok(!first.details.some(line => typeof line === 'string' && line.includes('linked')));
  assert.ok(listingRow(hit(0),new Set(),'poe1').details.includes('Sockets 4 · 3 linked'));
  assert.deepEqual(first.details.filter(d=>d.matched),[{text:'+50 to maximum Life',tiers:['P2'],matched:true,source:'explicit',statId:life}]);
  assert.ok(first.details.some(d=>d.text==='Implicit · Bonded: +4 to Strength'));
  assert.deepEqual(first.details.at(-1).tiers,['S1','S3']);
});

test('no results or invalid entries never become priced offers', async () => {
  const {transport,calls}=mock(0);
  const result=await new PriceMarket(transport).search(request());
  assert.equal(calls.length,1);
  assert.equal(result.total,0);
  assert.deepEqual(result.rows,[]);
  assert.equal(result.message,undefined);
  for (const raw of [null, {},{...hit(),gone:true},{...hit(),listing:{}},{...hit(),item:{}},
    { ...hit(), listing:{price:{amount:0,currency:'chaos'}} },{...hit(),listing:{price:{amount:NaN,currency:'chaos'}}}]) {
    assert.equal(listingRow(raw),undefined);
  }
  const ring=hit();
  ring.item={typeLine:'Iron Ring', extended:{ar:235,ev:75,es:15}, corrupted:true, explicitMods:[
    {description:'+10 to Mana',flags:{crafted:true}},{description:'+4 to Strength',flags:['fractured']} ]};
  const offer=listingRow(ring);
  assert.equal(offer.title,'Iron Ring');
  assert.deepEqual(offer.summary,['15 ES','235 Armour','75 Evasion']);
  assert.ok(offer.details.includes('Corrupted'));
  assert.ok(offer.details.some(d=>d.text==='Crafted · +10 to Mana'));
  assert.ok(offer.details.some(d=>d.text==='Fractured · +4 to Strength'));
});

test('cache is isolated by game, league, identity mode and query, and expires', async () => {
  let now=100000;
  const {transport,calls}=mock();
  const market=new PriceMarket(transport,()=>now);
  await market.search(request());
  assert.equal((await market.search(request())).cached,true);
  assert.equal(calls.length,2);
  for (const change of [{game:'poe1'},{league:'Hardcore'},{signedInMode:true}]) {
    now+=2000;
    assert.equal((await market.search(request(change))).cached,undefined);
  }
  assert.equal(calls.length,8);
  assert.equal(calls.at(-1).init.credentials,'include');
  assert.equal(calls.at(-1).signed,true);
  now+=60000;
  assert.equal((await market.search(request())).cached,undefined);
  assert.equal(calls.length,10);
  market.clearSession();
  assert.deepEqual(browserQuery(market.browserUrl(request())),request().body.query);
});

test('server cooldown is respected across games and identity changes, with no scheduled retry', async () => {
  let now=25000;
  let count=0;
  const market=new PriceMarket(async()=>{
    if (count++ === 0) return new Response('',{status:429,headers:{'Retry-After':'12'}});
    return Response.json({id:'different',result:[],total:0});
  },()=>now);
  const result=await market.search(request());
  assert.equal(result.retryAt,37000);
  assert.match(result.message,/limited/);
  now+=11999;
  market.clearSession();
  assert.equal((await market.search(request({signedInMode:true,game:'poe1'}))).retryAt,37000);
  assert.equal(count,1);
  now+=2;
  assert.equal(count,1);
  assert.equal((await market.search(request())).total,0);
  assert.equal(count,2);
});

test('rate windows from response headers are respected even on HTTP 200', async () => {
  let now=15500;
  const market=new PriceMarket(async()=>Response.json({id:'ok',result:[]},{headers:{
    'X-Rate-Limit-Rules':'ip,account',
    'X-Rate-Limit-IP':'5:10:60,12:60:180',
    'X-Rate-Limit-IP-State':'3:10:0,12:60:0',
    'X-Rate-Limit-Account':'10:10:30',
    'X-Rate-Limit-Account-State':'1:10:0'
  }}),()=>now);
  const first=await market.search(request());
  assert.equal(first.message,undefined);
  now+=30000;
  const second=await market.search(request({league:'Hardcore'}));
  assert.equal(second.retryAt,75500);
  assert.equal((await market.search(request())).cached,true);
});

test('blocked, malformed and rejected searches stop and keep the browser option available', async () => {
  for(const [response,reason] of [
    [new Response('internal error',{status:400}),/rejected/],
    [new Response('sign in',{status:403}),/verification/],
    [new Response('<html>verify</html>'),/unavailable/],
    [Response.json({id:'../elsewhere',result:['A']}),/Unexpected/],
    [Response.json({id:'A',result:['bad?raw=true']}),/Unexpected/],
    [Response.json({error:{message:'untrusted'}}),/Unexpected/]
  ]) {
    let called=0;
    const market=new PriceMarket(async()=>{called++;return response;});
    const reply=await market.search(request());
    assert.match(reply.message,reason);
    assert.doesNotMatch(reply.message,/untrusted|internal error|<html>/);
    assert.equal(called,1);
    assert.deepEqual(browserQuery(market.browserUrl(request())),request().body.query);
  }
});

test('closing a search aborts late responses before a second request or cache write', async () => {
  let complete;
  let received;
  let calls=0;
  const market=new PriceMarket(async(_,init)=>{
    calls++;
    received=init.signal;
    return new Promise(resolve=>{complete=resolve});
  });
  const task=market.search(request());
  market.cancel();
  assert.ok(received.aborted);
  complete(Response.json({id:'abc',result:['def']}));
  const result=await task;
  assert.match(result.message,/stopped/);
  assert.equal(calls,1);
  assert.deepEqual(browserQuery(market.browserUrl(request())),request().body.query);
});

test('optional price currency is validated and participates in query identity', async () => {
  const plan=await planPriceCheck('Item Class: Stackable Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 1/20','poe1',1);
  const opts={revision:1, league:'Standard',status:'available',filters:[],currency:'divine'};
  assert.deepEqual(buildRequest(plan,opts).body.query.filters.trade_filters.filters.price,{option:'divine'});
  assert.throws(()=>buildRequest(plan,{...opts,currency:'unknown'}));
});

test('long compressed PoE2 searches can fetch and reopen the same results', async () => {
  const req=request();
  const id=gzipSync(JSON.stringify(req.body.query)).toString('base64url');
  assert.ok(id.length>128);
  const calls=[];
  const market=new PriceMarket(async url=>{
    calls.push(new URL(url));
    return Response.json(calls.length===1?{id,result:['item'],total:1}:{result:[hit()]});
  });
  const result=await market.search(req);
  assert.equal(result.rows.length,1);
  assert.equal(calls[1].searchParams.get('query'),id);
  assert.equal(new URL(market.browserUrl(req)).pathname.split('/').at(-1),id);
  assert.deepEqual(browserQuery(market.browserUrl(req)),req.body.query);
});

test('only a definite empty search can omit its reference, and offers never accept unchecked paths', async () => {
  const mock = async result => {
    let requests=0;
    const market=new PriceMarket(async () => { requests++;return Response.json(result); });
    const reply=await market.search(request());
    assert.equal(requests,1);
    assert.deepEqual(browserQuery(market.browserUrl(request())),request().body.query);
    return reply;
  };
  const empty=await mock({total:0,result:[]});
  assert.equal(empty.total,0);
  assert.equal(empty.message,undefined);
  for(const invalid of [{result:[]},{result:['offer'],total:1},{total:0,error:{code:12},result:[]},
    {id:'a'.repeat(8210),result:['offer']},{id:'valid',result:['../../test']},{id:'valid',result:['fake%2Fid']}]) {
    const reply=await mock(invalid);
    assert.match(reply.message,/Unexpected/);
  }
});

test('auto pace matches windows by duration and respects the tightest account, IP and fetch budgets', async () => {
  let now = 99_000;
  const calls = [];
  const market = new PriceMarket(async (_, {method}) => {
    calls.push(method);
    if (method === 'POST') return Response.json({id:'sale', result:['item1'],total:1},{headers:{
      'X-Rate-Limit-Rules':'IP, Account',
      'X-Rate-Limit-IP':'8:10:15,12:60:180',
      'X-Rate-Limit-IP-State':'4:60:0,2:10:0',
      'X-Rate-Limit-Account':'8:30:100',
      'X-Rate-Limit-Account-State':'7:30:0'
    }});
    return Response.json({result:[hit()]},{headers:{
      'X-Rate-Limit-Rules':'client',
      'X-Rate-Limit-Client':'15:60:90',
      'X-Rate-Limit-Client-State':'13:60:0'
    }});
  },()=>now);
  const result = await market.search(request(),true);
  assert.equal(result.readyAt,119_000);
  assert.ok(market.nextSearchAt() <= now);
  const snapshot = market.tradeLimits('poe2', false);
  assert.deepEqual(snapshot, { readyAt:0, autoAt:119_000, windows:[
    {endpoint:'search', observedAt:99_000, rules:[
      {rule:'ip', seconds:10, used:2, limit:8},
      {rule:'ip', seconds:60, used:4, limit:12},
      {rule:'account', seconds:30, used:7, limit:8}
    ]},
    {endpoint:'fetch', observedAt:99_000, rules:[{rule:'client', seconds:60, used:13, limit:15}]}
  ]});
  assert.deepEqual(market.tradeLimits('poe2', true).windows, []);
  assert.deepEqual(market.tradeLimits('poe1', false).windows, []);
  assert.equal((await market.search(request(),true)).cached,true);
  now+=19_999;
  const pending=await market.search(request({league:'Hardcore'}),true);
  assert.equal(pending.deferred,true);
  assert.equal(pending.retryAt,119_000);
  assert.deepEqual(market.tradeLimits('poe2', false), snapshot);
  assert.deepEqual(calls,['POST','GET']);
  now++;
  assert.equal((await market.search(request({league:'Hardcore'}),true)).rows.length,1);
  assert.deepEqual(calls,['POST','GET','POST','GET']);
});

test('active restrictions on a fetch response govern the next search even after the window closes', async () => {
  let now = 15_000, calls = 0;
  const market = new PriceMarket(async (_, {method}) => {
    calls++;
    if (method === 'POST') return Response.json({id:'sale',result:['hit'],total:1});
    return Response.json({result:[hit()]},{headers:{
      'X-Rate-Limit-Rules':'ip,account',
      'X-Rate-Limit-IP':'4:10:30,12:60:90',
      'X-Rate-Limit-IP-State':'12:60:0,2:10:0',
      'X-Rate-Limit-Account':'10:60:90',
      'X-Rate-Limit-Account-State':'8:60:87'
    }});
  },()=>now);
  assert.equal((await market.search(request(),true)).readyAt,102_000);
  assert.equal(market.tradeLimits('poe2',false).windows[0].endpoint,'fetch');
  now+=62_000;
  market.clearSession();
  assert.deepEqual(market.tradeLimits('poe2',false).windows,[]);
  for (const automatic of [false,true]) {
    const result=await market.search(request({game:'poe1',signedInMode:true}),automatic);
    assert.equal(result.deferred,true);
    assert.equal(result.retryAt,102_000);
  }
  assert.equal(calls,2);
});

test('an HTTP 429 with a date Retry-After is a stop, not an auto resubmission request', async () => {
  let now = Date.UTC(2026,0,10), calls = 0;
  const market = new PriceMarket(async () => {
    calls++;
    return new Response('',{status:429,headers:{'Retry-After':new Date(now+80_000).toUTCString()}});
  },()=>now);
  const result=await market.search(request(),true);
  assert.equal(result.deferred,undefined);
  assert.equal(result.retryAt,now+80_000);
  now+=70_000;
  assert.equal((await market.search(request(),true)).deferred,true);
  assert.equal(calls,1);
});

test('listing details show item property text, granted skills and modifier origins without duplicate Bonded headings', () => {
  const row=listingRow({...hit(),item:{
    typeLine:'[Equipment|Boots]',ilvl:77,
    properties:[
      {name:'Evasion Rating',values:[['1,035',1]]},
      {name:'Spirit',values:[[42,0]]},
      {name:'Lasts {0} Seconds',values:[['5.00',0]],displayMode:3},
      {name:'Consumes %0 of %1 Charges on use',values:[['6',0],['24',0]],displayMode:3},
      {name:'Charges remaining',values:[['54',0]],displayMode:1}
    ],
    requirements:[{name:'Level',values:[['40',0]]},{name:'Dex',values:[['31',0]]}],
    grantedSkills:[{name:'[Skill|Grants Skill]: Level {0} [Fireball]',values:[['18',0]],displayMode:3}],
    bondedMods:['[ShamanOnlyMods|Bonded]:',{description:'Bonded: +3 to Dexterity'},'Additional Arrow'],
    crucibleMods:['+6 to Mana'], scourgeMods:['-7 to Strength'], enchantMods:['20% increased Movement Speed']
  }},new Set(),'poe2');
  assert.deepEqual(row.requirements,['Level 40','Dex 31']);
  assert.equal(row.values['p-ev'],1035);
  assert.equal(row.values['p-spirit'],42);
  const lines=row.details.map(d=>d.text??d);
  for (const line of ['Lasts 5.00 Seconds','Consumes 6 of 24 Charges on use','54 Charges remaining',
    'Grants Skill: Level 18 Fireball','Bonded · +3 to Dexterity','Bonded · Additional Arrow',
    'Scourge · -7 to Strength','Crucible · +6 to Mana']) assert.ok(lines.includes(line),line);
  assert.ok(!lines.some(t=>/Bonded · Bonded|%0|\{0\}/.test(t)));
});

test('listing states stack across item, affix, and legacy Trade metadata without matching item names', () => {
  const flags = (data, game = 'poe2') => listingRow({...hit(), item: {
    name: 'Of Blood', baseType: 'Warmonger Bow', ...data
  }}, new Set(), game).flags;
  assert.deepEqual(flags({corrupted: true, fractured: true, desecrated: true, explicitMods: [
    {description:'Always Poison on Hit with Attacks', mods:[{name:'of Blood',tier:'S1'}]},
    {description:'+10 to Mana',flags:['fractured']}
  ]}), ['Corrupted','Fractured','Bloodforged','Desecrated']);
  assert.deepEqual(flags({explicitMods:[{flags:{desecrated:true}}, {flags:['fractured']}],
    extended:{mods:{explicit:[{name:'of Blood'}]}}}), ['Fractured','Bloodforged','Desecrated']);
  assert.deepEqual(flags({fracturedMods:['+10 to Mana'], desecratedMods:['+8 to Strength']}),
    ['Fractured','Desecrated']);
  assert.deepEqual(flags({fracturedMods:[], desecratedMods:[], explicitMods:[{mods:[{name:'of Bloodlust'}]}]}),[]);
  assert.deepEqual(flags({bloodforged:true}), ['Bloodforged']);
  assert.deepEqual(flags({corrupted:true, fractured:true, explicitMods:[{mods:[{name:'of Blood'}]}]},'poe1'),
    ['Corrupted','Fractured']);
});

test('a mixed-tier fractured roll keeps both labels and only marks the affected line', () => {
  const row = listingRow({...hit(), item: {
    name: 'Dread Branch', baseType: 'Warmonger Bow', corrupted: true,
    explicitMods: [
      {description:'126% increased Physical Damage', mods:[{tier:'P7',flags:['fractured']},{tier:'P5'}]},
      {description:'+25 to Accuracy Rating',mods:[{tier:'P5'}]},
      {description:'Always Poison on Hit with Attacks',mods:[{tier:'S1',name:'of Blood'}]},
      {description:'+9 to Strength',flags:{desecrated:true}}
    ]
  }}, new Set(), 'poe2');
  const lines = row.details.filter(d => typeof d !== 'string');
  assert.deepEqual(lines[0].tiers, ['P7','P5']);
  assert.deepEqual(lines.map(line => line.states ?? []), [['Fractured'],[],['Bloodforged'],['Desecrated']]);
  assert.equal(lines[2].source, 'explicit');
});

test('three-hour budgets with headroom do not delay the second currency or the next edit', async () => {
  const limits = require('./priceLimitFixture.cjs');
  const calls = [];
  let now = 100_000;
  const market = new PriceMarket(async (_, {method}) => {
    calls.push([method,now]);
    now += 40;
    return method === 'POST'
      ? Response.json({id:'query',result:['sale'],total:1},{headers:limits.search})
      : Response.json({result:[hit()]},{headers:limits.fetch});
  }, () => now);
  const priced = option => {
    const req = request({signedInMode:true});
    req.body.query.filters.trade_filters = {filters:{price:{option}}};
    return req;
  };
  const pair = priced('exalted_divine');
  const chaos = priced('chaos');
  const first = await market.search(pair,true);
  assert.equal(first.rows.length,1);
  assert.ok(first.readyAt <= now, 'unexpected delay of ' + (first.readyAt - now) + ' ms');
  assert.equal((await market.search(chaos,true)).rows.length,1);
  assert.deepEqual(calls,[['POST',100000],['GET',100040],['POST',100080],['GET',100120]]);
  assert.equal((await market.search(pair,true)).cached,true);
  now += 400;
  const edit = priced('exalted_divine');
  edit.body.query.stats[0].filters[0].value = {min:42};
  assert.equal((await market.search(edit,true)).rows.length,1);
  assert.equal(calls.length,6);
});

test('missing rate headers keep a short fallback between requests', async () => {
  let now = 50_000;
  const market = new PriceMarket(async () => Response.json({result:[],total:0}), () => now);
  await market.search(request());
  const other = request({league:'Hardcore'});
  assert.equal((await market.search(other,true)).retryAt,51_500);
  now += 1500;
  assert.equal((await market.search(other,true)).total,0);
});

test('healthy new headers release earlier auto pacing', async () => {
  let now = 10_000;
  const market = new PriceMarket(async () => Response.json({result:[],total:0},{headers:{
    'X-Rate-Limit-IP':'8:30:60',
    'X-Rate-Limit-IP-State':now === 10_000 ? '7:30:0' : '2:30:0'
  }}), () => now);
  const first = await market.search(request(),true);
  assert.equal(first.readyAt,25_000);
  now += 2000;
  const fresh = await market.search(request({league:'Hardcore'}));
  assert.ok(fresh.readyAt <= now);
  assert.equal((await market.search(request({game:'poe1'}),true)).deferred,undefined);
});

test('live trade phase distinguishes a slow response from an enforced wait and disappears on cancel', async () => {
  let now = 12000;
  const seen = [];
  let complete;
  const market = new PriceMarket(async (_, {method}) => {
    seen.push(market.tradeLimits('poe2',false).pending);
    assert.equal(market.tradeLimits('poe2',true).pending,undefined);
    now += 300;
    return method === 'POST' ? Response.json({id:'query',result:['sale'],total:1}) :
      new Promise(resolve => { complete = () => resolve(Response.json({result:[]})); });
  },()=>now);
  const pending = market.search(request());
  await new Promise(resolve => setImmediate(resolve));
  const before = market.tradeLimits('poe2',false);
  market.cancel();
  const after = market.tradeLimits('poe2',false);
  complete();
  await pending;
  assert.deepEqual(seen,[{endpoint:'search',startedAt:12000},{endpoint:'fetch',startedAt:12300}]);
  assert.deepEqual(before.pending,seen[1]);
  assert.equal(after.pending,undefined);
});

test('long soft pacing stays bounded and a rejected query can confirm a fresh budget',async()=>{
  let now=100000;
  const market=new PriceMarket(async()=>Response.json(now===100000?{result:[],total:0}:{error:{code:2}},{
    status:now===100000?200:400,headers:{'X-Rate-Limit-IP':'600:10800:300',
    'X-Rate-Limit-IP-State':now===100000?'598:10800:0':'2:10800:0'}
  }),()=>now);
  const first=await market.search(request());
  assert.equal(first.readyAt-now,36000);
  assert.ok(first.manualAt<=now);
  now+=100;
  const failed=await market.search(request({league:'Standard 2'}));
  assert.ok(failed.message);
  assert.ok(market.nextSearchAt(true)<=now);
});

test('display estimates expire separately for staggered requests and different windows', async () => {
  const { estimatedTradeUsage } = require('../src/shared/price.ts');
  let now = 100000;
  let count = 1;
  const market = new PriceMarket(async () => Response.json({total:0,result:[]},{headers:{
    'X-Rate-Limit-Rules':'account,ip',
    'X-Rate-Limit-Account':'3:5:30', 'X-Rate-Limit-Account-State':(++count)+':5:0',
    'X-Rate-Limit-IP':'8:10:30,15:60:60', 'X-Rate-Limit-IP-State':count+':10:0,'+(count+2)+':60:0'
  }}),()=>now);
  await market.search(request());
  now += 2000;
  await market.search(request({league:'Hardcore'}));
  const [{observedAt,rules}] = market.tradeLimits('poe2',false).windows;
  const usage = at => [5,10,60].map(s => estimatedTradeUsage(rules.find(r=>r.seconds===s),observedAt,at));
  assert.deepEqual(usage(104999),[3,3,5]);
  assert.deepEqual(usage(105000),[1,3,5]);
  assert.deepEqual(usage(107000),[0,3,5]);
  assert.deepEqual(usage(110000),[0,1,5]);
  assert.deepEqual(usage(116000),[0,0,5]);
  assert.deepEqual(usage(162000),[0,0,0]);
  assert.equal(market.nextSearchAt(),107000);
});

test('one elemental roll suggests total res, with a separate optional explicit and implicit weighted sum', async () => {
  const item = ['Item Class: Boots','Rarity: Rare','Dusk Step','Apostle Leggings','--------','Item Level: 80','--------',
    '+20% to Lightning Resistance'].join('\n');
  for (const game of ['poe1','poe2']) {
    const plan = await planPriceCheck(item,game,1);
    assert.ok(plan.card.filters.find(f=>f.key==='total-res').picked);
    assert.ok(!plan.card.filters.find(f=>f.label.includes('Lightning Resistance')).picked);
  }
  const plan = await planPriceCheck(item+'\n--------\n+8% to all Elemental Resistances (implicit)\n--------\n+12% to Fire Resistance (rune)','poe2',1);
  const native = plan.card.filters.find(f=>f.key==='native-res');
  assert.ok(!native.picked);
  assert.equal(native.value,44);
  assert.equal(plan.card.filters.find(f=>f.key==='total-res').value,56);
  const filters = [{key:'total-res',min:50},{key:'native-res',min:40,max:54}];
  const stats = buildRequest(plan,{revision:1,league:'Standard',status:'securable',filters}).body.query.stats;
  assert.equal(stats[0].filters[0].id,'pseudo.pseudo_total_elemental_resistance');
  assert.equal(stats[1].type,'weight');
  assert.deepEqual(stats[1].value,{min:40,max:54});
  const weights = Object.fromEntries(stats[1].filters.map(f=>[f.id,f.value.weight]));
  assert.equal(weights['implicit.stat_2901986750'],3);
  assert.equal(weights['explicit.stat_4277795662'],2);
  assert.equal(weights['explicit.stat_3393628375'],1);
  assert.equal(weights['explicit.stat_1671376347'],1);
  assert.ok(Object.keys(weights).every(id=>/^(implicit|explicit)\./.test(id)));
  const row = listingRow({...hit(),item:{baseType:'Apostle Leggings',explicitMods:['+10% to Fire and Cold Resistances'],
    implicitMods:['+6% to all Elemental Resistances'],runeMods:['+12% to Fire Resistance']}},new Set(),'poe2');
  const [compared] = compareListings(plan,filters,[row]);
  assert.deepEqual(compared.comparisons.map(c=>c.amount),[50,38]);
});

test('PoE 1 Vaal and transfigured gems search for the gem that was copied', async () => {
  const gem = (name, ...extra) => ['Item Class: Skill Gems\nRarity: Gem\n' + name, 'Spell, AoE\nLevel: 20 (Max)\nQuality: +20% (augmented)', 'Requirements:\nLevel: 70', ...extra].join('\n--------\n');
  const type = async (text, game = 'poe1') => buildRequest(await planPriceCheck(text, game, 1), { revision: 1, league: 'Standard', status: 'securable', filters: [] }).body.query.type;
  assert.equal(await type(gem('Grace', 'Vaal Grace', 'Corrupted')), 'Vaal Grace');
  assert.equal(await type(gem('Grace')), 'Grace');
  assert.deepEqual(await type(gem('Arc of Surging')), { option: 'Arc', discriminator: 'alt_x' });
  assert.equal(await type(gem('Purity of Fire')), 'Purity of Fire', 'an ordinary "of" gem is not a variant');
});

test('using up the search allowance leaves Live lookups free, a 429 does not', async () => {
  const request = { game: 'poe2', league: 'Standard', signedInMode: false, body: { query: { type: 'a' } } };
  const answer = (status, headers) => new PriceMarket(async () => Response.json({ result: [], total: 0 }, { status, headers }), () => 100_000);
  const full = answer(200, { 'X-Rate-Limit-IP': '60:300:60', 'X-Rate-Limit-IP-State': '60:300:0' });
  await full.search(request);
  assert.equal(full.fetchBlockedUntil(), 0);
  assert.equal(full.nextSearchAt(), 400_000);
  const limited = answer(429, { 'Retry-After': '30' });
  await limited.search(request);
  assert.equal(limited.fetchBlockedUntil(), 130_000);
});

test('catalyst quality on a listing counts as its quality', () => {
  const row = name => listingRow({ id: 'x', listing: { price: { amount: 1, currency: 'divine' } },
    item: { typeLine: 'Gold Ring', properties: [{ name, values: [['+40%', 1]] }] } }, new Set(), 'poe2');
  assert.equal(row('Quality (Resistance Modifiers)').values['p-quality'], 40);
  assert.equal(row('Quality').values['p-quality'], 40);
});

test('one flat elemental roll offers its average across elements, preserving individual rolls and tier ranges', async () => {
  const { propertyRange } = require('../src/shared/priceStats.ts');
  const { suggestedRange } = require('../src/shared/price.ts');
  const copy = `Item Class: Gloves
Rarity: Rare
Eagle Hand
Bound Cuffs
--------
Armour: 89
Energy Shield: 25
--------
Requires: Level 65, 44 Str, 44 Int
--------
Sockets: S
--------
Item Level: 82
--------
+75 to maximum Life (rune)
--------
{ Prefix Modifier "Annealed" (Tier: 4) — Damage, Physical, Attack }
Adds 8(6-10) to 13(12-17) Physical Damage to Attacks
{ Prefix Modifier "Scorching" (Tier: 4) — Damage, Elemental, Fire, Attack }
Adds 14(11-16) to 26(21-26) Fire damage to Attacks
{ Desecrated Prefix Modifier "Athlete's" (Tier: 1) — Life }
+159(140-159) to maximum Life
{ Suffix Modifier "of the Lightning" (Tier: 2) — Elemental, Lightning, Resistance }
+39(36-40)% to Lightning Resistance
{ Suffix Modifier "of Dueling" (Tier: 1) — Attack }
+2 to Level of all Melee Skills
{ Suffix Modifier "of the Volcano" (Tier: 3) — Elemental, Fire, Resistance }
+31(31-35)% to Fire Resistance
--------
Note: ~b/o 60 divine`;
  const key = 'total-ele-attack';
  const plan = await planPriceCheck(copy, 'poe2', 1);
  const total = plan.card.filters.find(f => f.key === key);
  assert.equal(total.value, 20);
  assert.deepEqual(suggestedRange(total, 10), { min: 18 });
  assert.deepEqual(total.propertyTiers.map(t => t.affix), ['Scorching']);
  assert.ok(plan.card.filters.some(f => f.label === 'Adds 14 to 26 Fire damage to Attacks'));
  const group = plan.card.propertyRolls.groups.find(g => g.keys.includes(key));
  assert.deepEqual(propertyRange(plan.card, key, new Map([[group, group.choices[0]]])), { min: 16, max: 21 });
  const filters = [{ key, min: 18, max: 25.5 }];
  const selection = { revision: 1, league: 'Standard', status: 'securable', filters };
  const query = buildRequest(plan, selection).body.query;
  assert.deepEqual(query.stats[0].filters, []);
  const weighted = query.stats[1];
  assert.equal(weighted.type, 'weight');
  assert.deepEqual(weighted.value, { min: 18, max: 25.5 });
  assert.deepEqual(weighted.filters.map(f => f.id).sort(), ['explicit.stat_1573130764', 'explicit.stat_1754445556',
    'explicit.stat_4067062424', 'implicit.stat_1573130764', 'implicit.stat_1754445556', 'rune.stat_1573130764']);
  assert.ok(weighted.filters.every(f => f.value.weight === 1));
  assert.throws(() => buildRequest(plan, { ...selection, filters: [{ key }] }), /minimum or maximum/);
  const mods = ['Adds 5 to 14 Cold Damage to Attacks', 'Adds 1 to 21 Lightning damage to Attacks',
    'Adds 2 to 15 Chaos damage to Attacks', 'Adds 6 to 9 Physical Damage to Attacks', 'Adds 7 to 17 Cold damage to Spells',
    'Adds 6 to 17 Fire damage', 'Adds 4 to 7 Cold damage to Attacks while moving'];
  const item = { name: 'Other Gloves', baseType: 'Bound Cuffs', frameType: 2, explicitMods: mods };
  const [row] = compareListings(plan, filters, [listingRow({ ...hit(), item }, new Set(), 'poe2')]);
  assert.deepEqual(row.comparisons.map(c => [c.yours, c.listed, c.difference]), [['20', '20.5', 0.5]]);
  assert.equal(row.details.filter(d => d.matched).length, 2);
  const { matchingSales } = require('../src/main/price/sales.ts');
  const sales = [item, { ...item, explicitMods: mods.slice(1) }].map(item => ({ item, price: { amount: 9, currency: 'div' }, time: 1700000000 }));
  assert.deepEqual(matchingSales(plan, selection, sales).map(s => s.comparisons[0].amount), [20.5]);
  const other = await planPriceCheck(copy.split('{ Prefix Modifier')[0] + mods.join('\n'), 'poe1', 1);
  assert.equal(other.card.filters.find(f => f.key === key).value, 20.5);
  assert.equal(buildRequest(other, selection).body.query.stats[0].filters[0].id, 'pseudo.pseudo_adds_elemental_damage_to_attacks');
});

test('signed-in listings can Travel, and the token never leaves the main process', async () => {
  for (const [game, whisper, page] of [
    ['poe2', 'https://www.pathofexile.com/api/trade2/whisper', 'https://www.pathofexile.com/trade2/search/poe2/Standard/'],
    ['poe1', 'https://www.pathofexile.com/api/trade/whisper', 'https://www.pathofexile.com/trade/search/Standard/']
  ]) {
    for (const signedInMode of [true, false]) {
      const market = new PriceMarket(async (_, init) => Response.json(init.method === 'POST'
        ? { id: 'abc+1=', result: ['item0', 'item1'], total: 2 }
        : { result: [0, 1].map(i => ({ id: 'item' + i, ...hit(i), listing: { ...hit(i).listing, ...(!i && { hideout_token: 'SECRET' }) } })) }));
      const result = await market.search(request({ game, signedInMode }));
      assert.deepEqual(result.rows.map(row => !!row.travel), [signedInMode, false]);
      assert.doesNotMatch(JSON.stringify(result), /SECRET/);
      assert.deepEqual(market.travelOffer('item0'), signedInMode ? { game, token: 'SECRET', url: whisper, referer: page + 'abc%2B1%3D' } : undefined);
      assert.equal(market.travelOffer('item1'), undefined);
      market.clearSession();
      assert.equal(market.travelOffer('item0'), undefined, 'signing in or out drops the tokens');
    }
  }
});
