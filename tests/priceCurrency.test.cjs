// Exercise the exchange provider parsers, the game/league cache and UI math.
// Only synthetic data is used here. These tests never contact Trade or a provider.
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { HistoryPrices } = require('../src/main/services/historyPrices.ts');
const { HOUR_MS } = require('../src/shared/historyPrices.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { buildRequest } = require('../src/main/price/query.ts');
const { readLocalRates } = require('../src/main/price/localRates.ts');
const { money, rateHint, values } = require('../src/renderer/price/comparison.ts');

const amounts = (...args) => values(...args).map(q => q.amount);
const closed = (Math.floor(Date.now() / HOUR_MS) - 1) * HOUR_MS;
const quote = value => ({ timestamp: closed / 1000, lastTradeAt: closed / 1000, value, volume: 5 });
const watch = { items: [
  { id: 1, name: 'Divine Orb', chaos: quote(200) },
  { id: 2, name: 'Exalted Orb', chaos: quote(5) },
  { id: 3, name: 'Orb of Fusing', divine: quote(0.001) }
]};
const scout = { Items: [
  [1,'Exalted Orb','exalted',1/40], [2,'Chaos Orb','chaos',1/80],
  [3,'Greater Exalted Orb','greater-exalted-orb',1/8], [4,'Regal Orb','regal',1/400],
].map(([ItemId,Text,ApiId,Price]) => ({ItemId,Text,ApiId,PriceLogs:[
  {Time:new Date(closed + HOUR_MS).toISOString(), Price: 66},
  {Time:new Date(closed).toISOString(), Price}
]})) };
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'xile-currency-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('currency copies keep the actual stack count and exact trade name in both games', async () => {
  for (const g of ['poe1','poe2']) {
    for (const [stack, count] of [['6/20',6],['1,234 / 5,000',1234],['42',42],['0/10',1],['',1]]) {
      const p = await planPriceCheck(`Item Class: Stackable Currency\r\nRarity: Currency\r\nExalted Orb\r\n--------\r\nStack Size: ${stack}\r\n--------\r\nAugments a rare item with a new random modifier`,g,8);
      assert.equal(p.card.base,'Exalted Orb');
      assert.equal(p.card.stackSize,count);
      assert.deepEqual(p.card.filters,[]);
      const r = buildRequest(p,{revision:8,league:'Standard',status:'securable',currency:'divine',filters:[]});
      assert.equal(r.body.query.type,'Exalted Orb');
      assert.equal(r.body.query.filters.trade_filters.filters.price.option,'divine');
    }
  }
  const gem = await planPriceCheck('Item Class: Uncut Skill Gems\nRarity: Currency\nUncut Skill Gem (Level 18)\n--------\nItem Level: 82','poe2',9);
  assert.equal(gem.card.stackSize,1);
  assert.equal(gem.card.base,'Uncut Skill Gem (Level 18)');
});

test('PoE2 Lineage Support Gems use the currency exchange, including accented names, while ordinary supports stay on Trade', async t => {
  const uruk = [
    'Item Class: Support Gems',
    'Rarity: Gem',
    "Uruk's Smelting",
    '--------',
    'Support, Lineage, Physical',
    'Category: Armour Demolisher',
    '--------',
    'Support Requirements: +5 Str',
    '--------',
    'Supports any Skill, causing Armour Break it inflicts to be stronger.',
  ].join('\n');
  const lineage = await planPriceCheck(uruk, 'poe2', 10);
  assert.equal(lineage.card.base, "Uruk's Smelting");
  assert.equal(lineage.card.rarity, 'Gem');
  assert.equal(lineage.card.stackSize, 1);
  assert.deepEqual(lineage.card.filters, []);

  const accented = await planPriceCheck(
    "Item Class: Support Gems\nRarity: Gem\nMórrigan's Insight\n--------\nSupport, Lineage, Trigger, Cold",
    'poe2', 11,
  );
  assert.equal(accented.card.stackSize, 1);

  const regularSupport = await planPriceCheck(
    'Item Class: Support Gems\nRarity: Gem\nBrutality\n--------\nSupport, Physical\n--------\nSupport Requirements: +5 Str',
    'poe2', 12,
  );
  assert.equal(regularSupport.card.stackSize, undefined);

  const poe1Support = await planPriceCheck(
    'Item Class: Support Gems\nRarity: Gem\nAwakened Brutality Support\n--------\nSupport, Lineage, Physical\nLevel: 5 (Max)',
    'poe1', 13,
  );
  assert.equal(poe1Support.card.stackSize, undefined);

  const dir = folder(t), calls = [];
  const lineageDir = [
    { ApiId: 'uruks-smelting', Text: "Uruk's Smelting", CategoryApiId: 'lineagesupportgems', ItemId: 4601 },
    { ApiId: 'mórrigans-insight', Text: "Mórrigan's Insight", CategoryApiId: 'lineagesupportgems', ItemId: 4700 },
    { ApiId: 'oisins-oath', Text: "Oisín's Oath", CategoryApiId: 'lineagesupportgems', ItemId: 4701 },
  ];
  const provider = async url => {
    calls.push(url);
    if (url.endsWith('/Items')) return Response.json(lineageDir);
    if (new URL(url).searchParams.get('category') === 'lineagesupportgems') {
      return Response.json({
        Items: lineageDir.map((item, idx) => ({
          ...item,
          PriceLogs: [{ Time: new Date(closed).toISOString(), Price: [0.25, 2, 0.5][idx] }],
        })),
      });
    }
    return Response.json(scout);
  };
  const prices = new HistoryPrices(dir, provider);
  const rates = await readLocalRates(prices, 'poe2', 'Standard', ["Uruk's Smelting"], Date.now(), true);
  assert.deepEqual(amounts("Uruk's Smelting", 1, rates), [10, 20, 0.25]);
  const morrigan = await readLocalRates(prices, 'poe2', 'Standard', ["Mórrigan's Insight"], Date.now(), true);
  assert.deepEqual(amounts("Mórrigan's Insight", 1, morrigan), [80, 160, 2]);
  const oisin = await readLocalRates(prices, 'poe2', 'Standard', ["Oisín's Oath"], Date.now(), true);
  assert.deepEqual(amounts("Oisín's Oath", 2, oisin), [40, 80, 1]);
  assert.equal(calls.length, 3);
  assert.match(calls[2], /category=lineagesupportgems/);
});

test('PoE2 shares bulk exchange categories across concurrent selections and restarts', async t => {
  const dir = folder(t), calls=[];
  const directory = ['Preserved Rib','Preserved Jawbone'].map((Text,i)=>({
    ApiId:Text.toLowerCase().replace(' ','-'), Text, CategoryApiId:'abyss', ItemId:10+i, CurrentPrice:70
  }));
  const provider = async url => {
    calls.push(url);
    if (url.endsWith('/Items')) return Response.json(directory);
    if (new URL(url).searchParams.get('category') === 'abyss') return Response.json({Items:directory.map(item=>({
      ...item, PriceLogs:[{Time:new Date(closed).toISOString(), Price:1/20}]
    }))});
    return Response.json(scout);
  };
  const prices = new HistoryPrices(dir,provider);
  const request = (name, source = prices) => readLocalRates(source,'poe2','Standard',[name],Date.now(),true);
  const [a,b,c] = await Promise.all([request('Greater Exalted Orb'),request('Regal Orb'),request('Preserved Rib')]);
  assert.equal(calls.length,3);
  assert.match(calls[1], /Standard\/Items$/);
  assert.match(calls[2], /category=abyss.*dataPoints=8.*referenceCurrency=divine/);
  assert.doesNotMatch(calls.join(' '), /preserved|undiscovered/i);
  assert.deepEqual(amounts('Preserved Rib',2,c),[4,8,0.1]);
  assert.match(calls[0],/Leagues\/Standard\/Currencies\/ByCategory\?/);
  assert.doesNotMatch(calls[0],/exalted|regal|undiscovered/i);
  assert.deepEqual(amounts('Exalted Orb',40,a),[40,80,1]);
  assert.deepEqual(amounts('Greater Exalted Orb',8,a),[40,80,1]);
  assert.deepEqual(amounts('reg',400,b),[40,80,1]);
  assert.deepEqual(amounts('Undiscovered Currency',20,await request('Undiscovered Currency')),[undefined,undefined,undefined]);
  assert.equal(a.exalted.time, closed);
  const restarted = await request('Greater Exalted Orb', new HistoryPrices(dir,provider));
  assert.deepEqual(amounts('Greater Exalted Orb',8,restarted),[40,80,1]);
  assert.equal(restarted.exalted.time,closed);
  const other = await request('Preserved Jawbone', new HistoryPrices(dir,provider));
  assert.deepEqual(amounts('Preserved Jawbone',1,other),[2,4,0.05]);
  assert.equal(calls.length,3);
});

test('PoE1 quotes use the same cross rates as Merchant History, isolated from PoE2 and other leagues', async t => {
  const dir = folder(t), calls=[];
  const prices = new HistoryPrices(dir,async url => { calls.push(url); return Response.json(watch); });
  const a = await readLocalRates(prices,'poe1','Standard',['Orb of Fusing'], Date.now(),true);
  assert.equal(calls.length,1);
  assert.match(calls[0],/poe\.watch\/exchange\/ratios\?game=poe1&league=Standard/);
  assert.deepEqual(amounts('Divine Orb',1,a),[40,200,1]);
  assert.deepEqual(amounts('fuse',1000,a),[40,200,1]);
  for (const [game,league] of [['poe1','Hardcore'],['poe2','Standard']]) {
    const offline = await readLocalRates(prices,game,league,['fuse']);
    assert.deepEqual(amounts('fuse',5,offline),[undefined,undefined,undefined]);
  }
  assert.equal(calls.length,1);
});

test('identity survives a provider outage, partial quotes stay honest, retry-after blocks further refreshes', async t => {
  let calls=0;
  const source = new HistoryPrices(folder(t), async () => {
    calls++;
    return new Response('',{status:429,headers:{'retry-after':'180'}});
  });
  for (const g of ['poe1', 'poe1', 'poe2', 'poe2']) {
    const rates = await readLocalRates(source,g,'Standard',['ex'],Date.now(),true);
    assert.deepEqual(amounts('Ex',7,rates),[7,undefined,undefined]);
    assert.deepEqual(amounts('Chaos Orb',1,rates),[undefined,1,undefined]);
    assert.deepEqual(amounts('Divine Orb',3,rates),[undefined,undefined,3]);
  }
  assert.equal(calls,2, 'each provider has its own cooldown');
  const partial = {chaos:{value:1/250,time:closed},divine:{value:1,time:Date.now()}};
  assert.deepEqual(amounts('Chaos Orb',250,partial),[undefined,250,1]);
  assert.deepEqual(amounts('Chaos Orb',0,partial),[undefined,undefined,undefined]);
  assert.deepEqual(amounts('perfect-chaos-orb',1,partial),[undefined,undefined,undefined]);
  assert.match(rateHint(values('Chaos Orb',9,partial)[0]),/No recent/);
  assert.match(money(0.00000004),/^</);
  assert.notEqual(money(0.00004),'0');
});

test('a provider failure blocks only that provider across leagues and restarts', async t => {
  const dir = folder(t);
  for (const unavailable of ['poe1', 'poe2']) {
    const path = join(dir, unavailable);
    require('node:fs').mkdirSync(path);
    const calls = [];
    const available = unavailable === 'poe1' ? 'poe2' : 'poe1';
    const fetch = async url => {
      const game = url.includes('poe.watch') ? 'poe1' : 'poe2';
      calls.push(game);
      if (game === unavailable) return new Response('', {status:429,headers:{'retry-after':'7200'}});
      return Response.json(game === 'poe2' ? scout : watch);
    };
    const quote = async (source, game, league) =>
      amounts('Divine Orb', 1, await readLocalRates(source,game,league,[],Date.now(),true));
    const source = new HistoryPrices(path, fetch);
    assert.deepEqual(await quote(source,unavailable,'Standard'),[undefined,undefined,1]);
    const restarted = new HistoryPrices(path, fetch);
    assert.deepEqual(await quote(restarted,unavailable,'Hardcore'),[undefined,undefined,1]);
    assert.deepEqual(await quote(restarted,available,'Standard'),[40,available === 'poe2' ? 80 : 200,1]);
    assert.deepEqual(calls,[unavailable,available]);
  }
});

test('preserve asking order across currencies until cross-rates exist',()=>{
  const {orderedPage,comparable}=require('../src/renderer/price/comparison.ts');
  const rows=['exalted','divine','chaos'].map((currency,i)=>({price:{currency,amount:[10,1,500][i]}}));
  for(const rates of [undefined,{divine:{value:1,time:1}}]){
    const page=orderedPage(rows,'chaos',rates);
    assert.equal(comparable(page),false);
    assert.deepEqual(page.map(p=>p.row),rows);
  }
});

test('a warm snapshot returns while another league is awaiting its provider',async t=>{
  const dir=folder(t);
  await readLocalRates(new HistoryPrices(dir,async()=>Response.json(scout)),'poe2','Standard',[],Date.now(),true);
  let release,started;
  const blocked=new Promise(resolve=>started=resolve);
  const source=new HistoryPrices(dir,async()=>{started();return new Promise(resolve=>release=()=>resolve(Response.json(scout)));});
  const cold=readLocalRates(source,'poe2','Hardcore',[],Date.now(),true);
  await blocked;
  try {
    const warm=readLocalRates(source,'poe2','Standard',[],Date.now(),true);
    const rates=await Promise.race([warm,new Promise(resolve=>setTimeout(()=>resolve({}),200))]);
    assert.ok(rates.chaos && rates.exalted);
  } finally {release();await cold;}
});

test('equivalent prices can finish a small search or defer just an expensive missing currency', () => {
  const { equivalentPage, mergePage } = require('../src/renderer/price/currencySearch.ts');
  const time = 100 * HOUR_MS;
  const rates = { divine:{value:1,time}, chaos:{value:0.01,time}, exalted:{value:0.001,time} };
  const units = ['exalted','chaos','divine'];
  const rows = Array.from({length:10},(_,i)=>({ listingId:String(i), price:{amount:1+i,currency:'exalted'} }));
  const page = { rows, checkedAt:time, total:100 };
  const plan = (changes={}, quotes=rates) => equivalentPage({...page,...changes}, units, quotes, time);
  const short = plan({complete:true,total:2,rows:[rows[0],{listingId:'r',price:{amount:1,currency:'regal'}}]});
  assert.deepEqual(short.remaining,[]);
  assert.deepEqual(short.skipped,[]);
  assert.equal(short.page.total,1);
  assert.deepEqual(plan().skipped,['divine']);
  assert.deepEqual(plan().remaining,['chaos']);
  for (const changes of [{total:19},{rows:rows.slice(0,9)}, {rows:[...rows.slice(1),rows[1]]},
    {rows:[...rows.slice(1),{listingId:'z',price:{amount:100,currency:'exalted'}}]}]) {
    assert.deepEqual(plan(changes).skipped,[]);
  }
  for (const quote of [{daily:true},{time:time-24*HOUR_MS},{value:0}]) {
    assert.deepEqual(plan({}, {...rates,exalted:{...rates.exalted,...quote}}).skipped,[]);
  }
  assert.deepEqual(plan({}, {}).skipped,[]);
  const extra = {listingId:'d',price:{amount:1,currency:'divine'}};
  const resumed = mergePage(plan().page,{...page,rows:[extra],total:1},['divine']);
  assert.deepEqual(resumed.rows,[...rows, extra]);
  assert.equal(resumed.total,11);
});

test('dedicated exchange classes keep the exact name and stack size, even when the copy omits quantity', async () => {
  const { currencyId } = require('../src/shared/historyPrices.ts');
  for (const [game, cls, rarity, name, count] of [
    ['poe2', 'Omen', 'Currency', 'Omen of Whittling', 3],
    ['poe2', 'Omens', 'Currency', 'Omen of Sinistral Erasure'],
    ['poe2', 'Omen', 'Normal', "Aldur's Saga"],
    ['poe2', 'Socketable', 'Currency', 'Greater Iron Rune', 4],
    ['poe2', 'Socketable', 'Normal', 'Soul Core of Zalatl'],
    ['poe2', 'Map Fragments', 'Normal', 'An Audience with the King'],
    ['poe2', 'Breachstones', 'Currency', 'Breachstone'],
    ['poe2', 'Pinnacle Keys', 'Normal', 'Ancient Crisis Fragment'],
    ['poe2', 'Vault Keys', 'Normal', "Zarokh's Reliquary Key: Against the Darkness"],
    ['poe2', 'Wombgifts', 'Currency', 'Banded Wombgift'],
    ['poe2', 'Lineage Supports', 'Gem', "Mórrigan's Insight"],
    ['poe2', 'Stackable Currency', 'Currency', 'Thaumaturgic Flux (Level 20)'],
    ['poe2', 'Uncut Spirit Gems', 'Currency', 'Uncut Spirit Gem (Level 16)'],
    ['poe1', 'Divination Cards', 'Divination Card', 'The Doctor', 5],
    ['poe1', 'Divination Cards', 'Divination Card', 'Brush, Paint and Palette', 2],
    ['poe1', 'Map Fragments', 'Normal', 'Abyss Scarab', 7],
    ['poe1', 'Map Fragments', 'Normal', 'Abyss Thread'],
    ['poe1', 'Delve Stackable Socketable Currency', 'Currency', 'Prime Chaotic Resonator']
  ]) {
    const copy = ['Item Class: '+cls,'Rarity: '+rarity,name,'--------',count ? 'Stack Size: '+count+'/10' : 'Example description'].join('\r\n');
    const { card, targets } = await planPriceCheck(copy,game,1);
    assert.equal(card.stackSize,count ?? 1,name);
    assert.equal(card.base,name);
    assert.ok(currencyId(card.base),name);
    assert.deepEqual(card.filters,[]);
    assert.equal(targets.size,0);
  }
  assert.equal(currencyId('Uncut Spirit Gem (Level 16)'), 'uncut-spirit-gem-16');
  assert.equal(currencyId('Thaumaturgic Flux (Level 20)'), 'thaumaturgic-flux-20');
  assert.notEqual(currencyId("Zarokh's Reliquary Key: Temporalis"),currencyId('Temporalis'));
});

test('rolled items, trials and ordinary gems still search Trade', async () => {
  for (const [cls, rarity, name, section] of [
    ['Inscribed Ultimatums','Currency','Inscribed Ultimatum','Area Level: 80'],
    ['Trial Coins','Currency','Djinn Barya','Area Level: 79'],
    ['Map Fragments','Normal','Expedition Logbook','Area Level: 81'],
    ['Waystones','Normal','Waystone (Tier 12)','Waystone Tier: 12'],
    ['Tablets','Rare','Storm Mark\nPrecursor Tablet','Item Level: 78'],
    ['Support Gems','Gem','Brutality','Support, Physical'],
    ['Support Gems','Gem',"Uruk's Smelting",'Support, Lineage, Physical\n--------\nCorrupted'],
    ['Talismans','Rare','Viper Call\nFeral Talisman','Item Level: 81'],
    ['Rings','Unique','Omen of Winter\nGold Ring','Item Level: 81']
  ]) {
    const copy = ['Item Class: '+cls,'Rarity: '+rarity,name,'--------',section].join('\n');
    const { card } = await planPriceCheck(copy,'poe2',1);
    assert.equal(card.stackSize,undefined,name);
  }
});

test('Omen prices use the cached Ritual exchange logs for the correct league and quantity', async t => {
  const entries = ['Omen of Whittling','Omen of Sinistral Erasure'].map((Text, i) => ({
    Text, ApiId:Text.toLowerCase().replaceAll(' ','-'), CategoryApiId:'ritual', ItemId:500+i, CurrentPrice:999
  }));
  const calls = [];
  const source = new HistoryPrices(folder(t), async url => {
    calls.push(url);
    if (url.endsWith('/Items')) return Response.json(entries);
    if (new URL(url).searchParams.get('category') === 'ritual') {
      return Response.json({ Items:entries.map((v,i) => ({ ...v, PriceLogs:[{Time:new Date(closed).toISOString(),Price:i+1.5}] })) });
    }
    return Response.json(scout);
  });
  for (const [i, entry] of entries.entries()) {
    const {card} = await planPriceCheck('Item Class: Omen\nRarity: Currency\n'+entry.Text+'\n--------\nStack Size: 2/10','poe2',1);
    const rates = await readLocalRates(source,'poe2','Conquerors of Wraeclast',[card.base],Date.now(),true);
    assert.deepEqual(amounts(card.base,card.stackSize,rates),i ? [200,400,5] : [120,240,3]);
  }
  assert.equal(calls.length,3);
  assert.match(calls[2],/Conquerors%20of%20Wraeclast\/Currencies\/ByCategory\?category=ritual.*referenceCurrency=divine/);
  assert.doesNotMatch(calls.join(' '),/whittling|erasure|trade2/i);
});
