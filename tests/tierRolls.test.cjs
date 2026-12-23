const test = require('node:test');
const assert = require('node:assert/strict');
require('tsx/cjs');
const { middleRoll, pinTier } = require('../src/shared/priceStats.ts');

test('a tier can be fixed at its low, mid or high roll', () => {
  const flaring = { tier: 1, min: ['Adds 34 to 58 Physical Damage'], max: ['Adds 51 to 86 Physical Damage'] };
  assert.deepEqual(pinTier(flaring, 'min').max, flaring.min);
  assert.deepEqual(pinTier(flaring, 'max').min, flaring.max);
  const mid = pinTier(flaring, 'mid');
  assert.deepEqual(mid.min, ['Adds 43 to 72 Physical Damage']);
  assert.deepEqual(mid.max, mid.min);
  assert.equal(mid.base, flaring);
});

test('middle rolls keep signs and the decimals the item uses', () => {
  assert.deepEqual(pinTier({ min: ['+3.11% to X'], max: ['+3.8% to X'] }, 'mid').min, ['+3.46% to X']);
  assert.equal(middleRoll(-20, -11), -15);
  assert.equal(middleRoll(40, 49), 45);
});
