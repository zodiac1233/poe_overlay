require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: nextTick } = require('node:timers/promises');
const { PriceShortcut, priceBinding, bindingError } = require('../src/main/hotkeys/priceShortcut.ts');

test('the two actions always get distinct default bindings and copy is reserved', () => {
  assert.equal(priceBinding(undefined, 'Ctrl+Q'), 'Ctrl+D');
  assert.equal(priceBinding(undefined, 'Control+D'), 'Ctrl+Alt+D');
  assert.equal(priceBinding('', 'Ctrl+Q'), '');
  assert.equal(priceBinding('Ctrl+Shift+D', 'Ctrl+Q'), 'Ctrl+Shift+D');
  for (const key of ['Ctrl+C', 'Ctrl+Alt+C', 'Alt+Control+C', 'CmdOrCtrl+C']) {
    assert.match(bindingError(key, 'Ctrl+Q'), /copy/);
  }
  assert.match(bindingError('Ctrl+Shift+D', 'Shift+Control+D'), /different/);
  assert.equal(bindingError('Ctrl+D','Ctrl+Q'), undefined);
});

test('Price only owns its shortcut in the game and its own panel, including rapid focus changes', async () => {
  const active = new Map();
  let focus = 'other';
  let notify, toggles = 0;
  const simulate = new PriceShortcut({
    register(key, action) {
      if (active.has(key) || key === 'Ctrl+S') return false;
      active.set(key, action);
      return true;
    },
    unregister(key) { active.delete(key); }
  }, () => focus === 'panel', () => toggles++, () => focus === 'game', cb => {
    notify = cb;
    return () => { notify = undefined; };
  });
  assert.equal(simulate.set('Ctrl+D'), true);
  assert.equal(active.size, 0);
  focus = 'game';
  notify();
  await nextTick();
  assert.ok(active.has('Ctrl+D'));
  assert.equal(simulate.set('Ctrl+S'), false);
  assert.ok(active.has('Ctrl+D'));
  focus = 'other';
  notify();
  active.get('Ctrl+D')();
  assert.equal(toggles, 0);
  await nextTick();
  assert.equal(active.size, 0);
  focus = 'panel';
  notify();
  await nextTick();
  active.get('Ctrl+D')();
  active.get('Ctrl+D')();
  assert.equal(toggles, 1);
  assert.equal(simulate.set('Ctrl+Alt+D'), true);
  assert.deepEqual([...active.keys()], ['Ctrl+Alt+D']);
  notify();
  assert.equal(simulate.set(''), true);
  await nextTick();
  assert.equal(active.size, 0);
  assert.equal(notify, undefined);
});

test('if foreground events fail, the shortcut is not held globally', () => {
  let taken = false;
  const simulate = new PriceShortcut({
    register() { taken = true; return true; },
    unregister() { taken = false; }
  }, () => false, () => {}, () => true, () => undefined);
  assert.equal(simulate.set('Ctrl+D'), false);
  assert.equal(taken, false);
});

test('Ctrl+E forwards quick in-game retries to the shared capture guard', () => {
  let press, calls = 0;
  const shortcut = new PriceShortcut({
    register(key, handler) { assert.equal(key, 'Ctrl+E'); press = handler; return true; },
    unregister() { press = undefined; }
  }, () => false, () => calls++, () => true, () => () => {});
  assert.equal(bindingError('Ctrl+E', 'Ctrl+Q'), undefined);
  assert.equal(shortcut.set('Ctrl+E'), true);
  press();
  press();
  assert.equal(calls, 2);
  shortcut.dispose();
});
