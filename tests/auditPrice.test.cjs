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
const {equivalentPage,mergePage}=require('../src/renderer/price/currencySearch.ts');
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
async function replay(reason, used, {game='poe2', fetchUsed, status=200, headers=true} = {}) {
  const start=100000;
  let now=start;
  const calls=[];
  const painted=[];
  const market=new PriceMarket(async (_,init)=>{
    calls.push(now-start);
    const post=init.method==='POST';
    const ids=Array.from({length:10},(_,i)=>'item'+i);
    const pair=game==='poe1' ? 'chaos' : 'exalted';
    const last=game==='poe1' ? 'exalted' : 'chaos';
    const currency=id=>calls.length>2 ? last : id==='item1' ? pair : 'divine';
    const data=fetchUsed===undefined ? {result:[],total:0} : post ? {id:'sale',result:ids,total:25}
      : {result:ids.map(id=>({id:currency(id)+id,item:{typeLine:'Gold Ring'},listing:{price:{amount:1,currency:currency(id)}}}))};
    return Response.json(data,{status, headers:headers ? {
      'X-Rate-Limit-IP':'15:60:60','X-Rate-Limit-IP-State':(post ? used : fetchUsed)+':60:0'
    } : {}});
  },()=>now);
  const errors=[];
  const ctx={
    lookupSales(){},current:{currencies:['exalted','divine','chaos'],league:'Standard'},loading:false,busy:false,addingLive:false,
    queueMicrotask,deferredUntil:0,retryAt:0,nextAuto:0,limits:{update(){}},generation:0,context:{game,item:{}},
    document:{hidden:false},modalOpen:()=>false,Date:{now:()=>now},cancel(){},updateButtons(){},
    showMessage(m){if(m==='Search unavailable') errors.push(m);},get:()=>({scrollIntoView(){}}),
    groupedCurrencies,equivalentPage,mergePage,waitForBudget:async until=>{now=until;},batchRates:undefined,snapshot:undefined,
    result:null,results(){painted.push(calls.length);},api:{rates:async()=>({}),search:(r,automatic)=>market.search({
      game,league:r.league,signedInMode:false,
      body:{query:{stats:[],filters:{trade_filters:{filters:{price:{option:r.currencies.join('_')}}}}},sort:{price:'asc'}}
    },!!automatic)}
  };
  const go=vm.runInNewContext(run+';run',ctx);
  await go(false,reason);
  assert.deepEqual(errors,[]);
  if (calls.length>1 && used<15 && headers && (fetchUsed===undefined || fetchUsed<15)) {
    assert.equal(painted[0],3,'start the next search before rendering partial results');
  }
  return calls;
}
test('combined searches use remaining search and fetch capacity without an inter-currency timer',async()=>{
  for (const game of ['poe1','poe2']) {
    for (const reason of [undefined,'currency','edit','item']) {
      assert.deepEqual(await replay(reason,13,{game}),[0],'an exact empty unrestricted search needs no follow-up');
      assert.deepEqual(await replay(reason,14,{game,fetchUsed:14}),[0,0,0,0]);
      assert.deepEqual(await replay(reason,1,{game,fetchUsed:13}),[0,0,0,0]);
    }
  }
});
test('combined searches respect hard limits, missing headers and HTTP 429',async()=>{
  for (const reason of [undefined,'edit']) {
    assert.deepEqual(await replay(reason,15),[0]);
    assert.deepEqual(await replay(reason,15,{fetchUsed:1}),[0,0,60000,60000]);
    assert.deepEqual(await replay(reason,1,{headers:false,fetchUsed:1}),[0,0,1500,1500]);
    assert.deepEqual(await replay(reason,1,{fetchUsed:15}),[0,0,60000,60000]);
    assert.deepEqual(await replay(reason,1,{headers:false}),[0]);
    assert.deepEqual(await replay(reason,1,{status:429}),[0]);
  }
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

test('both hotkeys mark once, copy once and route the same snapshot before key-up', async () => {
  const body = fragment(read('main/main.ts'),'private isSameGame(', 'private async openCapturedCraft(');
  const { ItemCapture } = require('../src/main/hotkeys/itemCapture.ts');
  const item = 'Item Class: Bows\nRarity: Rare\nDusk Flight\nGemini Bow';
  const point = { x: 88, y: 100 };
  for (const action of ['price','craft']) {
    let release, rev = 17, delivered, current = { hwnd: 43n };
    const trace = [];
    const App = vm.runInNewContext(compiled('class App { '+body+' }')+';App', {
      ItemCapture, foregroundGame: () => current, screen: { getCursorScreenPoint: () => point },
      clipboardSequence: () => rev, clipboard: { readText() { trace.push('read'); return item; } }
    });
    const app = Object.assign(new App(), {
      indicatorRevision: 0,
      async showTargetIndicator(cursor) {
        this.indicatorRevision++;
        assert.equal(cursor,point);
        trace.push('mark');
      },
      hideTargetIndicator() { trace.push('hide'); },
      finishGameReturn() {},
      trySimulateCopyShortcut(sent, focused, before) {
        assert.ok(focused());
        trace.push('copy');
        before(); rev++; sent();
        return new Promise(resolve => { release = resolve; });
      },
      openCapturedCraft(text) { trace.push('craft'); delivered = text; return true; },
      openPrice({text, cursor}) { assert.equal(cursor,point); trace.push('price'); delivered = text; return true; }
    });
    const pending = app.handleItemHotkey(action);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(trace,['mark','copy','read',action]);
    assert.equal(delivered,item);
    release(true);
    await pending;
    assert.equal(app.activeCapture,undefined);
    assert.equal(trace.includes('hide'),false);
    trace.length = 0;
    const lost = app.handleItemHotkey(action);
    current = null;
    release(true);
    await lost;
    assert.deepEqual(trace,['mark','copy','hide']);
  }
});
