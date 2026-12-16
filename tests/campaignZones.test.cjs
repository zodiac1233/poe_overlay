// Offline Client.txt fixtures. No game install or player history is required.
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { CampaignZones, passivePointGrant } = require('../src/main/services/campaignZones.ts');

const stamp = '2026/11/12 13:14:00 33390987 1186a023 ';
const generated = id => stamp + '[DEBUG Client 314] Generating level 2 area "' + id + '" with seed 123456\r';
const entered = name => stamp + '[INFO Client 314] : You have entered ' + name + '.\r';
const data = {};
test('passive receipts are system messages and only the regular points line counts', () => {
  const system = stamp + '[INFO Client 311] : ';
  const two = 'You have received 2 Passive Skill Points.';
  assert.equal(passivePointGrant(system + two + '\r'), 2);
  assert.equal(passivePointGrant(system + 'You have received a Passive Skill Point.'), 1);
  assert.equal(passivePointGrant('[INFO Client] You have received 1 Passive Skill Point.'), 1);
  for (const text of [
    two, '[INFO Client 311] #Friend: ' + two, system + 'Friend: ' + two,
    system + 'You have received 2 Weapon Set Passive Skill Points.',
    system + 'You have received 2 Atlas Passive Skill Points.',
    system + 'You have received 2 Respec Points.', system + 'You have received 90 Passive Skill Points.',
    '[DEBUG Client 311] : ' + two, system + two + ' Test', system + 'You have received 2 Passive Ski',
  ]) assert.equal(passivePointGrant(text), undefined, text);
});

for (const game of ['poe1', 'poe2']) {
  const root = '../data/' + game + '/Leveling/';
  const guide = require(root + 'leveling-data-v2.json');
  const registry = require(root + game + '-zone-registry.json');
  const zones = data[game] = new CampaignZones(registry, guide);
  test(game + ' has one confirmable source per passive reward across all visits', () => {
    const steps = guide.acts.flatMap(a => a.steps);
    const grants = steps.filter(s => /passive/i.test(s.reward) && !/if all three/i.test(s.reward));
    const ids = new Set(grants.map(s => s.zoneReward?.id));
    assert.equal(grants.length, game === 'poe2' ? 12 : 22);
    assert.equal(ids.size, grants.length);
    assert.equal(grants.reduce((sum, s) => sum + s.zoneReward.passives, 0), game === 'poe2' ? 24 : 23);
    for (const s of steps) {
      if (/passive/i.test(s.reward)) assert.ok(s.zoneReward, s.id);
      const r = s.zoneReward;
      if (!r) continue;
      assert.ok(s.zoneId && r.hint.trim(), s.id);
      if (r.passives) {
        assert.ok(r.id && ids.has(r.id), s.id);
        assert.equal(r.passives, grants.find(g => g.zoneReward.id === r.id).zoneReward.passives);
      } else assert.ok(r.label && !r.id, s.id);
    }
    if (game === 'poe2') {
      assert.deepEqual(grants.map(s => s.zoneId), [
        'g1_11','g1_town','g2_4_1','g2_town','g3_3','g3_16',
        'g4_town','g4_4_3','g5_town','g5_4','g6_5','g_endgame_town'
      ]);
      assert.match(grants[0].zoneReward.hint, /Crowbell.*Hunt Stone.*Book of Specialisation/);
    } else {
      const bandits = steps.find(s => /if all three/i.test(s.reward));
      assert.ok(!bandits.zoneReward.passives);
      assert.match(bandits.zoneReward.hint, /all three/i);
    }
  });
  test(game + ' follows the live route across act boundaries using only area names', () => {
    let previous;
    let selected = guide.acts[0].actNumber;
    for (const act of guide.acts) {
      for (const { zoneId, zone } of act.steps) {
        const seen = zones.read(entered(zone), selected, previous);
        assert.equal(seen?.zoneId.toLowerCase(), zoneId.toLowerCase(), 'Act ' + act.actNumber + ', ' + zone);
        selected = act.actNumber;
        previous = seen;
      }
    }
  });
  test(game + ' resolves every campaign visit by code and English system message', () => {
    for (const act of guide.acts) {
      for (const { zoneId, zone, sideZoneId } of act.steps) {
        const fromId = zones.read(generated(zoneId.toUpperCase()), act.actNumber);
        const fromName = zones.read(entered(zone), act.actNumber);
        assert.equal(fromId?.zoneId.toLowerCase(), zoneId.toLowerCase(), zoneId);
        assert.equal(fromName, fromId, 'Act ' + act.actNumber + ', ' + zone);
        assert.equal(zones.read(entered(zone), act.actNumber, fromId), fromId, 'confirmation is the same visit');
        if (sideZoneId) assert.ok(zones.read(generated(sideZoneId), act.actNumber), sideZoneId);
      }
    }
  });
}
test('repeated area names use the selected route and respect the more precise area code', () => {
  const zones = data.poe1;
  assert.equal(zones.read(entered('The Southern Forest'), 1), null);
  assert.equal(zones.read(entered('The Twilight Strand'), 5), null);
  const coast = zones.read(generated('2_6_2'), 1);
  assert.equal(zones.read(entered('The Coast'), 1, coast), coast);
  assert.equal(zones.read(entered('Coast'), 1).zoneId, '1_1_2');
  assert.equal(zones.read(entered('The Coast'), 6).zoneId, '2_6_2');
  assert.equal(zones.read(entered('The Coast'), 3), null);
  assert.equal(zones.read(entered('Lioneye’s Watch'), 2).zoneId, '1_1_town');
  assert.equal(zones.read(entered('The Toxic Conduits'), 8).zoneId, '2_8_2_1');
  assert.equal(zones.read(generated('2_8_7_1'), 8), zones.read(generated('2_8_7_1_'), 8));
});
test('alternate client layouts do not require a seed, pid or leading article', () => {
  const zone = data.poe2.read(generated('G1_4'), 1);
  assert.equal(data.poe2.read('[DEBUG Client] Generating level 4 area "G1_4"', 1), zone);
  assert.equal(data.poe2.read('[INFO Client 49] You have entered Grelwood.', 1), zone);
  assert.equal(data.poe2.read('[INFO Client 49] : You have entered The Grelwood', 1), zone);
});
test('ordinary chat, non-campaign areas and the other game cannot grant progress', () => {
  const z = data.poe2;
  for (const text of [
    'You have entered Clearfell.',
    '[INFO Client 1] @Player: You have entered Clearfell.',
    '[INFO Client 1] : Player: You have entered Clearfell.',
    '[INFO Client 1] : Player: ' + generated('G1_4'),
    '[INFO Client 1] #Player: ' + entered('The Red Vale'),
    '[DEBUG Client 3] Fetching world areas',
  ]) assert.equal(z.read(text, 1), undefined, text);
  assert.equal(z.read(generated('HideoutVaal'), 1), null);
  assert.equal(z.read(entered('Glacial Hideout'), 1), null);
  assert.equal(z.read(generated('1_1_1'), 1), null);
  assert.equal(data.poe1.read(generated('G1_1'), 1), null);
});
