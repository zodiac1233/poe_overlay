require('tsx/cjs');
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (id, parent, isMain) {
  if (id === 'electron') return { app: { getVersion: () => '0.7.34' }, BrowserWindow: class {}, ipcMain: { handle() {}, on() {} }, session: { defaultSession: {} }, shell: { openExternal() {} } };
  return origLoad.apply(this, arguments);
};
const test = require('node:test');
const assert = require('node:assert/strict');
const { savedLiveSearches, addSaved, filterSaved, sortSaved, liveSearchKey, MAX_RUNNING } = require('../src/shared/liveSearch.ts');
const { parseLiveMessage, liveRows, liveStartWaitSeconds, lookupWaitSeconds, parseRetryAfterSeconds, travelProtocol } = require('../src/main/live/liveMessages.ts');
const { LiveSession } = require('../src/main/live/liveSession.ts');
const { LiveService } = require('../src/main/live/liveService.ts');
const { LiveFeature } = require('../src/main/live/liveFeature.ts');
const { createKeyStateMouseWatcher } = require('../src/main/ui/windowsOverlay.ts');

function fakeClock() {
  let now = 1_000_000; let seq = 0; const timers = new Map();
  return {
    now: () => now,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: id => timers.delete(id),
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now) { timers.delete(id); t.fn(); }
    },
    pending: () => timers.size
  };
}

function fakeSockets() {
  const sockets = [];
  const connect = handlers => { const s = { handlers, closed: false, close() { this.closed = true; } }; sockets.push(s); return s; };
  return { sockets, connect, last: () => sockets[sockets.length - 1] };
}

const search = (id, extra = {}) => ({ id, game: 'poe2', league: 'Conquerors of Wraeclast', searchId: 'S' + id, name: 'Search ' + id, cards: true, sound: false, source: 'link', createdAt: '2026-12-20T10:00:00.000Z', ...extra });

test('saved searches drop bad and duplicate entries', () => {
  const list = savedLiveSearches([
    search('a'), search('b', { searchId: 'Sa' }), search('c', { searchId: '../x' }), { ...search('d'), game: 'poe3' },
    search('a', { searchId: 'Other' }), search('e', { name: '   ', lastRunAt: 'nope' }), null, 'x'
  ]);
  assert.deepEqual(list.map(s => s.id), ['a', 'e']);
  assert.equal(list[1].name, 'Search Se');
  assert.equal(list[1].lastRunAt, undefined);
  assert.deepEqual(savedLiveSearches([search('a'), search('p', { game: 'poe1' })], 'poe1').map(s => s.id), ['p']);
});

test('adding the same search twice keeps one', () => {
  let n = 0; const makeId = () => 'id' + ++n;
  const entry = { game: 'poe2', league: 'L', searchId: 'Abc', name: ' Bow  +4 ', cards: true, sound: false, source: 'price-check' };
  const first = addSaved([], entry, makeId, new Date('2026-12-20T12:00:00Z'));
  assert.equal(first.duplicate, false);
  assert.equal(first.search.name, 'Bow +4');
  const second = addSaved(first.list, { ...entry, name: 'Again' }, makeId);
  assert.equal(second.duplicate, true);
  assert.equal(second.search.id, 'id1');
  assert.equal(second.list.length, 1);
  assert.equal(liveSearchKey(first.search), 'poe2|L|Abc');
});

test('filter by name and order by last run', () => {
  const list = [search('a', { name: 'Ring life res' }), search('b', { name: 'Bow +4 proj', lastRunAt: '2026-12-20T11:00:00Z' }), search('c', { name: 'Ring crit' })];
  assert.deepEqual(filterSaved(list, 'ring').map(s => s.id), ['a', 'c']);
  assert.deepEqual(filterSaved(list, '  RING   res ').map(s => s.id), ['a']);
  assert.equal(filterSaved(list, '').length, 3);
  assert.equal(sortSaved(list)[0].id, 'b');
});

test('live messages in both formats and token validation', () => {
  assert.deepEqual(parseLiveMessage('{"auth":true}'), [{ kind: 'auth', ok: true }]);
  assert.deepEqual(parseLiveMessage('{"result":"tok","count":2}'), [{ kind: 'result', token: 'tok', count: 2 }]);
  assert.deepEqual(parseLiveMessage('{"new":["' + 'ab'.repeat(32) + '","bad id"]}'), [{ kind: 'ids', ids: ['ab'.repeat(32)] }]);
  assert.deepEqual(parseLiveMessage('{"result":"../evil"}'), []);
  assert.deepEqual(parseLiveMessage('{"result":"a/b"}'), []);
  assert.deepEqual(parseLiveMessage('{"result":"a?query=x"}'), []);
  assert.deepEqual(parseLiveMessage('{"result":".."}'), []);
  assert.deepEqual(parseLiveMessage('{"result":"."}'), []);
  assert.deepEqual(parseLiveMessage('nope'), []);
  assert.deepEqual(parseLiveMessage('[1]'), []);
});

test('fetch rows keep hideout tokens out of the rows and handle all mod/rarity shapes', () => {
  const { rows, tokens } = liveRows({ result: [
    { id: 'x1', item: {
        name: 'Storm Thread', typeLine: 'Expert Dualstring Bow', frameType: 2,
        fracturedMods: ['+4 to Level of all [Projectile|Projectile] Skills'],
        explicitMods: [{ text: 'Adds [10|20|30] to Physical Damage' }],
        craftedMods: ['+30% to Fire Resistance']
      },
      listing: { price: { amount: 4, currency: 'exalted' }, hideout_token: 'TOKEN', account: { name: 'acct', lastCharacterName: '' }, indexed: '2026-12-20T10:00:00Z' } },
    { id: 'x2', item: { typeLine: 'Gemini Bow', frameType: 3, desecratedMods: ['Desecrated test'] }, listing: { whisper: '@x hi', account: { name: 'acct2', lastCharacterName: 'char2' } } },
    { id: 'x3', gone: true, item: { typeLine: 'Gone Bow' }, listing: { hideout_token: 'GONE_TOK' } },
    { id: 'gone', item: null, listing: null }
  ] });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].travel, true);
  assert.equal(rows[0].rarity, 'Rare');
  assert.equal(rows[0].seller, 'acct', 'empty lastCharacterName falls back to account.name');
  assert.deepEqual(rows[0].mods, ['+4 to Level of all Projectile Skills', 'Adds 10 to Physical Damage', '+30% to Fire Resistance']);
  assert.equal(rows[1].travel, false);
  assert.equal(rows[1].rarity, 'Unique');
  assert.equal(rows[1].seller, 'char2');
  assert.deepEqual(rows[1].mods, ['Desecrated test']);
  assert.equal(JSON.stringify(rows).includes('TOKEN'), false);
  assert.equal(tokens.get('x1'), 'TOKEN');
  assert.equal(tokens.has('x3'), false, 'gone listings do not store tokens');
});

test('a session connects, reports results and pauses when too broad (closing the socket)', () => {
  const clock = fakeClock(); const io = fakeSockets(); const states = []; const results = [];
  const s = new LiveSession({ connect: io.connect, clock, maxPerMinute: 3, onState: st => states.push(st), onResult: m => results.push(m) });
  s.start();
  assert.equal(s.state, 'connecting');
  io.last().handlers.open();
  io.last().handlers.message('{"auth":true}');
  assert.equal(s.state, 'live');
  for (let i = 0; i < 3; i++) io.last().handlers.message('{"result":"t' + i + '"}');
  assert.equal(results.length, 3);
  const pausedSocket = io.last();
  pausedSocket.handlers.message('{"result":"t3"}');
  assert.equal(s.state, 'paused');
  assert.equal(s.pauseReason, 'too-many');
  assert.equal(pausedSocket.closed, true, 'pausing closes the socket so frames stop');
  pausedSocket.handlers.message('{"result":"t4"}');
  assert.equal(results.length, 3, 'paused results are not looked up');
  s.resume();
  assert.equal(s.state, 'connecting');
  assert.equal(io.sockets.length, 2, 'resume reconnects');
  io.last().handlers.open();
  assert.equal(s.state, 'live');
  io.last().handlers.message('{"result":"t5"}');
  assert.equal(results.length, 4);
  clock.advance(61_000);
  for (let i = 0; i < 3; i++) io.last().handlers.message('{"result":"u' + i + '"}');
  assert.equal(s.state, 'live', 'the minute window slides');
});

test('pause works from connecting and closes the socket', () => {
  const clock = fakeClock(); const io = fakeSockets();
  const s = new LiveSession({ connect: io.connect, clock });
  s.start();
  assert.equal(s.state, 'connecting');
  s.pause('user');
  assert.equal(s.state, 'paused');
  assert.equal(io.last().closed, true);
  s.resume();
  assert.equal(s.state, 'connecting');
  assert.equal(io.sockets.length, 2);
});

test('a working Live search retries once at 60 seconds, even if the new connection lasts hours', () => {
  const clock = fakeClock(); const io = fakeSockets();
  const s = new LiveSession({ connect: io.connect, clock });
  s.start();
  const first = io.last().handlers;
  first.open(); first.message('{"auth":true}');
  first.close({ code: 1006 });
  assert.equal(s.state, 'connecting');
  assert.equal(s.retryAt, clock.now() + 60_000);
  first.close({ code: 1006 }); first.message('{"auth":false}'); first.open();
  assert.equal(clock.pending(), 1, 'stale events cannot queue or cancel another retry');
  clock.advance(59_999); assert.equal(io.sockets.length, 1);
  clock.advance(1); assert.equal(io.sockets.length, 2);
  assert.equal(s.retryAt, undefined);
  io.last().handlers.open(); io.last().handlers.message('{"auth":true}');
  clock.advance(3 * 3_600_000);
  io.last().handlers.message('{"result":"listing"}');
  io.last().handlers.close({ code: 1006 });
  assert.equal(s.state, 'disconnected');
  assert.equal(clock.pending(), 0);
  clock.advance(86_400_000);
  assert.equal(io.sockets.length, 2);
  s.start();
  io.last().handlers.open(); io.last().handlers.message('{"result":"new"}');
  io.last().handlers.close({ code: 1006 });
  clock.advance(60_000);
  assert.equal(io.sockets.length, 4, 'manual Retry grants one new retry, including feeds without auth');
  io.last().handlers.close({ code: 1006 });
  assert.equal(s.state, 'disconnected', 'a failed retry waits for a click');
  assert.equal(clock.pending(), 0);
});

test('opening a socket alone never qualifies for an automatic retry', () => {
  const clock = fakeClock(); const io = fakeSockets();
  const s = new LiveSession({ connect: io.connect, clock });
  s.start(); io.last().handlers.open();
  clock.advance(60_000);
  io.last().handlers.message('{"unrelated":true}');
  io.last().handlers.close({ code: 1006 });
  assert.equal(s.state, 'disconnected');
  assert.equal(s.opened, true);
  clock.advance(86_400_000);
  assert.equal(io.sockets.length, 1);
});

test('pausing during the wait cancels the retry and resume needs fresh confirmation', () => {
  const clock = fakeClock(); const io = fakeSockets();
  const s = new LiveSession({ connect: io.connect, clock });
  s.start(); io.last().handlers.open(); io.last().handlers.message('{"auth":true}');
  io.last().handlers.close({}); s.pause();
  assert.equal(s.retryAt, undefined);
  clock.advance(60_000); assert.equal(io.sockets.length, 1);
  s.resume(); io.last().handlers.close({});
  clock.advance(60_000); assert.equal(io.sockets.length, 2);
  assert.equal(s.state, 'disconnected');
});

test('a refused session needs sign-in and never retries', () => {
  const clock = fakeClock(); const io = fakeSockets();
  const a = new LiveSession({ connect: io.connect, clock });
  a.start(); io.last().handlers.open(); io.last().handlers.message('{"auth":false}');
  assert.equal(a.state, 'signin');
  assert.equal(io.last().closed, true);
  const b = new LiveSession({ connect: io.connect, clock });
  b.start(); io.last().handlers.close({ code: 1008 });
  assert.equal(b.state, 'signin');
  clock.advance(60_000);
  assert.equal(io.sockets.length, 2);
});

test('stop cancels a pending reconnect and ignores the old socket', () => {
  const clock = fakeClock(); const io = fakeSockets(); const results = [];
  const s = new LiveSession({ connect: io.connect, clock, onResult: m => results.push(m) });
  s.start(); const old = io.last(); old.handlers.open();
  old.handlers.message('{"auth":true}');
  old.handlers.close({});
  assert.equal(clock.pending(), 1);
  s.stop();
  clock.advance(60_000);
  assert.equal(io.sockets.length, 1);
  assert.equal(s.state, 'stopped');
  old.handlers.message('{"result":"late"}');
  assert.equal(results.length, 0);
});

function service(overrides = {}) {
  const clock = fakeClock(); const io = fakeSockets(); const events = []; const fetches = [];
  let release;
  const svc = new LiveService({
    clock, fetchInterval: 1_000,
    connect: () => io.connect,
    fetch: (s, part) => { fetches.push(part); return new Promise(resolve => { release = resolve; }); },
    onChange: e => events.push(e),
    ...overrides
  });
  return { svc, clock, io, events, fetches, release: value => release(value) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('at most four searches run at once', () => {
  const { svc } = service();
  for (const id of ['a', 'b', 'c', 'd']) assert.deepEqual(svc.start(search(id)), { ok: true });
  assert.equal(MAX_RUNNING, 4);
  assert.deepEqual(svc.start(search('e')), { ok: false, reason: 'limit' });
  svc.stop('a');
  assert.deepEqual(svc.start(search('e')), { ok: true });
  assert.equal(svc.runningCount, 4);
});

test('one lookup at a time, with a short per-search buffer and stale drop', async () => {
  const t = service({ pendingTtlMs: 5_000, maxPending: 1 });
  t.svc.start(search('a')); t.svc.start(search('b'));
  const [a, b] = t.io.sockets; a.handlers.open(); b.handlers.open();
  a.handlers.message('{"result":"r1"}');
  b.handlers.message('{"result":"r2"}');
  b.handlers.message('{"result":"r2-newer"}');
  assert.deepEqual(t.fetches, ['r1']);
  assert.ok(t.events.some(e => e.type === 'skipped' && e.searchId === 'b' && e.reason === 'replaced'));
  t.release({ rows: [{ id: 'L1', name: '', baseType: 'Bow', mods: [], travel: true }], tokens: new Map([['L1', 'HT']]) });
  await flush();
  assert.equal(t.fetches.length, 1, 'waits for fetchInterval before draining b');
  t.clock.advance(1_000);
  assert.deepEqual(t.fetches, ['r1', 'r2-newer'], 'drains buffered result from search b');
  t.release({ rows: [{ id: 'L2', name: '', baseType: 'Ring', mods: [], travel: true }], tokens: new Map([['L2', 'HT2']]) });
  await flush();
  // A result that sits past pendingTtlMs while another lookup is in flight is dropped as stale.
  t.clock.advance(1_000);
  a.handlers.message('{"result":"r3"}');
  b.handlers.message('{"result":"r-stale"}');
  t.clock.advance(6_000);
  t.release({ rows: [], tokens: new Map() });
  await flush();
  assert.ok(t.events.some(e => e.type === 'skipped' && e.searchId === 'b' && e.reason === 'stale'));
  assert.equal(t.svc.travelToken('L1').token, 'HT');
  assert.equal(t.svc.travelToken('L1').search.id, 'a');
});

test('shared listings keep Travel tokens when one search is removed', async () => {
  const t = service({ fetchInterval: 0 });
  t.svc.start(search('a')); t.svc.start(search('b'));
  const [a, b] = t.io.sockets; a.handlers.open(); b.handlers.open();
  const shared = { rows: [{ id: 'SHARED', name: '', baseType: 'Bow', mods: [], travel: true }], tokens: new Map([['SHARED', 'TOK1']]) };
  a.handlers.message('{"result":"r1"}'); t.release(shared); await flush();
  b.handlers.message('{"result":"r2"}'); t.release({ ...shared, tokens: new Map([['SHARED', 'TOK2']]) }); await flush();
  t.svc.remove('a');
  assert.equal(t.svc.travelToken('SHARED').token, 'TOK2');
  assert.equal(t.svc.travelToken('SHARED').search.id, 'b');
  t.svc.remove('b');
  assert.equal(t.svc.travelToken('SHARED'), undefined);
});

test('the same listing is shown once and the budget is respected', async () => {
  let budget = true;
  const t = service({ canFetch: () => budget, fetchInterval: 0 });
  t.svc.start(search('a')); const s = t.io.last(); s.handlers.open();
  const rows = { rows: [{ id: 'L1', name: '', baseType: 'Ring', mods: [], travel: false }], tokens: new Map() };
  s.handlers.message('{"result":"r1"}'); t.release(rows); await flush();
  s.handlers.message('{"result":"r2"}'); t.release(rows); await flush();
  assert.equal(t.events.filter(e => e.type === 'rows').length, 1);
  assert.equal(t.svc.snapshot()[0].history.length, 1);
  budget = false;
  s.handlers.message('{"result":"r3"}');
  assert.ok(t.events.some(e => e.type === 'skipped' && e.reason === 'budget'));
});

test('losing the sign-in stops every search', () => {
  const t = service();
  t.svc.start(search('a')); t.svc.start(search('b'));
  t.io.sockets[0].handlers.open(); t.io.sockets[1].handlers.open();
  t.io.sockets[0].handlers.message('{"auth":false}');
  assert.ok(t.events.some(e => e.type === 'signin'));
  assert.deepEqual(t.svc.snapshot().map(s => s.state), ['signin', 'disconnected']);
  assert.equal(t.svc.runningCount, 0);
});

test('pause all and remove', () => {
  const t = service();
  t.svc.start(search('a')); t.io.last().handlers.open();
  t.svc.pauseAll(true);
  assert.equal(t.svc.snapshot()[0].state, 'paused');
  assert.equal(t.io.last().closed, true);
  t.svc.pauseAll(false);
  assert.equal(t.svc.snapshot()[0].state, 'connecting');
  t.io.last().handlers.open();
  assert.equal(t.svc.snapshot()[0].state, 'live');
  t.svc.remove('a');
  assert.equal(t.svc.snapshot().length, 0);
  assert.equal(t.io.last().closed, true);
});

test('a burst is looked up in order instead of keeping only the newest result', async () => {
  const t = service({ maxPending: 4 });
  t.svc.start(search('a')); const s = t.io.last(); s.handlers.open();
  for (let i = 0; i < 7; i++) s.handlers.message('{"result":"r' + i + '"}');
  for (let i = 0; i < 4; i++) { t.release({ rows: [], tokens: new Map() }); await flush(); t.clock.advance(1_000); }
  assert.deepEqual(t.fetches, ['r0', 'r3', 'r4', 'r5', 'r6']);
  assert.equal(t.svc.snapshot()[0].skipped, 2);
});

test('a repriced listing is new again and Travel uses its newest token', async () => {
  const t = service({ fetchInterval: 0 });
  t.svc.start(search('a')); t.svc.start(search('b'));
  const [a, b] = t.io.sockets; a.handlers.open(); b.handlers.open();
  const listing = (amount, token) => ({ rows: [{ id: 'L1', name: '', baseType: 'Bow', mods: [], travel: true, price: { amount, currency: 'divine' } }], tokens: new Map([['L1', token]]) });
  a.handlers.message('{"result":"r1"}'); t.release(listing(100, 'T1')); await flush();
  b.handlers.message('{"result":"r2"}'); t.release(listing(100, 'T2')); await flush();
  a.handlers.message('{"result":"r3"}'); t.release(listing(100, 'T3')); await flush();
  assert.equal(t.svc.travelToken('L1').token, 'T3', 'the last token received wins');
  assert.equal(t.svc.snapshot()[0].history.length, 1, 'the same offer is not shown twice');
  a.handlers.message('{"result":"r4"}'); t.release(listing(5, 'T4')); await flush();
  const rows = t.events.filter(e => e.type === 'rows' && e.searchId === 'a');
  assert.equal(rows.at(-1).rows[0].price.amount, 5);
  assert.equal(t.svc.snapshot()[0].history.length, 1, 'the older offer is replaced');
});

test('a reply that arrives after Stop or Pause shows nothing and changes nothing', async () => {
  const listing = { rows: [{ id: 'L1', name: '', baseType: 'Bow', mods: [], travel: true }], tokens: new Map([['L1', 'T']]) };
  for (const end of ['stop', 'pause']) {
    const t = service();
    t.svc.start(search('a')); const s = t.io.last(); s.handlers.open();
    s.handlers.message('{"result":"r1"}');
    if (end === 'stop') t.svc.stop('a'); else t.svc.pauseAll(true);
    t.release(listing); await flush();
    assert.equal(t.events.some(e => e.type === 'rows'), false, end);
    if (end === 'stop') { t.svc.failSignin('a'); assert.equal(t.svc.snapshot()[0].state, 'stopped'); }
  }
});

test('signing in clears the warning without spending starts or reviving pending retries', () => {
  const t = service();
  for (const id of ['a', 'b', 'c']) { t.svc.start(search(id)); t.io.last().handlers.open(); }
  t.svc.stop('c');
  t.io.sockets[1].handlers.message('{"auth":true}');
  t.io.sockets[1].handlers.close({});
  assert.equal(t.svc.snapshot()[1].retryAt, t.clock.now() + 60_000);
  t.io.sockets[0].handlers.message('{"auth":false}');
  assert.deepEqual(t.svc.snapshot().map(s => s.state), ['signin', 'disconnected', 'stopped']);
  t.svc.clearSignin();
  assert.deepEqual(t.svc.snapshot().map(s => s.state), ['disconnected', 'disconnected', 'stopped']);
  t.clock.advance(60_000);
  assert.equal(t.io.sockets.length, 3);
  t.svc.start(search('a'));
  assert.equal(t.io.sockets.length, 4, 'manual Retry opens one connection');
});

test('a connection that never opened is told apart from a lost one', () => {
  const clock = fakeClock(); const io = fakeSockets();
  const s = new LiveSession({ connect: io.connect, clock });
  s.start();
  io.last().handlers.close({ code: 1006 });
  clock.advance(86_400_000);
  assert.equal(io.sockets.length, 1);
  assert.equal(s.state, 'disconnected');
  assert.equal(s.opened, false);
});

const { liveSearchName, isLiveSearchId } = require('../src/shared/liveSearch.ts');
const { PriceMarket } = require('../src/main/price/market.ts');

test('names for searches saved from Price Check', () => {
  assert.equal(liveSearchName({ name: 'Storm Thread', base: 'Expert Dualstring Bow', rarity: 'Unique' }, [{ label: '+# to Level of all Projectile Skills', min: 4 }]), 'Storm Thread');
  assert.equal(liveSearchName({ name: 'Doom Song', base: 'Expert Dualstring Bow', rarity: 'Rare' },
    [{ label: '+# to Level of all Projectile Skills', min: 4 }, { label: '#% increased Physical Damage', min: 150 }, { label: 'ignored third', min: 1 }]),
    'Expert Dualstring Bow · +4 Projectile Skills · 150% Physical Damage');
  assert.equal(liveSearchName({ name: '', base: 'Prismatic Ring', rarity: 'Rare' }, [{ label: '+# to maximum Life' }]), 'Prismatic Ring · maximum Life');
  assert.equal(liveSearchName({ name: 'x', base: 'Gemini Bow', rarity: 'Normal' }, []), 'Gemini Bow');
  const long = liveSearchName({ name: '', base: 'B', rarity: 'Rare' }, [{ label: 'A very long modifier label that keeps going and going', min: 1 }]);
  assert.ok(long.endsWith('…') && long.length < 40, long);
  assert.equal(isLiveSearchId('Ab3dE5fG'), true);
  assert.equal(isLiveSearchId('abc-123_'), true);
  assert.equal(isLiveSearchId('H4sIAAAAAAAAA6tWKkktLlGyUlAqS8wpTtVRKi1OLUpVslIyNjA0MDc='), true);
  assert.equal(isLiveSearchId('abc/123'), false);
  assert.equal(isLiveSearchId('../x'), false);
});

function searchMarket(id = 'Ab3dE5fG', status = 200) {
  const calls = [];
  let now = 1_000_000;
  const json = body => ({ ok: status === 200, status, headers: new Headers({ 'content-type': 'application/json', 'x-rate-limit-rules': 'ip', 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '1:10:0' }), json: async () => body, body: { cancel: async () => {} } });
  const transport = async (url, init) => {
    calls.push({ url, method: init.method });
    if (url.includes('/search/')) return json({ id, result: ['item0'], total: 1 });
    return json({ result: [] });
  };
  const market = new PriceMarket(transport, () => now);
  return { market, calls, advance: ms => { now += ms; } };
}
const priceRequest = { game: 'poe2', league: 'Standard', signedInMode: false, body: { query: { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }] }, sort: { price: 'asc' } } };

test('saving to Live reuses a search already run, or sends one search without a fetch', async () => {
  const fresh = searchMarket();
  assert.deepEqual(await fresh.market.searchId(priceRequest), { id: 'Ab3dE5fG' });
  assert.deepEqual(fresh.calls.map(c => c.method), ['POST'], 'no listing fetch');
  assert.deepEqual(await fresh.market.searchId(priceRequest), { id: 'Ab3dE5fG' });
  assert.equal(fresh.calls.length, 1, 'a second save reuses the id');
  fresh.advance(61_000);
  assert.deepEqual(await fresh.market.searchId(priceRequest), { id: 'Ab3dE5fG' });
  assert.equal(fresh.calls.length, 2, 'cached live id expires after maxAge');

  const signedOut = searchMarket('Ab3dE5fG', 401);
  const authErr = await signedOut.market.searchId({ ...priceRequest, signedInMode: true });
  assert.equal(authErr.loginRequired, true);

  const searched = searchMarket();
  await searched.market.search(priceRequest);
  const before = searched.calls.length;
  assert.deepEqual(await searched.market.searchId(priceRequest), { id: 'Ab3dE5fG' });
  assert.equal(searched.calls.length, before, 'cached search id, no new request');

  const limited = searchMarket('Ab3dE5fG', 429);
  const answer = await limited.market.searchId(priceRequest);
  assert.match(answer.message, /limited searches|cooling down/);
  assert.equal(limited.calls.length, 1);
  const again = await limited.market.searchId(priceRequest);
  assert.match(again.message, /cooling down/);
  assert.ok(again.retryAt > 1_000_000);
  assert.equal(limited.calls.length, 1, 'no request during the cooldown');
});

const { CardDeck } = require('../src/main/live/liveCards.ts');
const { cardSettings } = require('../src/shared/liveSearch.ts');
const cardRow = (id, travel = true) => ({ id, name: 'N' + id, baseType: 'Bow', mods: [], travel });

test('card settings fall back to safe defaults (off by default)', () => {
  assert.deepEqual(cardSettings(undefined), { enabled: false, corner: 'top-right', seconds: 30 });
  assert.deepEqual(cardSettings({ enabled: true, corner: 'bottom-left', seconds: 0 }), { enabled: true, corner: 'bottom-left', seconds: 0 });
  assert.deepEqual(cardSettings({ enabled: 'yes', corner: 'middle', seconds: 7 }), { enabled: false, corner: 'top-right', seconds: 30 });
});

test('new cards arriving while hovered do not shift visible cards under the cursor', () => {
  const clock = fakeClock();
  const deck = new CardDeck(() => {}, clock);
  deck.add('s', 'Bow', [cardRow('a'), cardRow('b'), cardRow('c')], 30);
  assert.deepEqual(deck.view().cards.map(c => c.id), ['a', 'b', 'c']);
  deck.hold(true);
  deck.add('s', 'Bow', [cardRow('d'), cardRow('e')], 30);
  assert.deepEqual(deck.view().cards.map(c => c.id), ['a', 'b', 'c'], 'visible cards stay pinned while hovered');
  assert.equal(deck.view().more, 2);
});

test('three cards show, older ones fold into more, listings without Travel get none', () => {
  const clock = fakeClock(); const views = [];
  const deck = new CardDeck(v => views.push(v), clock);
  deck.add('s', 'Bow', [cardRow('a'), cardRow('b', false)], 30);
  deck.add('s', 'Bow', [cardRow('c'), cardRow('d'), cardRow('e')], 30);
  deck.add('s', 'Bow', [cardRow('a')], 30);
  const view = deck.view();
  assert.deepEqual(view.cards.map(c => c.id), ['c', 'd', 'e'], 'newest first');
  assert.equal(view.more, 1);
  assert.equal(deck.size, 4, 'no card for the listing without Travel, no duplicate');
  deck.add('s', 'Bow', [cardRow('x', false)], 30);
  assert.equal(views.length, 2, 'nothing new, no update');
});

test('cards leave after their time unless the pointer holds them', () => {
  const clock = fakeClock();
  const deck = new CardDeck(() => {}, clock);
  deck.add('s', 'Bow', [cardRow('a')], 15);
  clock.advance(10_000);
  deck.add('s', 'Bow', [cardRow('b')], 15);
  clock.advance(5_000);
  assert.deepEqual(deck.view().cards.map(c => c.id), ['b']);
  deck.hold(true);
  clock.advance(60_000);
  assert.deepEqual(deck.view().cards.map(c => c.id), ['b'], 'held');
  deck.hold(false);
  clock.advance(2_999);
  assert.equal(deck.size, 1, 'a short grace after the pointer leaves');
  clock.advance(1);
  assert.equal(deck.size, 0);
  assert.equal(clock.pending(), 0);
  deck.add('s', 'Bow', [cardRow('k')], 0);
  clock.advance(600_000);
  assert.equal(deck.size, 1, 'Until used keeps the card');
});

test('Travel states: sent cards leave, failed ones stay to be read', () => {
  const clock = fakeClock();
  const deck = new CardDeck(() => {}, clock);
  deck.add('s', 'Bow', [cardRow('a'), cardRow('b')], 15);
  deck.setTravel('a', 'sending');
  clock.advance(20_000);
  assert.deepEqual(deck.view().cards.map(c => c.id), ['a'], 'waiting for the site keeps the card');
  deck.setTravel('a', { error: 'Item is in demand.' });
  clock.advance(120_000);
  assert.deepEqual(deck.card('a').travel, { error: 'Item is in demand.' });
  deck.hold(true);
  deck.setTravel('a', 'sent');
  clock.advance(60_000);
  assert.equal(deck.size, 1, 'a used card stays under the pointer, so the next one cannot take the click');
  deck.hold(false);
  clock.advance(1_500);
  assert.equal(deck.size, 0, 'and leaves soon after the pointer does');
  deck.add('s', 'Bow', [cardRow('c'), cardRow('d')], 0);
  deck.dismiss('c');
  deck.removeSearch('s');
  assert.equal(deck.size, 0);
  assert.equal(clock.pending(), 0);
});

test('Live starts honor explicit cooldowns without applying the listing lookup cap or guessing a quota', () => {
  const headers = values => key => values[key] ?? null;
  const states = { 'x-rate-limit-rules': 'IP, Account', 'x-rate-limit-ip-state': '4:30:0', 'x-rate-limit-account-state': '3:60:40,10:86400:3600' };
  assert.equal(liveStartWaitSeconds(429, headers({ ...states, 'retry-after': '45' })), 3600);
  assert.equal(liveStartWaitSeconds(429, headers({ ...states, 'retry-after': '7200' })), 7200);
  assert.equal(liveStartWaitSeconds(429, headers({})), 60);
  assert.equal(liveStartWaitSeconds(503, headers({ 'retry-after': 'Mon, 21 Dec 2026 00:02:25 GMT' }), Date.parse('Mon, 21 Dec 2026 00:00:00 GMT')), 145);
  assert.equal(liveStartWaitSeconds(101, headers({ ...states, 'x-rate-limit-account-state': '2:60:0,7:86400:0' })), 0);
  assert.equal(liveStartWaitSeconds(401, headers({})), 0);
});

test('live lookups leave half of every rate limit window to Price Check and cap long soft waits', () => {
  const headers = h => name => h[name] ?? null;
  const base = { 'x-rate-limit-rules': 'ip,account', 'x-rate-limit-ip': '12:4:60,16:12:300', 'x-rate-limit-account': '6:4:60' };
  assert.equal(lookupWaitSeconds(headers({ ...base, 'x-rate-limit-ip-state': '2:4:0,3:12:0', 'x-rate-limit-account-state': '1:4:0' })), 0);
  assert.equal(lookupWaitSeconds(headers({ ...base, 'x-rate-limit-ip-state': '6:4:0,3:12:0', 'x-rate-limit-account-state': '1:4:0' })), 4);
  assert.equal(lookupWaitSeconds(headers({ ...base, 'x-rate-limit-ip-state': '2:4:0,8:12:0', 'x-rate-limit-account-state': '3:4:0' })), 12);
  assert.equal(lookupWaitSeconds(headers({ ...base, 'x-rate-limit-ip-state': '2:4:0,3:12:0', 'x-rate-limit-account-state': '0:4:45' })), 45, 'a restriction waits it out');
  // Out-of-order states still match by period; long period soft pacing caps at 30s.
  assert.equal(lookupWaitSeconds(headers({ 'x-rate-limit-rules': 'ip', 'x-rate-limit-ip': '12:4:60,16:600:300', 'x-rate-limit-ip-state': '8:600:0,1:4:0' })), 30);
  assert.equal(lookupWaitSeconds(headers({})), 0, 'no headers, no wait');
  assert.equal(lookupWaitSeconds(headers({ 'x-rate-limit-rules': '../x', 'x-rate-limit-../x': '1:1:1' })), 0);
  assert.equal(parseRetryAfterSeconds('12'), 12);
  assert.equal(parseRetryAfterSeconds('Mon, 21 Dec 2026 00:00:25 GMT', Date.parse('Mon, 21 Dec 2026 00:00:00 GMT')), 25);
  assert.equal(parseRetryAfterSeconds('not-a-date'), undefined);
});

test('a warning holds the card; an unconfirmed warning gives back its normal time', () => {
  const clock = fakeClock();
  const deck = new CardDeck(() => {}, clock);
  deck.add('s', 'Bow', [cardRow('a')], 15);
  deck.setTravel('a', { confirm: 'Item is in demand.' });
  clock.advance(60_000);
  assert.equal(deck.size, 1, 'kept while asking');
  deck.setTravel('a', 'idle');
  clock.advance(14_999);
  assert.equal(deck.size, 1);
  clock.advance(1);
  assert.equal(deck.size, 0);
});

test('until the log is in, Travel never invents a warning or a confirm', () => {
  assert.equal(travelProtocol.warning(200, { success: true }), undefined);
  assert.equal(travelProtocol.warning(400, { error: { message: 'Item is in demand' } }), undefined);
  assert.equal(travelProtocol.confirmBody('t', {}), undefined);
});

test('GetAsyncKeyState mouse watcher ignores held buttons, fires on rising edges and quick taps', async () => {
  const state = new Map([[0x01, 0], [0x02, -32768], [0x04, 0], [0x05, 0], [0x06, 0]]);
  // Real Windows GetAsyncKeyState clears bit 0 (0x0001) on each read.
  const readKey = vk => { const v = state.get(vk) ?? 0; state.set(vk, v & ~1); return v; };
  let clicks = 0;
  const stop = createKeyStateMouseWatcher(readKey, () => clicks++, 5);
  const pause = () => new Promise(r => setTimeout(r, 20));
  await pause();
  assert.equal(clicks, 0, 'button held before start does not fire');
  // Press and hold LMB (signed int16 -32767 = 0x8001).
  state.set(0x01, -32767);
  await pause();
  assert.equal(clicks, 1, 'rising edge fires once');
  // Staying held does not re-fire.
  state.set(0x01, -32768);
  await pause();
  assert.equal(clicks, 1);
  // Release LMB, then simulate a quick tap between ticks (LSB 0x0001 only).
  state.set(0x01, 0);
  await pause();
  state.set(0x01, 1);
  await pause();
  state.set(0x01, 0);
  assert.equal(clicks, 2, 'quick tap between polls fires');
  stop();
  state.set(0x01, -32767);
  await pause();
  assert.equal(clicks, 2, 'stop cancels polling');
});

test('LiveFeature guards Travel responses, double-clicks without cards, 401 lookups, and ended leagues', async () => {
  const clock = fakeClock();
  const io = fakeSockets();
  let savedList = [];
  let cardsCfg = { enabled: false, corner: 'top-right', seconds: 30 };
  let signedIn = true;
  let sharedBlocked = 0;
  const sent = [];
  const overlay = { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push([ch, p]) } };
  let nextFetch;
  const feature = new LiveFeature({
    store: { get: () => savedList, set: v => { savedList = v; } },
    cardStore: { get: () => cardsCfg, set: v => { cardsCfg = v; } },
    openLive: () => {},
    sharedGate: { blockedUntil: () => sharedBlocked, blockUntil: ms => { sharedBlocked = Math.max(sharedBlocked, ms); } },
    game: () => 'poe2',
    overlay: () => overlay,
    connect: () => io.connect,
    fetch: (url, init) => nextFetch(url, init),
    hasSession: async () => signedIn,
    cardsWindow: { update: () => {}, refresh: () => {}, place: () => {}, destroy: () => {} },
    clock,
    fetchInterval: 0
  });

  // Reject bad links and ended leagues.
  assert.equal(feature.addLink('https://evil.com/trade2/search/poe2/Standard/Ab12', 'x').ok, false);
  const added = feature.addLink('https://www.pathofexile.com/trade2/search/poe2/Standard/Ab12', 'My Bow');
  assert.equal(added.ok, true);
  assert.equal((await feature.start(added.search.id)).ok, true);
  io.last().handlers.open();

  // Receive a listing via lookup.
  nextFetch = async () => new Response(JSON.stringify({
    result: [{ id: 'L1', item: { typeLine: 'Bow' }, listing: { hideout_token: 'TOK' } }]
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  io.last().handlers.message('{"result":"tok1"}');
  await flush();

  // Travel returning 200 HTML must NOT report 'sent' and must not leak raw HTML.
  nextFetch = async () => new Response('<html><body>Login page</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const htmlRes = await feature.travelClick('L1', false);
  assert.equal(htmlRes.kind, 'error');
  assert.ok(!htmlRes.message.includes('<html>'));

  // Travel succeeding with JSON blocks duplicate clicks even when cards are disabled.
  let travelCalls = 0;
  nextFetch = async () => { travelCalls++; return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  assert.deepEqual(await feature.travelClick('L1', false), { kind: 'sent' });
  assert.deepEqual(await feature.travelClick('L1', false), { kind: 'sent' });
  assert.equal(travelCalls, 1, 'second click guarded even when in-game cards are off');

  // Lookup 429 updates sharedGate; lookup 401 stops all searches with signin.
  nextFetch = async () => new Response('{}', { status: 429, headers: { 'retry-after': '15' } });
  io.last().handlers.message('{"result":"tok2"}');
  await flush();
  assert.equal(sharedBlocked, clock.now() + 15_000, '429 shares backoff with Price Check');
  clock.advance(16_000);
  nextFetch = async () => new Response('{}', { status: 401 });
  io.last().handlers.message('{"result":"tok3"}');
  await flush();
  assert.ok(sent.some(([ch, p]) => ch === 'live:event' && p.type === 'signin'));
  feature.shutdown();
});

function liveFeature(clock, io, trade, extra = {}) {
  let saved = [];
  const sent = [], views = [];
  const overlay = { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push([ch, p]) } };
  const feature = new LiveFeature({
    store: { get: () => saved, set: v => { saved = v; } },
    cardStore: { get: () => ({ enabled: true, corner: 'top-right', seconds: 0 }), set() {} },
    openLive() {}, game: () => 'poe2', overlay: () => overlay, connect: () => io.connect,
    fetch: (url, init) => trade(url, init), hasSession: async () => true,
    cardsWindow: { update: view => views.push(view), refresh() {}, place() {}, destroy() {} },
    clock, fetchInterval: 0, ...extra
  });
  const start = async id => {
    const { search } = feature.addLink('https://www.pathofexile.com/trade2/search/poe2/Standard/' + id, id);
    await feature.start(search.id);
    io.last().handlers.open();
    return io.last().handlers;
  };
  return { feature, sent, views, start };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const offer = (amount = 1) => json({ result: [{ id: 'L1', item: { typeLine: 'Bow' }, listing: { hideout_token: 'TOK', price: { amount, currency: 'divine' } } }] });

test('a Live start cooldown cancels queued retries and survives restart without stopping healthy searches', async () => {
  const clock = fakeClock(); const io = fakeSockets();
  let deadline = 0;
  const startCooldown = { get: () => deadline, set: until => { deadline = until; } };
  const t = liveFeature(clock, io, async () => offer(), { startCooldown });
  const a = await t.start('Aaa1'), b = await t.start('Bbb1');
  a.message('{"auth":true}'); a.close({});
  const id = (await t.feature.state()).running[0].id;
  assert.equal(clock.pending(), 1);
  t.feature.blockStartsFor(3_600);
  t.feature.blockStartsFor(10);
  assert.equal(deadline, clock.now() + 3_600_000);
  assert.equal((await t.feature.state()).startBlockedUntil, deadline);
  assert.deepEqual((await t.feature.state()).running.map(s => s.state), ['disconnected', 'live']);
  clock.advance(60_000);
  assert.equal(io.sockets.length, 2, 'no retry during the cooldown');
  assert.equal((await t.feature.start(id)).ok, false);
  b.message('{"result":"r1"}'); await flush(); await flush();
  assert.ok(t.sent.some(([, event]) => event.type === 'rows'), 'listing lookups still work');
  t.feature.pauseAll(true); t.feature.pauseAll(false);
  t.feature.resume((await t.feature.state()).running[1].id);
  assert.equal(io.sockets.length, 2, 'neither Resume nor Resume all can bypass the wait');
  t.feature.shutdown();
  const fresh = liveFeature(clock, io, async () => offer(), { startCooldown });
  const added = fresh.feature.addLink('https://pathofexile2.com/trade/search/poe2/Standard/Ccc1', 'C');
  assert.equal((await fresh.feature.start(added.search.id)).ok, false);
  clock.advance(deadline - clock.now());
  assert.equal(io.sockets.length, 2, 'expiry itself spends no starts');
  assert.equal((await fresh.feature.start(added.search.id)).ok, true);
  assert.equal(io.sockets.length, 3);
  fresh.feature.shutdown();
});

test('a listing already traveled to is not offered again by another search, unless it is repriced', async () => {
  const clock = fakeClock(); const io = fakeSockets();
  let travels = 0, amount = 1;
  const t = liveFeature(clock, io, async (_, init) => init.method === 'POST' ? (travels++, json({ success: true })) : offer(amount));
  const a = await t.start('Aaa1'), b = await t.start('Bbb1');
  a.message('{"result":"r1"}'); await flush();
  assert.equal((await t.feature.travelClick('L1')).kind, 'sent');
  clock.advance(2_000);
  assert.equal(t.views.at(-1).cards.length, 0);
  b.message('{"result":"r2"}'); await flush(); await flush();
  assert.equal(t.views.at(-1).cards.length, 0, 'no second card');
  assert.equal(t.sent.filter(([, e]) => e.type === 'rows').at(-1)[1].travel.L1, 'sent');
  assert.equal((await t.feature.state()).travel.L1, 'sent');
  amount = 2;
  b.message('{"result":"r3"}'); await flush(); await flush();
  assert.equal(t.views.at(-1).cards[0].travel, 'idle');
  await t.feature.travelClick('L1');
  assert.equal(travels, 2);
  t.feature.shutdown();
});

test('a double-click never confirms "Travel anyway?"', async t => {
  const before = { ...travelProtocol };
  t.after(() => Object.assign(travelProtocol, before));
  travelProtocol.warning = (_, body) => body?.warning;
  travelProtocol.confirmBody = () => '{"confirm":true}';
  const clock = fakeClock(); const io = fakeSockets(); const posts = [];
  const f = liveFeature(clock, io, async (_, init) => {
    if (init.method !== 'POST') return offer();
    posts.push(init.body);
    return json(posts.length === 1 ? { warning: 'In demand' } : { success: true });
  });
  const a = await f.start('Aaa1');
  a.message('{"result":"r1"}'); await flush();
  assert.equal((await f.feature.travelClick('L1')).kind, 'confirm');
  clock.advance(300);
  assert.equal((await f.feature.travelClick('L1', true)).kind, 'confirm', 'too soon to be a decision');
  assert.equal(posts.length, 1);
  clock.advance(1_000);
  assert.equal((await f.feature.travelClick('L1', true)).kind, 'sent');
  assert.deepEqual(posts.map(p => JSON.parse(p)), [{ token: 'TOK' }, { confirm: true }]);
  f.feature.shutdown();
});

test('names use the chosen minimum, not the copied roll', () => {
  const ring = { name: '', base: 'Ring', rarity: 'Rare' };
  assert.equal(liveSearchName(ring, [{ label: '100% increased Physical Damage', min: 150 }, { label: 'Item level', min: 82 }]), 'Ring · 150% Physical Damage · Item level 82+');
  assert.equal(liveSearchName(ring, [{ label: 'Critical chance %', min: 8 }, { label: 'Adds 10 to 20 Fire Damage', min: 15 }]), 'Ring · Critical chance 8%+ · Adds 15 Fire Damage');
});

function editFixture(initial, findId) {
  let saved = initial;
  const io = fakeSockets();
  const events = [];
  const feature = new LiveFeature({
    store: { get: () => saved, set: v => { saved = v; } },
    cardStore: { get: () => ({}), set() {} }, openLive() {},
    game: () => initial[0].game, hasSession: async () => true,
    overlay: () => ({ isDestroyed: () => false, webContents: { send: (_, message) => events.push(message) } }),
    connect: () => io.connect, clock: fakeClock(), searchId: findId,
    cardsWindow: { update() {}, refresh() {}, place() {}, destroy() {} }
  });
  return { feature, io, events, saved: () => saved };
}

test('edit a compressed PoE 2 Tablet link locally, keeping the currency-free cap and unrelated conditions', async () => {
  const { gzipSync, gunzipSync } = require('node:zlib');
  const query = { status: {option:'securable'}, type:'Irradiated Tablet', stats:[{type:'and',filters:[]}],
    filters:{type_filters:{filters:{rarity:{option:'normal'}}},trade_filters:{disabled:false,filters:{price:{max:45}}}} };
  const id = gzipSync(JSON.stringify(query)).toString('base64url');
  const fixture = editFixture([search('a',{searchId:id, cards:false})], () => assert.fail('no HTTP call'));
  const {feature,io,saved} = fixture;
  const {filters,original} = feature.editor('a');
  assert.equal(filters.price.max,45);
  assert.equal(filters.currency,'');
  assert.equal(filters.rarity,'normal');
  assert.ok((await feature.edit('a',{original,filters,name:'Tablet'})).ok);
  assert.equal(saved()[0].searchId,id);
  filters.price.max = 30;
  filters.rarity = 'magic';
  assert.ok((await feature.edit('a',{original,filters,name:'Tablet'})).ok);
  const actual = JSON.parse(gunzipSync(Buffer.from(saved()[0].searchId,'base64url')));
  query.filters.trade_filters.filters.price.max = 30;
  query.filters.type_filters.filters.rarity.option = 'magic';
  assert.deepEqual(actual,query);
  assert.equal(feature.editor('a').filters.price.max,30);
  assert.equal(saved()[0].cards,false);
  assert.equal(io.sockets.length,0);
  assert.equal((await feature.edit('a',{original,filters,name:'Stale'})).ok,false);
  assert.equal(saved()[0].name,'Tablet');
});

test('edit a Price Check search without changing the count threshold, weights or other searches', async () => {
  const body = {query:{status:{option:'securable'},stats:[
    {type:'and',filters:[{id:'implicit.stat_4041853756',value:{min:10}}, {id:'explicit.stat_3299347043'}]},
    {type:'count',value:{min:1},filters:[{id:'a',value:{min:4}},{id:'b',value:{min:4}}]},
    {type:'weight',value:{min:32},filters:[{id:'x',value:{weight:1}},{id:'y',value:{weight:2}}]}],
    filters:{type_filters:{filters:{ilvl:{min:81}}},trade_filters:{filters:{collapse:{option:'true'}}}}},sort:{price:'asc'}};
  const {feature,saved,io,events} = editFixture([search('a',{query:body,source:'price-check'}),search('b')]);
  await feature.start('a');
  const {original,filters} = feature.editor('a');
  assert.match(filters.ranges[1].label,/irradiated/i);
  const change = {original,filters,name:'Tablet'};
  assert.equal((await feature.edit('a',change)).ok,false);
  feature.stop('a');
  filters.ranges[0].enabled=false;
  filters.ranges[1].min=7;
  filters.ranges[2].enabled=false;
  filters.ranges[3].min=2;
  filters.ranges[4].max=30;
  filters.price.max=3.5;
  filters.currency='divine';
  assert.equal((await feature.edit('a',change)).ok,false);
  assert.deepEqual(saved()[0].query,body);
  filters.ranges[4].max=45;
  assert.ok((await feature.edit('a',change)).ok);
  const q=saved()[0].query.query;
  assert.deepEqual(q.stats[0].filters,[{id:'implicit.stat_4041853756',value:{min:7}}]);
  assert.deepEqual(q.stats[1].value,{min:1});
  assert.deepEqual(q.stats[1].filters.map(f=>f.value.min),[2,2]);
  assert.deepEqual(q.stats[2].value,{min:32,max:45});
  assert.deepEqual(q.stats[2].filters,body.query.stats[2].filters);
  assert.deepEqual(q.filters.trade_filters.filters.price,{option:'divine',max:3.5});
  assert.equal(q.filters.type_filters.filters.ilvl,undefined);
  assert.deepEqual(saved()[1],search('b'));
  assert.equal(io.sockets.length,1);
  assert.ok(events.some(e=>e.type==='edited' && e.searchId==='a'));
  assert.equal((await feature.state()).running.length,0);
});

test('replacement links reject duplicates and wrong games and preserve the saved identity and settings', async () => {
  const entry=search('a',{cards:false,sound:true,query:{},source:'price-check',lastRunAt:'2026-12-19T00:00:00Z'});
  const {feature,saved,io}=editFixture([entry,search('b')]);
  const edit=link=>feature.edit('a',{original:liveSearchKey(entry),name:'New',link});
  assert.equal((await edit('bad')).ok,false);
  assert.equal((await edit('https://www.pathofexile.com/trade/search/Standard/Q')).ok,false);
  assert.equal((await edit('https://pathofexile2.com/trade/search/poe2/Conquerors%20of%20Wraeclast/Sb')).ok,false);
  assert.deepEqual(saved()[0],entry);
  assert.ok((await edit('https://pathofexile2.com/trade/search/poe2/Standard/Changed/live')).ok);
  assert.deepEqual(saved()[0],{...entry,league:'Standard',name:'New',searchId:'Changed',query:undefined,source:'link'});
  assert.equal(io.sockets.length,0);
  assert.equal(feature.editor('a').filters,undefined);
});

test('PoE 1 filter saves reuse the market, keep the original on failure and never auto-start', async () => {
  const entry=search('a',{game:'poe1',league:'Standard',source:'price-check',query:{
    query:{status:{option:'online'},stats:[],filters:{trade_filters:{filters:{price:{option:'chaos'}}}}},sort:{price:'asc'}}});
  const calls=[];
  const {feature,saved,io}=editFixture([entry],async (...args)=>{ calls.push(args); return calls.length===1?{message:'Cooling down'}:{id:'New'}; });
  const {original,filters}=feature.editor('a');
  const edit=()=>feature.edit('a',{original,filters,name:entry.name});
  assert.ok((await edit()).ok);
  assert.equal(calls.length,0);
  filters.price.max=12;
  assert.equal((await edit()).message,'Cooling down');
  assert.deepEqual(saved()[0],entry);
  assert.ok((await edit()).ok);
  assert.equal(calls[1][2].query.filters.trade_filters.filters.price.max,12);
  assert.equal(saved()[0].searchId,'New');
  assert.equal(io.sockets.length,0);
});

test('a quiet authenticated connection spends no starts and marks matches even before listing lookup', () => {
  const t = service({ canFetch: () => false });
  t.svc.start(search('a'));
  t.io.last().handlers.open();
  t.io.last().handlers.message('{"auth":true}');
  t.clock.advance(7200000);
  assert.equal(t.io.sockets.length, 1);
  assert.equal(t.svc.snapshot()[0].lastMatchAt, undefined);
  assert.equal(t.events.some(e => e.type === 'match'), false);
  t.io.last().handlers.message('{"result":"r1"}');
  assert.equal(t.fetches.length, 0);
  assert.equal(t.svc.snapshot()[0].lastMatchAt, t.clock.now());
  assert.deepEqual(t.events.filter(e => e.type === 'match'), [{type:'match',searchId:'a',totalResults:1,at:t.clock.now()}]);
  assert.equal(t.svc.snapshot()[0].skipped,1);
  t.svc.stop('a');
  t.svc.start(search('a'));
  assert.equal(t.svc.snapshot()[0].lastMatchAt,undefined);
});

test('edited filters use the positive wording and name each option', () => {
  const { liveFilters } = require('../src/main/live/liveEdit.ts');
  const { priceCatalog } = require('../src/main/price/catalog.ts');
  const labels = (game, filters) => liveFilters(search('a', { game, league: 'Standard', source: 'price-check', query: {
    query: { status: { option: 'online' }, stats: [{ type: 'and', filters }], filters: {} }, sort: { price: 'asc' } } }))
    .original.ranges.map(r => r.label);
  assert.match(labels('poe1', [{ id: 'explicit.stat_2023107756', value: { min: 1 } }])[0], /^Recover/);
  // Two different choices that share a stat ID must not show the same name.
  const options = new Map();
  for (const pool of priceCatalog('poe2').byText.values()) for (const { entry, matcher } of pool) {
    if (matcher[2] == null) continue;
    for (const id of Object.values(entry[0])) if (id) options.set(id + '|' + matcher[2], matcher[0]);
  }
  const [first, second] = [...options].filter(([id], i, all) => all.filter(o => o[0].split('|')[0] === id.split('|')[0]).length > 1);
  assert.deepEqual(labels('poe2', [{ id: first[0] }, { id: second[0] }]), [first[1], second[1]]);
  assert.notEqual(first[1], second[1]);
});

test('Add to Live restores the filters missing from a PoE 1 link and keeps its name and settings', async () => {
  const entry = search('a', { game: 'poe1', league: 'Standard', searchId: 'Same', name: 'My ring', cards: false, sound: true, source: 'link' });
  const { feature, saved, io } = editFixture([entry]);
  assert.equal(feature.editor('a').filters, undefined);
  const query = { query: { status: { option: 'online' }, stats: [], filters: {} }, sort: { price: 'asc' } };
  const added = feature.add({ game: 'poe1', league: 'Standard', searchId: 'Same', name: 'Ring', query, cards: true, sound: false, source: 'price-check' });
  assert.equal(added.duplicate, true);
  assert.deepEqual(saved()[0], { ...entry, query, source: 'price-check' });
  assert.equal(saved().length, 1);
  assert.equal(feature.editor('a').filters.status, 'online');
  // A second link never removes the stored filters.
  feature.add({ game: 'poe1', league: 'Standard', searchId: 'Same', name: 'Ring', cards: true, sound: false, source: 'link' });
  assert.deepEqual(saved()[0].query, query);
  assert.equal(io.sockets.length, 0);
});

test('a PoE 1 search reports its first match', () => {
  const t = service();
  t.svc.start(search('a', { game: 'poe1', league: 'Standard' }));
  t.io.last().handlers.open();
  t.io.last().handlers.message('{"auth":true}');
  assert.equal(t.svc.snapshot()[0].lastMatchAt, undefined);
  const ids = ['a'.repeat(64), 'b'.repeat(64)];
  t.io.last().handlers.message(JSON.stringify({ new: ids }));
  assert.equal(t.svc.snapshot()[0].lastMatchAt, t.clock.now());
  assert.deepEqual(t.fetches, [ids.join(',')]);
});

test('a connection Trade never answers gives up after 30 seconds and waits for a click', () => {
  const clock = fakeClock(); const io = fakeSockets(); const states = [];
  const s = new LiveSession({ connect: io.connect, clock, onState: v => states.push(v) });
  s.start();
  clock.advance(29_999);
  assert.equal(s.state, 'connecting');
  clock.advance(1);
  assert.equal(s.state, 'disconnected');
  assert.equal(s.noAnswer, true);
  assert.equal(io.last().closed, true);
  io.last().handlers.open(); io.last().handlers.close({ code: 1006 });
  assert.equal(s.state, 'disconnected', 'a late answer is ignored');
  clock.advance(86_400_000);
  assert.equal(io.sockets.length, 1, 'never retried by itself');
  assert.equal(clock.pending(), 0);
  // An ordinary failure is not reported as silence, and an answer ends the limit.
  s.start();
  assert.equal(s.noAnswer, false);
  io.last().handlers.close({ code: 1006 });
  assert.equal(s.noAnswer, false);
  s.start(); io.last().handlers.open();
  clock.advance(7_200_000);
  assert.equal(s.state, 'live');
  // Pausing while waiting cancels it.
  s.stop(); s.start(); s.pause();
  clock.advance(30_000);
  assert.equal(s.state, 'paused');
  assert.deepEqual(states.filter(v => v === 'disconnected').length, 2);
});

test('a PoE 1 link that contains its search can be edited, and stays editable after a short ID', async () => {
  // Copied from the PoE 1 Trade site: any rune dagger, instant buyout.
  const link = 'https://www.pathofexile.com/trade/search/Covens/H4sIAAAAAAAAClWNUQqAIBBE7zLf0gG8SkRsuUkQKutKhHj3qH5svubxBqYiK2nJsBUx6R4DLDKvRWg5GM28PsOOFXolhgUFB4NtP5TlEVObOvxmc8ddXUnZR7l-bydTimGQEtiR9yxoT266nzh9mgAAAA';
  const calls = [];
  const fixture = editFixture([search('z', { game: 'poe1' })], async (...args) => { calls.push(args); return { id: calls.length === 1 ? 'Short1' : 'Short2' }; });
  const { feature, saved, io } = fixture;
  assert.ok(feature.addLink(link, 'Daggers').ok);
  const added = () => saved().find(s => s.name === 'Daggers');
  let { original, filters } = feature.editor(added().id);
  assert.equal(filters.status, 'securable');
  filters.price.max = 20; filters.currency = 'chaos';
  assert.ok((await feature.edit(added().id, { original, filters, name: 'Daggers' })).ok);
  assert.equal(calls[0][1], 'Covens');
  const { query } = calls[0][2];
  assert.deepEqual(query.filters.type_filters.filters.category, { option: 'weapon.runedagger' });
  assert.deepEqual(query.filters.trade_filters.filters.price, { option: 'chaos', max: 20 });
  assert.equal(added().searchId, 'Short1');
  ({ original, filters } = feature.editor(added().id));
  assert.equal(filters.price.max, 20);
  filters.price.max = 10;
  assert.ok((await feature.edit(added().id, { original, filters, name: 'Daggers' })).ok);
  assert.equal(added().searchId, 'Short2');
  assert.equal(calls[1][2].query.filters.trade_filters.filters.price.max, 10);
  // A new short link replaces the search, so the old filters must go with it.
  assert.ok((await feature.edit(added().id, { original: liveSearchKey(added()), name: 'Daggers', link: 'https://www.pathofexile.com/trade/search/Covens/Other' })).ok);
  assert.equal(feature.editor(added().id).filters, undefined);
  assert.equal(io.sockets.length, 0);
});

test('Price Check Travel sends one request per click to the site that listed the item', async t => {
  const before = { ...travelProtocol };
  t.after(() => Object.assign(travelProtocol, before));
  travelProtocol.warning = (_, body) => body?.warning;
  travelProtocol.confirmBody = () => '{"confirm":true}';
  const clock = fakeClock(); const io = fakeSockets(); const calls = []; const states = [];
  let answer = { success: true };
  const f = liveFeature(clock, io, async () => json({}), {
    fetch: async (url, init, referer) => { calls.push({ url, body: init.body, method: init.method, referer }); return json(answer); },
    onTravelState: (id, state) => states.push([id, state])
  });
  const offer = { game: 'poe2', token: 'TOK', url: 'https://www.pathofexile.com/api/trade2/whisper', referer: 'https://www.pathofexile.com/trade2/search/poe2/Standard/Ab12' };
  // Two clicks at once, then one just after: a single request.
  const [first, second] = await Promise.all([f.feature.travelClick('P1', false, offer), f.feature.travelClick('P1', false, offer)]);
  assert.equal(first.kind, 'sent');
  assert.equal(second.kind, 'error');
  await f.feature.travelClick('P1', false, offer);
  assert.deepEqual(calls, [{ url: offer.url, body: '{"token":"TOK"}', method: 'POST', referer: offer.referer }]);
  assert.deepEqual(states.at(0), ['P1', 'sending']);
  assert.deepEqual(states.at(-1), ['P1', 'sent']);
  // A later click may go back to the same hideout.
  clock.advance(5_000);
  assert.equal((await f.feature.travelClick('P1', false, offer)).kind, 'sent');
  assert.equal(calls.length, 2);
  // A warning needs a second, deliberate click, and goes away on its own.
  answer = { warning: 'In demand' };
  assert.deepEqual(await f.feature.travelClick('P2', false, offer), { kind: 'confirm', message: 'In demand' });
  clock.advance(1_000);
  answer = { success: true };
  assert.equal((await f.feature.travelClick('P2', true, offer)).kind, 'sent');
  assert.equal(calls.at(-1).body, '{"confirm":true}');
  answer = { warning: 'In demand' };
  await f.feature.travelClick('P3', false, offer);
  const sent = calls.length;
  clock.advance(10_000);
  assert.deepEqual(states.at(-1), ['P3', 'idle']);
  assert.equal((await f.feature.travelClick('P3', true, offer)).kind, 'error', 'an expired warning cannot be confirmed');
  assert.equal(calls.length, sent);
  f.feature.shutdown();
});
