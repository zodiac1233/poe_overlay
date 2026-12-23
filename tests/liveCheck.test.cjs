require('tsx/cjs');
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (id, parent, isMain) {
  if (id === 'electron') return { app: { getVersion: () => '0.7.34' }, BrowserWindow: class {}, ipcMain: { handle() {}, on() {} }, session: { defaultSession: {} }, shell: { openExternal() {} } };
  return origLoad.apply(this, arguments);
};
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scrub, scrubText, pickHeaders, guard, summarizeFetch, LiveCheckLog } = require('../src/main/live/liveCheckLog.ts');
const { parseTradeTarget } = require('../src/main/live/liveTarget.ts');
const { mergeCookieHeader, setHeader } = require('../src/main/live/liveTransport.ts');

const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = payload => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJl`;
const SESSION = '0123456789abcdef0123456789abcdef';

test('cookie headers keep only cookie names', () => {
  const headers = pickHeaders({ Cookie: `POESESSID=${SESSION}; cf_clearance=abc123`, Origin: 'https://www.pathofexile.com', 'X-Secret': 'nope' });
  assert.deepEqual(headers['cookie-names'], ['POESESSID', 'cf_clearance']);
  assert.equal(headers.Origin, 'https://www.pathofexile.com');
  assert.equal(headers['X-Secret'], undefined);
  assert.ok(!JSON.stringify(headers).includes(SESSION));
  const response = pickHeaders({ 'set-cookie': [`POESESSID=${SESSION}; Path=/`, 'other=1'], 'x-rate-limit-ip': '8:10:60' });
  assert.deepEqual(response['set-cookie-names'], ['POESESSID', 'other']);
  assert.equal(response['x-rate-limit-ip'], '8:10:60');
});

test('tokens lose their signature but keep their payload', () => {
  const token = jwt({ listing: 'abc', exp: 123 });
  const out = scrub({ listing: { hideout_token: token, whisper: '@Seller Hi' } });
  assert.deepEqual(out.listing.hideout_token.jwt.payload, { listing: 'abc', exp: 123 });
  assert.equal(out.listing.hideout_token.jwt.signature, 'removed');
  assert.ok(!JSON.stringify(out).includes('c2lnbmF0dXJl'));
  assert.equal(out.listing.whisper, '@Seller Hi');
  assert.equal(scrub({ csrf: 'abcdefghijklmnopqrstuvwxyz' }).csrf, 'abcdef...[26 chars]');
  assert.deepEqual(scrubText(JSON.stringify({ token: jwt({ a: 1 }), continue: true })).continue, true);
});

test('the guard removes session values even when they leak into text', () => {
  const line = guard(`cookie POESESSID=${SESSION} raw ${SESSION} id ${'a'.repeat(64)}`, ['my-secret-value']);
  assert.ok(!line.includes(SESSION));
  assert.ok(line.includes('a'.repeat(64)), 'item ids stay');
  assert.equal(guard('x my-secret-value y', ['my-secret-value']), 'x [redacted] y');
  const token = jwt({ id: 'x1' });
  const url = guard(`fetch https://www.pathofexile.com/api/trade2/fetch/${token}?query=Ab12`);
  assert.ok(!url.includes('c2lnbmF0dXJl'), 'signature removed from URLs');
  assert.ok(url.includes(token.split('.').slice(0, 2).join('.')), 'readable parts stay');
  assert.ok(guard('host www.pathofexile.com v0.7.34').includes('www.pathofexile.com v0.7.34'));
});

test('log lines never contain registered secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-check-'));
  const log = new LiveCheckLog(dir);
  log.addSecret('sessionvalue-123456');
  log.write('test', { note: 'leak sessionvalue-123456 here', headers: { Cookie: 'POESESSID=sessionvalue-123456' } });
  const text = fs.readFileSync(log.file, 'utf8');
  assert.ok(text.includes('[redacted]'));
  assert.ok(!text.includes('sessionvalue-123456'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fetch summaries list fields and travel tokens without values', () => {
  const body = { result: [
    { id: 'x1', listing: { method: 'psapi', indexed: '2026-12-20T10:00:00Z', price: { amount: 4, currency: 'exalted' }, hideout_token: jwt({ a: 1 }), account: { name: 'seller' } }, item: { name: 'Storm Thread', typeLine: 'Expert Dualstring Bow', extended: { mods: {} } } },
    { id: 'x2', listing: { price: { amount: 1, currency: 'divine' }, whisper: '@x hi' }, item: { typeLine: 'Gemini Bow' } }
  ] };
  const out = summarizeFetch(body, true);
  assert.equal(out.count, 2);
  assert.ok(out.listingKeys.includes('hideout_token'));
  assert.deepEqual(out.rows.map(r => r.hasHideoutToken), [true, false]);
  assert.equal(out.rows[0].name, 'Storm Thread Expert Dualstring Bow');
  assert.equal(out.sample.listing.hideout_token.jwt.signature, 'removed');
  assert.equal(summarizeFetch(body, false).sample, undefined);
});

test('trade links and live sockets resolve to the same target', () => {
  const poe2 = parseTradeTarget('https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/Ab12Cd/live');
  assert.deepEqual(poe2, {
    game: 'poe2', league: 'Conquerors of Wraeclast', searchId: 'Ab12Cd',
    origin: 'https://pathofexile2.com', apiRoot: 'trade',
    wsUrl: 'wss://pathofexile2.com/api/trade/live/poe2/Conquerors%20of%20Wraeclast/Ab12Cd',
    referer: 'https://pathofexile2.com/trade/search/poe2/Conquerors%20of%20Wraeclast/Ab12Cd'
  });
  assert.deepEqual(parseTradeTarget('https://pathofexile2.com/trade/search/poe2/Conquerors%20of%20Wraeclast/Ab12Cd'), poe2);
  assert.deepEqual(parseTradeTarget('wss://pathofexile2.com/api/trade/live/poe2/Conquerors%20of%20Wraeclast/Ab12Cd'), poe2);
  const poe2Long = parseTradeTarget('https://pathofexile2.com/trade/search/poe2/Standard/H4sIAAAAAAAAA6tWKkktLlGyUlAqS8wpTtVRKi1OLUpVslIyNjA0MDc');
  assert.equal(poe2Long?.game, 'poe2');
  assert.equal(poe2Long?.origin, 'https://pathofexile2.com');
  const poe1 = parseTradeTarget('https://www.pathofexile.com/trade/search/Standard/Xy9');
  assert.equal(poe1.wsUrl, 'wss://www.pathofexile.com/api/trade/live/Standard/Xy9');
  assert.equal(poe1.origin, 'https://www.pathofexile.com');
  assert.equal(poe1.game, 'poe1');
  assert.equal(parseTradeTarget('https://www.pathofexile.com/trade2'), undefined);
  assert.equal(parseTradeTarget('not a link'), undefined);
  assert.equal(parseTradeTarget('https://www.pathofexile.com/trade/search/Standard/../evil'), undefined);
  assert.equal(parseTradeTarget('https://evil.com/trade/search/Standard/Ab12'), undefined);
  assert.equal(parseTradeTarget('https://evilpathofexile2.com/trade2/search/poe2/Standard/Ab12'), undefined);
  assert.equal(parseTradeTarget('http://www.pathofexile.com/trade/search/Standard/Ab12'), undefined);
  assert.equal(parseTradeTarget('https://www.pathofexile.com/trade/search/%E0%A4%A/Ab12'), undefined);
  assert.equal(parseTradeTarget('https://www.pathofexile.com/trade/search/Standard/' + 'A'.repeat(8193)), undefined);
  assert.equal(parseTradeTarget('https://www.pathofexile.com/trade/search/Standard/Ab12/extra'), undefined);
});

test('cookie merge preserves cf_clearance and avoids duplicates', () => {
  assert.equal(
    mergeCookieHeader('cf_clearance=cf1; POESESSID=old', [{ name: 'POESESSID', value: 'new' }, { name: 'extra', value: '2' }]),
    'cf_clearance=cf1; POESESSID=old; extra=2'
  );
  assert.equal(
    mergeCookieHeader(undefined, [{ name: 'POESESSID', value: 'abc' }, { name: 'cf_clearance', value: 'cf1' }]),
    'POESESSID=abc; cf_clearance=cf1'
  );
  const headers = { cookie: 'a=1' };
  setHeader(headers, 'Cookie', 'a=1; b=2');
  assert.deepEqual(headers, { cookie: 'a=1; b=2' });
});
