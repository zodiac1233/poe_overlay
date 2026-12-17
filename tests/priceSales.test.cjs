require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { planPriceCheck } = require('../src/main/price/item.ts');
const { matchingSales, saleReader } = require('../src/main/price/sales.ts');
const copy = ['Item Class: Rings','Rarity: Rare','Bramble Knot','Iron Ring','--------','Item Level: 84',
  '--------','+78 to maximum Life (fractured)','+42% to Fire Resistance','+36% to Lightning Resistance'].join('\n');
const ring = {name:'Dragon Coil',baseType:'Iron Ring',ilvl:82,frameType:2,
  explicitMods:['+85 to maximum Life','+41% to Fire Resistance','+40% to Cold Resistance']};
const sale = (item,amount=9,currency='c',time=1700000000) => ({item,price:{amount,currency},time});
const search = {revision:1,league:'Standard',exactBase:false,includeCorrupted:false,filters:[]};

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
