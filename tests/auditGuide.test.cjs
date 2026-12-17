require('tsx/cjs');
const { CampaignZones } = require('../src/main/services/campaignZones.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const poe1 = require('../data/poe1/Leveling/leveling-data-v2.json');
const poe2 = require('../data/poe2/Leveling/leveling-data-v2.json');
const zones = new CampaignZones(require('../data/poe2/Leveling/poe2-zone-registry.json'), poe2);
for (const [id, label, act] of [['g2_3a','The Halani Gates',2], ['g4_8b','Arastas',4], ['g4_11_1b','Ngakanu',4]]) {
  test('area confirmation retains exact ' + id + ' code', () => {
    const area = zones.read('[DEBUG Client 314] Generating level 53 area "' + id + '" with seed 123456',act);
    assert.equal(area.zoneId.toLowerCase(),id);
    assert.equal(zones.read('[INFO Client 314] : You have entered '+label+'.',act,area),area);
    assert.notEqual(zones.read('[INFO Client 314] : You have entered Ogham Village.',act,area),area);
  });
}
test('Highgate has a Sekhema Feather reminder on the required and optional visits', () => {
  const steps = poe1.acts.flatMap(a=>a.steps);
  for (const id of ['a9_town4_1','a9_town5_1']) {
    const reward = steps.find(s=>s.id===id).zoneReward;
    assert.equal(reward?.id,'a9-feather');
    assert.equal(reward.visitOnly,true);
    assert.equal(reward.passives,1);
  }
});
// Exercise the real inline guide functions with a synthetic route position.
const source = fs.readFileSync(path.join(__dirname,'../src/main/popouts/levelingPopoutTemplate.ts'),'utf8');
const script = new vm.Script(['zonesMatch','visibleActSteps','checkActCompletionAndAdvance','receiveTracking'].map(name=>{
  const start=source.indexOf('function '+name+'(');
  assert.ok(start>0);
  return source.slice(start,source.indexOf('\n}',start)+2);
}).join('\n')+'\nreceiveTracking({zone:{zoneId:target}}, true);');
function travel(step,target,mode,showOptional,data=poe1,collectedRewards=new Set()) {
  const acts=data.acts;
  const idx=acts.findIndex(a=>a.steps.includes(step));
  const route=acts[idx].steps;
  let first=route.indexOf(step);
  while(first && route[first-1].zoneId===step.zoneId) first--;
  const state={levelingData:data,actTimers:{},currentActIndex:idx,showOptional,autoDetectZones:true,
    completedSteps:new Set(route.slice(0,first).map(s=>s.id)),autoDetectMode:mode,lastDetectedZoneId:step.zoneId};
  script.runInNewContext({state,target,collectedRewards,overlayVersion:data===poe1?'poe1':'poe2',trackingReady:true,routesWithoutOptional:new Map(),
    renderTracking(){},updateCharacterDisplay(){},render(){},ipcRenderer:{invoke(){}},syncTimerElapsed:()=>120,saveState(){},selectGuideAct(index){state.currentActIndex=index;}});
  return state;
}
function visit(step,target,mode,showOptional) {
  return travel(step,target,mode,showOptional).completedSteps.has(step.id);
}
test('all nine alternate exits work before manually checking any visit step',()=>{
  const steps = poe1.acts.flatMap(a=>a.steps).filter(s=>s.alternativeNextZoneId);
  assert.equal(steps.length,9);
  for (const s of steps) for (const mode of ['smart','strict']) {
    assert.equal(visit(s,s.alternativeNextZoneId,mode,true),true,s.id);
    assert.equal(visit(s,'not_an_exit',mode,true),false,s.id);
  }
});
test('the Rotting Core can end by direct sailing or returning to town',()=>{
  const s = poe1.acts.flatMap(a=>a.steps).find(s=>s.id==='a9_rotting_1');
  for (const target of ['2_9_town','2_10_town']) for (const show of [true,false]) {
    assert.equal(visit(s,target,'strict',show),true);
  }
});
test('catch-up visits can be skipped without awarding passives or skipping the next act',()=>{
  const step=id=>poe1.acts.flatMap(a=>a.steps).find(s=>s.id===id);
  for(const mode of ['strict','hybrid']) for(const show of [true,false]) {
    const direct=travel(step('a9_rotting_1'),'2_10_town',mode,show);
    assert.equal(direct.currentActIndex,9);
    assert.equal(direct.completedSteps.has('a10_town1_1'),false);
    const skip=travel(step('a7_town2_1'),'2_7_8',mode,show);
    assert.ok(skip.completedSteps.has('a7_town2_1'));
    if(show) {
      assert.ok(skip.completedSteps.has('a7_town3_2'));
      assert.equal(travel(step('a9_rotting_1'),'2_9_town',mode,show).currentActIndex,8);
      assert.equal(travel(step('a7_town2_1'),'2_6_town',mode,show).completedSteps.has('a7_town3_1'),false);
    }
  }
  assert.equal(step('a7_town3_1').zoneReward.id,'a6-abberath');
});
test('an early Den visit leaves the Estates pending and only a confirmed reward allows a bypass',()=>{
  const step=id=>poe2.acts.flatMap(a=>a.steps).find(s=>s.id===id);
  const early=travel(step('poe2_a5_estates_templar'),'g5_4','trust',true,poe2);
  assert.equal(early.completedSteps.has('poe2_a5_estates_templar'),false);
  for (const done of [false,true]) {
    const state=travel(step('poe2_a5_undercroft_den'),'g5_13','strict',true,poe2,new Set(done?['a5-den']:[]));
    assert.equal(state.completedSteps.has('poe2_a5_den_armando'),done);
    assert.equal(state.completedSteps.has('poe2_a5_undercroft_cradle'),done);
  }
  for(const id of ['poe2_a3_town2_1','poe2_a3_hammer','poe2_a1_town6_1'])assert.equal(step(id).zoneReward.visitOnly,true);
});
