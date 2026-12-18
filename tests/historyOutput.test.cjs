require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

test('CSV uses item display fields, quotes bare CR and keeps text literal',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xilehud-export-'));
  const load=Module._load;
  try {
    Module._load=function(id,...args){
      if(id==='electron')return {shell:{showItemInFolder(){}}};
      return load.call(this,id,...args);
    };
    const {MerchantHistoryExportService}=require('../src/main/services/merchantHistoryExport.ts');
    const entries=[
      {item:{name:'<<set:MS>>Bramble Loop',typeLine:'Ruby Ring',frameType:2},price:{currency:'div',amount:2},note:'=1+1'},
      {item:{name:'Headhunter',baseType:'Leather Belt',frameType:3},price:{currency:'c',amount:0},note:'one\rtwo'}
    ];
    await MerchantHistoryExportService.exportToCsv(dir,{isDestroyed:()=>false,webContents:{executeJavaScript:async()=>({entries})}});
    const text=fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8');
    assert.ok(text.includes("Bramble Loop,Ruby Ring,Rare,2,divine,'=1+1"),text);
    assert.ok(text.includes('Headhunter,Leather Belt,Unique,0,chaos,"one\rtwo"'),text);
    assert.ok(!text.includes('<<set'));
    assert.ok(text.split('\n')[0].endsWith(',Note,Item Level,Corrupted,Enchant Mods,Implicit Mods,Explicit Mods,Fractured Mods,Crafted Mods,Rune Mods,Desecrated Mods,Other Mods'),text);
  } finally {
    Module._load=load;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('CSV lists each modifier source in its own column',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xilehud-export-'));
  const load=Module._load;
  try {
    Module._load=function(id,...args){
      if(id==='electron')return {shell:{showItemInFolder(){}}};
      return load.call(this,id,...args);
    };
    const {MerchantHistoryExportService}=require('../src/main/services/merchantHistoryExport.ts');
    const entries=[{price:{currency:'exalted',amount:5},item:{name:'Doom Loop',typeLine:'Emerald Ring',frameType:2,ilvl:81,corrupted:true,
      enchantMods:['20% increased Mana Regeneration Rate'],implicitMods:['+150 to [Accuracy|Accuracy] Rating'],
      explicitMods:['+40 to maximum Life','+30% to Fire Resistance'],fracturedMods:['+20 to Strength'],
      craftedMods:[],veiledMods:['Veiled Suffix']}}];
    await MerchantHistoryExportService.exportToCsv(dir,{isDestroyed:()=>false,webContents:{executeJavaScript:async()=>({entries})}});
    const [, row]=fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8').split('\n');
    assert.equal(row.slice(row.indexOf('exalted,')),
      "exalted,,81,Yes,20% increased Mana Regeneration Rate,'+150 to Accuracy Rating,'+40 to maximum Life | +30% to Fire Resistance,'+20 to Strength,,,,Veiled: Veiled Suffix");
  } finally {
    Module._load=load;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('earnings include undated totals without plotting 1970 or reversing the time axis',()=>{
  const file=fs.readFileSync(path.join(__dirname,'../src/renderer/overlay/history/historyChart.ts'),'utf8');
  const ts=require('typescript');
  const state={};
  const ctx={_chartState:state,entryMeta:m=>m,seriesChanged(){},refreshCombined(){},
    currentEntries:()=>ctx.sales,Date:{now:()=>1000000}};
  for(const name of ['createSeries','recomputeChartSeriesFromStore']){
    const start=file.indexOf('function '+name+'(');
    vm.runInNewContext(ts.transpile(file.slice(start,file.indexOf('\n}',start)+2)),ctx);
  }
  ctx.sales=[{cur:'d',t:0,amt:1}];
  ctx.recomputeChartSeriesFromStore();
  assert.equal(state.series.t.length,0);
  ctx.sales.push({cur:'d',t:1100000,amt:5},{cur:'d',t:700000,amt:3});
  ctx.recomputeChartSeriesFromStore();
  assert.deepEqual([...state.series.t],[640000,700000,1100000,1100000]);
  assert.deepEqual([...state.series.d],[1,4,9,9]);
});
