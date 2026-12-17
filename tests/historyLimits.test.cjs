require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { RateLimiter } = require('../src/main/services/rateLimiter.ts');
const { historyDeadline } = require('../src/shared/historyLimits.ts');

const sample = {
  'x-rate-limit-account': '2:5:60,10:60:60',
  'x-rate-limit-account-state': '1:60:0,2:5:0',
  'x-rate-limit-ip': '60:300:30',
  'x-rate-limit-ip-state': '4:300:0',
};
test('a single full history window blocks until its deadline, without sliding forward', t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const gate = new RateLimiter();
  gate.observe(sample, 200);
  assert.equal(gate.canRequest().nextSlot, 105000);
  now += 4001;
  assert.equal(gate.canRequest().retryAfter, 1);
  now += 999;
  assert.ok(gate.canRequest().canRequest);
  gate.observe({ ...sample, 'x-rate-limit-account-state':'2:5:0,10:60:0' }, 200);
  assert.equal(gate.canRequest().retryAfter, 60);
  now += 3600000;
  assert.ok(gate.canRequest().canRequest);
});

test('history restores limits from the observation time and persists a stricter IP wait', t => {
  const start = 100000;
  t.mock.method(Date, 'now', () => start + 6000);
  const prior = new RateLimiter();
  prior.loadFromStorage(sample['x-rate-limit-account'], sample['x-rate-limit-account-state'], start);
  assert.ok(prior.canRequest().canRequest);
  let saved;
  prior.setSaveCallback((rules, state, until) => { saved = [rules, state, Date.now(), until]; });
  prior.observe({ ...sample, 'x-rate-limit-ip-state':'1:300:17', 'retry-after':'10' }, 429);
  assert.equal(prior.canRequest().retryAfter, 17);
  const reopened = new RateLimiter();
  reopened.loadFromStorage(...saved);
  assert.equal(reopened.canRequest().nextSlot, start + 23000);
});

test('history respects dated, missing and numeric Retry-After headers and ignores unmatched windows', () => {
  const now = 100000;
  assert.equal(historyDeadline({'retry-after':new Date(now+11000).toUTCString()},429,now), now+11000);
  assert.equal(historyDeadline({'retry-after':'5'},429,now), now+5000);
  assert.equal(historyDeadline({},429,now), now+3600000);
  assert.equal(historyDeadline({...sample,'x-rate-limit-account-state':'1:5:0,10:16:0'},200,now), 0);
});

test('an ordinary successful history response clears error backoff without clearing a server wait', t => {
  const gate = new RateLimiter();
  t.mock.method(Date, 'now', () => 100000);
  gate.recordError(404);
  assert.equal(gate.canRequest().retryAfter, 2);
  gate.observe(sample,200);
  gate.recordRequest();
  assert.equal(gate.canRequest().retryAfter, 5);
});
