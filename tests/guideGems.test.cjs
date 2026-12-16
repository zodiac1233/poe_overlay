// Exercise the same campaign and vendor data used by the installed application.
require('tsx/cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { planGuideGems, guideGemInfo } = require('../src/shared/pob/gemQuestMatcher.ts');
const { levelingGemData } = require('../src/shared/pob/levelingGemData.ts');
const { levelingSetSelection } = require('../src/main/ui/levelingSetSelection.ts');
const { acts } = require('../data/poe1/Leveling/leveling-data-v2.json');
const gems = require('../src/data/leveling-data/gems.json');
const quests = require('../src/data/leveling-data/quests.json');

const buildGems = (...names) => names.map(name => ({ name }));
const rows = list => list.map(gem => [gem.name, gem.rewardType, gem.vendor]);

test('one free gem per offer, followed by purchases at the right NPCs', () => {
  const wanted = buildGems('Frost Bomb', 'Orb of Storms', 'Frostblink', 'Spell Cascade Support',
    'Added Lightning Damage Support', 'Flame Dash', 'Cyclone', 'Arcane Surge Support',
    'Freezing Pulse', 'Prismatic Burst Support', 'Support: Spell Cascade');
  const all = planGuideGems(acts, wanted, 'Witch', true);
  assert.deepEqual(rows(all.a1_town1_1), [
    ['Freezing Pulse', 'quest', 'Tarkleigh'], ['Arcane Surge Support', 'vendor', 'Nessa'],
    ['Prismatic Burst Support', 'vendor', 'Nessa']
  ]);
  assert.deepEqual(rows(all.a1_town2_1), [
    ['Spell Cascade Support', 'quest', 'Nessa'], ['Frost Bomb', 'quest', 'Tarkleigh'],
    ['Frostblink', 'quest', 'Tarkleigh'], ['Orb of Storms', 'vendor', 'Nessa']
  ]);
  assert.deepEqual(rows(all.a1_town4_2), [['Added Lightning Damage Support', 'quest', 'Nessa']]);
  assert.deepEqual(rows(all.a1_town5_1), [['Flame Dash', 'quest', 'Tarkleigh']]);
  assert.deepEqual(rows(all.a3_library_3), [['Cyclone', 'vendor', 'Siosa']]);
  const required = planGuideGems(acts, wanted, 'Witch', false);
  assert.deepEqual(rows(required.a1_town2_1), rows(all.a1_town2_1).slice(1));
  assert.equal(required.a3_library_3, undefined);
  assert.deepEqual(rows(required.a6_town1_1), [
    ['Spell Cascade Support', 'vendor', 'Lilly Roth'], ['Cyclone', 'vendor', 'Lilly Roth']
  ]);
});

test('aliases, retired records, class restrictions and drop-only gems', () => {
  const names = buildGems('Sweep', 'Holy Sweep', 'Convocation', 'Enlighten Support', 'Unknown Skill');
  const plan = planGuideGems(acts, names, 'Witch', true);
  assert.deepEqual(rows(Object.values(plan).flat()), [
    ['Holy Sweep', 'vendor', 'Siosa'], ['Convocation', 'vendor', 'Siosa']
  ]);
  assert.ok(guideGemInfo('Convocation').gem.id.endsWith('ConvocationNew'));
  const fissure = cls => Object.values(planGuideGems(acts, buildGems('Volcanic Fissure'), cls, true)).flat()[0];
  assert.equal(fissure('Marauder').rewardType, 'quest');
  assert.equal(fissure('Templar').vendor, 'Nessa');
  assert.equal(fissure('Duelist').rewardType, 'vendor');
  assert.equal(fissure('Witch').vendor, 'Siosa');
});

test('every offered gem has a route for each class with and without optional quests', () => {
  const wanted = new Set();
  for (const quest of Object.values(quests)) {
    if (+quest.act < 1 || +quest.act > 6) continue;
    for (const [offerId, offer] of Object.entries(quest.reward_offers)) {
      if (offerId.endsWith('_tencent')) continue;
      for (const id of Object.keys({ ...offer.quest, ...offer.vendor })) {
        if (gems[id]) wanted.add(gems[id].name);
      }
    }
  }
  assert.ok(wanted.size >= 460);
  for (const cls of ['Marauder', 'Duelist', 'Ranger', 'Shadow', 'Witch', 'Templar', 'Scion']) {
    for (const withOptional of [true, false]) {
      const plan = planGuideGems(acts, buildGems(...wanted), cls, withOptional);
      const planned = Object.values(plan).flat().map(gem => gem.name);
      assert.equal(planned.length, wanted.size, cls);
      assert.deepEqual(new Set(planned), wanted, cls);
      if (!withOptional) {
        const steps = acts.flatMap(act => act.steps);
        for (const step of steps.filter(x => x.type === 'optional' || x.hidden === 'optional')) {
          assert.ok(!Object.hasOwn(plan, step.id), step.id);
        }
      }
    }
  }
});

test('build windows distinguish act labels, level ranges, milestones and unrelated numbers', () => {
  const choose = runInNewContext(levelingSetSelection + '\nmatchingSetIndex');
  const sets = (...titles) => titles.map(title => ({ title }));
  const acts = sets('Act 10', 'Act 1', 'Act 2', 'Acts 3-5');
  assert.equal(choose(acts, 1, 10), 1);
  assert.equal(choose(acts, 4, 10), 3);
  assert.equal(choose(acts, 6, 10), -1);
  assert.equal(choose(sets('4 Link', 'Level 1-14', 'Lvl 15\u201330'), 2, 16), 2);
  assert.equal(choose(sets('Level 1', 'Level 16', 'Level 45'), 3, 30), 1);
  assert.equal(choose(sets('Setup 5', 'Act 10', 'Final'), 1, 5), -1);
  assert.equal(choose(sets('Act 2 Level 12-17', 'Act 2 Level 18-24'), 2, 20), 1);
});

test('skill sets retain original indices and use the correct game assets and rewards', () => {
  const skillSets = [{ title: 'Placeholder', socketGroups: [] }, {
    title: 'Act 1', socketGroups: [{ gems: [
      { nameSpec: 'Sweep' }, { nameSpec: 'Support: Spell Cascade' }, { nameSpec: 'Volcanic Fissure' }
    ] }]
  }];
  const data = levelingGemData({ skillSets, notes: 'other notes' }, 'poe1');
  assert.deepEqual(data.skillSets.map(set => set.index), [1]);
  assert.equal(data.skillSets[0].groups[0][0].name, 'Holy Sweep');
  assert.equal(data.skillSets[0].groups[0][1].image, 'poe1/gems/spell_cascade_support.webp');
  const vendor = data.acquisitionByName['Volcanic Fissure'].vendorRewards;
  assert.deepEqual(vendor.rows.map(row => row.npc), ['Nessa', 'Siosa', 'Lilly Roth']);
  assert.equal(vendor.rows[0].availability[vendor.classes.indexOf('Templar')], 'yes');
  assert.equal(vendor.rows[0].availability[vendor.classes.indexOf('Witch')], 'no');
  assert.equal(data.notes, undefined);
  const poe2 = levelingGemData({ socketGroups: [{ gems: [
    { nameSpec: 'Multishot II', supportGem: true, gemVersion: 2 },
    { nameSpec: 'Multishot', supportGem: true, gemVersion: 2 },
    { nameSpec: 'Ice Strike' }
  ] }] }, 'poe2');
  assert.deepEqual(poe2.groups[0].map(gem => gem.image),
    ['gems/multishot_ii.webp', 'gems/multishot_ii.webp', 'gems/ice_strike.webp']);
  assert.equal(Object.keys(poe2.acquisitionByName).length, 0);
});
