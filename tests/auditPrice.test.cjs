require('tsx/cjs');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const {priceCatalog}=require('../src/main/price/catalog.ts');
const {listingRuneArt}=require('../src/main/price/equipment.ts');
const {PriceMarket}=require('../src/main/price/market.ts');
const {groupedCurrencies}=require('../src/shared/price.ts');
const read = name => fs.readFileSync(path.join(__dirname,'../src',name),'utf8');
function compiled(source) {
  return ts.transpile(source,{target:ts.ScriptTarget.ES2022});
}
function fragment(src,from,to) {
  const start=src.indexOf(from), end=src.indexOf(to,start+1);
  assert.ok(start>=0 && end>start,from);
  return src.slice(start,end);
}
test('magic non-buckler shields resolve the longest exact base under Shields',()=>{
  const c=priceCatalog('poe2');
  const failed=[];
  for(const k of ['Targes','Tower_Shields','Crest_Shields']){
    for(const name of c.names[k]){
      const found=c.baseFor('Shields','Sturdy '+name+' of the Lion');
      if(found!==name) failed.push([name,found]);
    }
  }
  assert.deepEqual(failed,[]);
});
test('both parts of a socket-bound core get the right art next to another rune',()=>{
  const a="Atziri's Soul Core of Vitality", b='Greater Iron Rune';
  const art=listingRuneArt('Vaal Cuirass','Example',2,[[a],[b]],[
    '1% increased Maximum Life for each Corrupted Item Equipped',
    'Corrupting will always result in change','18% increased Armour, Evasion and Energy Shield'],[]);
  assert.deepEqual(art.map(row=>row.map(r=>r.name)),[[a],[a],[b]]);
});
test('price key repeat during first paint keeps the pending window, then toggles it once visible',async()=>{
  const body=fragment(read('main/main.ts'),'private async handleItemHotkey(', 'private async openCapturedCraft(');
  const getters=fragment(read('main/price/priceWindow.ts'),'get open()', 'close(restore');
  const code=compiled('class Panel { '+getters+' } class App { '+body+' }');
  let visible=false,closed=0;
  const {Panel,App}=vm.runInNewContext(code+';({Panel,App})');
  const app=new App();
  app.priceWindow=Object.assign(new Panel(), {win:{isDestroyed:()=>false,isVisible:()=>visible},close(){closed++}});
  await app.handleItemHotkey('price');
  assert.equal(closed,0);
  visible=true;
  await app.handleItemHotkey('price');
  assert.equal(closed,1);
});
const renderer=read('renderer/price/price.ts');
const run=compiled(fragment(renderer,'async function run(inBrowser','async function start()'));
async function replay(reason, used, manual = false) {
  const start=100000;
  let now=start;
  const calls=[];
  const market=new PriceMarket(async (_,init)=>{
    calls.push(now-start);
    return Response.json({result:[],total:0},{headers:{
      'X-Rate-Limit-IP':'15:60:60','X-Rate-Limit-IP-State':used+':60:0'
    }});
  },()=>now);
  const errors=[];
  const ctx={
    current:{currencies:['exalted','divine','chaos'],league:'Standard'},loading:false,busy:false,
    deferredUntil:0,resumeManual:undefined,retryAt:0,nextAuto:0,limits:{update(){}},generation:0,context:{game:'poe2',item:{}},
    document:{hidden:false},modalOpen:()=>false,Date:{now:()=>now},cancel(){},updateButtons(){},
    showMessage(m){if(m==='Search unavailable') errors.push(m);},get:()=>({scrollIntoView(){}}),
    groupedCurrencies,waitForBudget:async until=>{
      if (manual && ctx.resumeManual) await go(false);
      else now=until;
    },wake(){},batchRates:undefined,snapshot:undefined,
    help:{},result:null,results(){},api:{rates:async()=>({}),search:(r,automatic)=>market.search({
      game:'poe2',league:r.league,signedInMode:false,
      body:{query:{filters:{trade_filters:{filters:{price:{option:r.currencies.join('_')}}}}},sort:{price:'asc'}}
    },!!automatic)}
  };
  const go=vm.runInNewContext(run+';run',ctx);
  await go(false,reason);
  assert.deepEqual(errors,[]);
  return calls;
}
test('manual pairs can use reserved slots while automatic pairs still pace',async()=>{
  assert.deepEqual(await replay(undefined,13),[0,0]);
  assert.deepEqual(await replay('edit',13),[0,20000]);
  assert.deepEqual(await replay('currency',13),[0,0]);
  assert.deepEqual(await replay(undefined,15),[0,60000]);
  assert.deepEqual(await replay('edit',15),[0,60000]);
  assert.deepEqual(await replay('edit',1),[0,0]);
  assert.deepEqual(await replay('edit',13,true),[0,0], 'manual continuation uses one remaining slot without repeating the first currency');
  assert.deepEqual(await replay('edit',15,true),[0,60000], 'hard limits still win');
});
test('deferral reports hard and automatic deadlines independently',async()=>{
  let used=13;
  const market=new PriceMarket(async()=>Response.json({result:[],total:0},{headers:{
    'X-Rate-Limit-IP':'15:60:60','X-Rate-Limit-IP-State':used+':60:0'
  }}),()=>100000);
  const request = n=>({game:'poe2',league:'Standard',signedInMode:false,body:{query:{type:n}}});
  await market.search(request('first'));
  const paced=await market.search(request('second'),true);
  assert.equal(paced.retryAt,120000);
  assert.equal(paced.manualAt,0);
  used=15;
  await market.search(request('third'));
  const blocked=await market.search(request('fourth'),true);
  assert.equal(blocked.manualAt,160000);
});
test('guide-only startup has a bundled image resolver without a crafting window',()=>{
  const source=read('main/main.ts');
  const registration="ipcMain.handle('get-bundled-image-path'";
  assert.equal(source.split(registration).length,2);
  assert.ok(fragment(source,'private setupIPC() {','private async migrateMerchantHistorySettings(').includes(registration));
});

test('unrestricted stack searches request rates for currencies discovered on listings', async () => {
  const ctx = {
    current:{revision:3,league:'Standard',currencies:[]},context:{item:{stackSize:5}},
    result:{rows:[{price:{currency:'regal'}}]},snapshot:{rates:Promise.resolve({divine:{value:1}})},
    batchRates:undefined,pricingPage:undefined,showResponse(){},
    api:{rates:async()=>({regal:{value:0.01}})}
  };
  vm.runInNewContext(compiled(fragment(renderer,'function results()', 'let batchRates'))+';results()',ctx);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ctx.result.rates.regal?.value,0.01);
});
