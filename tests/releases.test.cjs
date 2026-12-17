// Run with node --test tests/releases.test.cjs after npm run build:main.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const pkg = require('../package.json');
const {
  PROJECT_URL, RELEASES_URL, checkOverlayUpdateStatus, checkSettingsUpdate,
} = require('../dist/main/services/releases.js');

const repo = 'zodiac1233/poe_overlay';
const expectedApi = 'https://api.github.com/repos/' + repo + '/releases/latest';

test('release links, API and electron-builder resolve to the maintained fork', () => {
  const [feed] = pkg.build.publish;
  assert.equal(feed.provider, 'github');
  assert.equal(feed.owner + '/' + feed.repo, repo);
  assert.equal(PROJECT_URL, 'https://github.com/' + repo);
  assert.equal(RELEASES_URL, PROJECT_URL + '/releases');
  for (const name of ['main/main.ts', 'main/ui/settingsSplash.ts', 'main/popouts/levelingPopoutTemplate.ts', 'renderer/overlay.html']) {
    const text = fs.readFileSync(__dirname + '/../src/' + name, 'utf8');
    assert.doesNotMatch(text, /XileHUD\/poe_overlay/i);
  }
});

test('no release is different from an offline check or an invalid tag', async t => {
  let response;
  t.mock.method(global, 'fetch', async url => {
    assert.equal(url, expectedApi);
    return response;
  });
  response = new Response(null, { status: 404 });
  const empty = await checkOverlayUpdateStatus('0.6.19');
  assert.equal(empty.available, false);
  assert.equal(empty.version, null);
  assert.ok(!empty.error);
  assert.match(empty.message, /No published release/);
  for (response of [new Response(null, { status: 403 }), Response.json({ tag_name: 'not-a-version' }), null]) {
    assert.equal((await checkOverlayUpdateStatus('0.6.19')).error, true);
  }
});

test('numeric comparison respects v tags and installed build metadata', async t => {
  let tag;
  t.mock.method(global, 'fetch', async url => {
    assert.equal(url, expectedApi);
    return Response.json({ tag_name: tag });
  });
  for (const [latest, expected] of [['v0.6.9', false], ['v0.6.18', false], ['0.6.19', true], ['v1.0.0', true]]) {
    tag = latest;
    const check = await checkOverlayUpdateStatus('0.6.18+poe2.1.0.r10');
    assert.equal(check.error, undefined);
    assert.equal(check.available, expected);
    assert.equal(check.url, RELEASES_URL);
  }
});

test('Settings uses one check, reports downloads accurately, and falls back to the same repository', async t => {
  const api = t.mock.method(global, 'fetch', async url => {
    assert.equal(url, expectedApi);
    return Response.json({ tag_name: 'v0.6.20' });
  });
  const result = { isUpdateAvailable: true, updateInfo: { version: '0.6.20' } };
  const updater = { checkForUpdates: async () => result };
  assert.doesNotMatch((await checkSettingsUpdate('0.6.19', updater)).message, /Downloading/);
  result.downloadPromise = Promise.resolve([]);
  assert.match((await checkSettingsUpdate('0.6.19', updater)).message, /Downloading/);
  result.isUpdateAvailable = false;
  assert.equal((await checkSettingsUpdate('0.6.20', updater)).available, false);
  assert.equal(api.mock.callCount(), 0);
  const missingFile = { checkForUpdates: async () => { throw Error('No latest.yml'); } };
  for (const source of [null, missingFile]) {
    const check = await checkSettingsUpdate('0.6.19', source);
    assert.equal(check.version, '0.6.20');
    assert.equal(check.available, true);
  }
  assert.equal(api.mock.callCount(), 2);
});

test('a build ahead of GitHub is distinguished from matching the public release', async t => {
  const api = t.mock.method(global, 'fetch', async () => Response.json({ tag_name: 'v0.6.19' }));
  const updater = { checkForUpdates: async () => ({ isUpdateAvailable: false, updateInfo: { version: '0.6.19' } }) };
  for (const source of [updater, null]) {
    const preview = await checkSettingsUpdate('0.7.7', source);
    assert.equal(preview.available, false);
    assert.equal(preview.ahead, true);
    assert.equal(preview.version, '0.6.19');
    assert.match(preview.message, /newer than the latest public release/);
    const stable = await checkSettingsUpdate('0.6.19+local', source);
    assert.equal(stable.available, false);
    assert.ok(!stable.ahead);
    assert.match(stable.message, /up to date/);
  }
  const held = await checkSettingsUpdate('0.6.18', updater);
  assert.equal(held.available, false);
  assert.match(held.message, /not yet available/);
  assert.equal(api.mock.callCount(), 2);
});

test('download failures are observed and an already staged installer avoids a new check',async()=>{
  let calls=0;
  const updater={checkForUpdates:async()=>{
    calls++;
    return {isUpdateAvailable:true,updateInfo:{version:'0.7.15'},downloadPromise:Promise.reject(Error('offline'))};
  }};
  await checkSettingsUpdate('0.7.14',updater);
  await new Promise(resolve=>setImmediate(resolve));
  const done=await checkSettingsUpdate('0.7.14',updater,'0.7.15');
  assert.equal(done.downloaded,true);
  assert.equal(done.version,'0.7.15');
  assert.equal(calls,1);
});

test('startup, guide and settings share active checks, downloads and offline cooldown', async t => {
  const { UpdateChecks } = require('../dist/main/services/releases.js');
  let now = 1000, calls = 0, staged, fail;
  t.mock.method(Date, 'now', () => now);
  const api = t.mock.method(global, 'fetch', async () => new Response(null, {status:403}));
  const updater = {checkForUpdates:async () => {
    calls++;
    if (calls < 2) throw Error('offline');
    return {isUpdateAvailable:true,updateInfo:{version:'0.7.19'},downloadPromise:new Promise((_,reject) => {fail=reject;})};
  }};
  const checks = new UpdateChecks('0.7.18',updater,()=>staged);
  const first = checks.check();
  assert.equal(checks.check(true),first);
  assert.ok((await first).error);
  now += 59000;
  assert.ok((await checks.check()).error);
  assert.ok((await checks.check(true)).error);
  assert.equal(calls,1);
  assert.equal(api.mock.callCount(),1);
  now += 1001;
  assert.ok((await checks.check()).downloading);
  assert.ok((await checks.check(true)).downloading);
  assert.equal(calls,2);
  fail(Error('disconnected'));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok((await checks.check()).error);
  assert.equal(calls,2);
  now += 61000;
  assert.ok((await checks.check()).downloading);
  staged = '0.7.19';
  assert.ok((await checks.check(true)).downloaded);
  assert.equal(calls,3);
});

test('successful background update checks use the 15 minute cache and manual checks can refresh it', async () => {
  const { UpdateChecks } = require('../dist/main/services/releases.js');
  let calls=0;
  const checks = new UpdateChecks('0.7.18', {checkForUpdates:async () => {
    calls++;
    return {isUpdateAvailable:false,updateInfo:{version:'0.7.18'}};
  }},()=>undefined);
  await checks.check();
  await checks.check();
  assert.equal(calls,1);
  await checks.check(true);
  assert.equal(calls,2);
});
