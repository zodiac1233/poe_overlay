const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');
const fs = require('node:fs');

// Load the real chord sender with a simulated hook. No OS input is generated.
const source = fs.readFileSync(__dirname + '/../src/main/hotkeys/uiohook-trigger.ts', 'utf8');
const code = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
function chord({ release = false, ctrlHeld = true, cold = false, loseFocus = false } = {}) {
  const events = [];
  const ctrl = 29, alt = 56, c = 46;
  const held = new Set(ctrlHeld ? [ctrl] : []);
  const handlers = {};
  let focus = true;
  const native = {
    UiohookKey: { Ctrl: ctrl, Alt: alt, C: c },
    uIOhook: {
      start() {
        if (!cold && ctrlHeld) handlers.keydown({ keycode: ctrl });
        if (release) handlers.keydown({ keycode: c });
      },
      on(key, fn) { handlers[key] = fn; },
      removeListener(key) { delete handlers[key]; },
      stop() {},
      keyToggle(key, action) {
        if (action === 'up') held.delete(key);
        else held.add(key);
        events.push([key, action, held.has(ctrl), held.has(alt)]);
      }
    }
  };
  const env = { exports: {}, process: {platform:'win32'}, console,
    require: id => id === 'uiohook-napi' ? native : { copyControlDown: () => held.has(ctrl) },
    setTimeout(done) {
      if (release) {
        release = false;
        held.delete(ctrl);
        handlers.keyup({keycode:ctrl});
      }
      if (loseFocus) focus = false;
      done();
    }
  };
  vm.runInNewContext(code, env);
  return { send: () => env.exports.triggerCopyShortcut({ focused: () => focus }), events, held };
}

test('releasing Ctrl while C resets still sends exactly one advanced copy', async () => {
  const { send, events, held } = chord({ release: true });
  assert.equal(await send(), true);
  assert.deepEqual(events.filter(e => e[0] === 46 && e[1] === 'down'), [[46,'down',true,false]]);
  assert.deepEqual([...held],[46]); // Restore the player's held C, release only our Ctrl.
});
test('first copy after startup leaves the player’s already held Ctrl pressed', async () => {
  const { send, events, held } = chord({ cold:true });
  assert.equal(await send(),true);
  assert.deepEqual([...held],[29]);
  assert.ok(!events.some(e => e[0] === 29));
});
test('a focus change before C cancels the copy and unwinds injected modifiers', async () => {
  const { send, events, held } = chord({ loseFocus:true, ctrlHeld:false });
  assert.equal(await send(),false);
  assert.ok(!events.some(e => e[0] === 46));
  assert.equal(held.size,0);
});

test('both copy paths send Ctrl+C once without touching Alt', async () => {
  for (const ctrlHeld of [true, false]) {
    const { send, events, held } = chord({ctrlHeld});
    assert.equal(await send(), true);
    assert.deepEqual(events.map(e => e[0]), ctrlHeld ? [46,46] : [29,46,46,29]);
    assert.deepEqual(events.filter(([key, action]) => key === 46 && action === 'down'), [[46,'down',true,false]]);
    assert.deepEqual([...held], ctrlHeld ? [29] : []);
  }
});

test('guide shortcuts attach once, release when cleared and coexist with overlay capture', async () => {
  const {EventEmitter} = require('node:events');
  const hook = new EventEmitter();
  let starts = 0, stops = 0, calls = 0;
  hook.start = () => starts++;
  hook.stop = () => stops++;
  const env = {exports:{}, process:{platform:'win32'}, console, require: () => ({uIOhook:hook})};
  vm.runInNewContext(code, env);
  const api = env.exports;
  await api.setGuideKeydown();
  assert.equal(starts,0);
  await Promise.all([api.setGuideKeydown(() => assert.fail('stale callback')),api.setGuideKeydown(() => calls++)]);
  hook.emit('keydown',{keycode:1});
  assert.equal(calls,1);
  assert.equal(starts,1);
  assert.equal(hook.listenerCount('keydown'),1);
  await api.setGuideKeydown();
  assert.equal(stops,1);
  assert.equal(hook.listenerCount('keydown'),0);
  await api.initializeUiohookTrigger();
  await api.setGuideKeydown(() => calls++);
  await api.setGuideKeydown();
  hook.emit('keydown',{keycode:1});
  assert.equal(calls,1);
  assert.equal(stops,1);
  assert.equal(hook.listenerCount('keydown'),1);
  api.shutdownUiohookTrigger();
  assert.equal(stops,2);
});
