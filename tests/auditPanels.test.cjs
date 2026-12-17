require('tsx/cjs');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript'), vm = require('node:vm');
function extract(name, from, to) {
  const text=fs.readFileSync(path.join(__dirname,'../src/renderer',name),'utf8').replaceAll('\r\n','\n');
  const i=text.indexOf(from), j=text.indexOf(to,i+1);
  assert.ok(i>=0 && j>i, from);
  return ts.transpile(text.slice(i,j),{target:ts.ScriptTarget.ES2022});
}
test('saving a changed league plus an ineffective gear default rebuilds the search',()=>{
  const project=extract('price/price.ts','async function project(', 'function display(');
  const setup=extract('price/price.ts','setupSettings(context, prefs =>', "for (const id of ['mode', 'preferences'])");
  const gear={kind:'armour',quality20:false,runes:['Iron Rune']};
  const context={item:{gear},league:'Standard',quality20:false};
  let refreshed=[];
  vm.runInNewContext(project+setup,{context,loading:false,league:{value:'Hardcore'},save(){},showMode(){},syncStayOpen(){},
    setupSettings(ctx,fn){fn({quality20:true});}, applyDefaults:()=>gear,refresh(){refreshed.push(context.league);}});
  assert.deepEqual(refreshed,['Hardcore']);
});
global.window={__overlayVersionMode:'poe2'};
const h=require('../src/renderer/overlay/history/historyData.ts');
const {refreshHistory}=require('../src/renderer/overlay/history/historyFetch.ts');
const {nextAllowedRefreshAt}=require('../src/renderer/overlay/history/historyRateLimit.ts');
function setup(t,api) {
  const list={style:{}};
  global.window={electronAPI:api,__overlayVersionMode:'poe2'};
  global.document={getElementById:id=>id==='historyList'||id==='historyDetail'?list:null};
  t.after(()=>{delete global.window;delete global.document});
  Object.assign(h.historyState,{lastRefreshAt:0,remoteLastFetchAt:0,rateLimitUntil:0,league:'Standard',
    leagueExplicitlySet:true,store:{entries:[],totals:{},lastSync:0}});
  return list;
}
test('unreadable saved history blocks network refresh, preserving the recovery message',async t=>{
  let calls=0;
  const list=setup(t,{historyLoad:async()=>({error:'read_failed'}),poeFetchHistory:async()=>{calls++;return {ok:false,status:503}}});
  await h.initHistoryFromLocal(()=>{});
  await refreshHistory(()=>{},()=>{});
  assert.equal(calls,0);
  assert.match(list.textContent,/could not read/i);
});
test('switching A to B to A starts only one refresh after the newest load resolves',async t=>{
  const loads=[], fetched=[];
  setup(t,{historyLoad:league=>new Promise(resolve=>loads.push(()=>resolve({league,entries:[]})))});
  const run=extract('overlay/history/module.ts','async function loadLeagueHistory()', '// Initialize on load');
  const state=h.historyState;
  const invoke=vm.runInNewContext(run+';refreshSelectedLeague',{historyState:state,initHistoryFromLocal:h.initHistoryFromLocal,
    performFullRefresh:async()=>fetched.push(state.league),ensureHistoryAutoRefresh(){},
    recomputeTotalsFromEntries(){},refreshResults(){},renderHistoryList(){},renderHistoryDetail(){}});
  const pending=['A','B','A'].map(league=>{state.league=league;state.store={entries:[],lastSync:0,totals:{}};return invoke(league)});
  for (let i=0;i<3;i++){loads[i]();await pending[i];}
  assert.deepEqual(fetched,['A']);
});
for (const status of [429,503]) test('failed refresh '+status+' does not invent a successful update time',async t=>{
  setup(t,{poeFetchHistory:async()=>({ok:false,rateLimited:status===429,status,retryAfter:30})});
  const before=Date.now();
  await refreshHistory(()=>{},()=>{});
  assert.equal(h.historyState.lastResponseStatus,status);
  assert.equal(h.historyState.lastRefreshAt,0);
  if(status===429) {
    assert.ok(nextAllowedRefreshAt()>=before+30000);
    assert.ok(nextAllowedRefreshAt()<=Date.now()+30000);
  }
});
test('rebuilding modifier filters leaves one subscription and disables active filtering once',async()=>{
  const file='overlay/modifiers/module.ts';
  const scope=extract(file,'// My Mods feature toggle state','// Homogenize state');
  const render=extract(file,"const myModsToggle = document.getElementById('toggleMyMods');\n      if (myModsToggle) {", "myModsToggle.addEventListener('click'");
  let live, redraws=0, reads=0;
  const listeners=[];
  const vmScope={document:{getElementById:()=>live},window:{originalData:{},electronAPI:{
    getMyModsEnabled:async()=>{reads++;return true;},onMyModsEnabledChanged:fn=>listeners.push(fn)
  }},renderFilteredContent(){redraws++;},hasMyModSources:true};
  const draw=vm.runInNewContext(scope+';(()=>{'+render+'})',vmScope);
  for(let i=0;i<12;i++){
    const flags=new Set();
    live={dataset:{},style:{},classList:{contains:key=>flags.has(key),remove:key=>flags.delete(key),add:key=>flags.add(key)}};
    draw();
  }
  await new Promise(r=>setImmediate(r));
  assert.equal(listeners.length,1);
  assert.equal(reads,1);
  live.classList.add('active');
  listeners[0](false);
  assert.equal(live.disabled,true);
  assert.equal(live.classList.contains('active'),false);
  assert.equal(redraws,1);
});
test('only completed startup cleanups set the migration flag, partial changes still reload',async()=>{
  const script=extract('overlay/history/module.ts','// Auto-cleanup on first start','// Listen for history cleanup events');
  for(const result of [undefined,{success:false},{success:false,totalRemoved:1},{success:true},{success:true,totalMerged:1}]) {
    let cleanup,done=false,reloads=0;
    const electronAPI={
      getSetting:async()=>false,cleanupMerchantHistoryAuto:async()=>result,
      setSetting:async(k,v)=>{if(k==='historyAutoCleanupDone') done=v;}
    };
    vm.runInNewContext(script,{window:{electronAPI},document:{getElementById:()=>null},
      setTimeout(callback){cleanup=callback},loadLeagueHistory:async()=>{reloads++}});
    await cleanup();
    assert.equal(done,!!result?.success);
    // Successful changes notify the renderer separately through history-cleaned.
    assert.equal(reloads,Number(!result?.success && !!result?.totalRemoved));
  }
});
