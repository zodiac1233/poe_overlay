const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');
const fs = require('node:fs');

// Load the real chord sender with a simulated hook. No OS input is generated.
const source = fs.readFileSync(__dirname + '/../src/main/hotkeys/uiohook-trigger.ts', 'utf8');
const code = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
// keyState: Windows reports held keys directly, so the hook never starts.
function chord({ release = false, ctrlHeld = true, cold = false, loseFocus = false, keyState = false } = {}) {
  const events = [];
  const ctrl = 29, alt = 56, c = 46;
  const held = new Set(ctrlHeld ? [ctrl] : []);
  if (keyState && release) held.add(c);
  let starts = 0;
  const handlers = {};
  let focus = true;
  const native = {
    UiohookKey: { Ctrl: ctrl, Alt: alt, C: c },
    uIOhook: {
      start() {
        starts++;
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
    require: id => id === 'uiohook-napi' ? native : {
      keyStateDown: vk => !keyState ? undefined : vk === 0x11 ? held.has(ctrl) : vk === 0x43 && held.has(c)
    },
    setTimeout(done) {
      if (release) {
        release = false;
        held.delete(ctrl);
        handlers.keyup?.({keycode:ctrl});
      }
      if (loseFocus) focus = false;
      done();
    }
  };
  vm.runInNewContext(code, env);
  return { send: () => env.exports.triggerCopyShortcut({ focused: () => focus }), events, held, starts: () => starts };
}
const modes = [false, true];

for (const keyState of modes) test('releasing Ctrl while C resets still sends exactly one advanced copy' + (keyState ? ' with Windows key state' : ''), async () => {
  const { send, events, held } = chord({ release: true, keyState });
  assert.equal(await send(), true);
  assert.deepEqual(events.filter(e => e[0] === 46 && e[1] === 'down'), [[46,'down',true,false]]);
  assert.deepEqual([...held],[46]); // Restore the player's held C, release only our Ctrl.
});
// Only Windows key state can see a Ctrl press from before the hook started.
test('first copy after startup leaves the player’s already held Ctrl pressed', async () => {
  const { send, events, held } = chord({ cold:true, keyState:true });
  assert.equal(await send(),true);
  assert.deepEqual([...held],[29]);
  assert.ok(!events.some(e => e[0] === 29));
});
for (const keyState of modes) test('a focus change before C cancels the copy and unwinds injected modifiers' + (keyState ? ' with Windows key state' : ''), async () => {
  const { send, events, held } = chord({ loseFocus:true, ctrlHeld:false, keyState });
  assert.equal(await send(),false);
  assert.ok(!events.some(e => e[0] === 46));
  assert.equal(held.size,0);
});

test('both copy paths send Ctrl+C once without touching Alt', async () => {
  for (const keyState of modes) for (const ctrlHeld of [true, false]) {
    const { send, events, held, starts } = chord({ctrlHeld, keyState});
    assert.equal(await send(), true);
    assert.equal(starts(), keyState ? 0 : 1);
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
  const env = {exports:{}, process:{platform:'win32'}, console, require: () => ({uIOhook:hook, keyStateDown: () => undefined})};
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

test('with Windows key state the hook runs only while a click listener needs it', async () => {
  const {EventEmitter} = require('node:events');
  const hook = new EventEmitter();
  let starts = 0, stops = 0, clicks = 0;
  hook.start = () => starts++;
  hook.stop = () => stops++;
  hook.keyToggle = () => {};
  const env = {exports:{}, process:{platform:'win32'}, console, setTimeout: done => done(),
    require: id => id === 'uiohook-napi' ? {uIOhook:hook, UiohookKey:{Ctrl:29, C:46}} : {keyStateDown: () => false}};
  vm.runInNewContext(code, env);
  const api = env.exports;
  assert.equal(await api.initializeUiohookTrigger(), true);
  assert.equal(starts, 0);
  assert.equal(await api.triggerCopyShortcut(), true);
  assert.equal(starts, 0);
  const dispose = await api.registerGlobalMouseDown(() => clicks++);
  assert.equal(starts, 1);
  hook.emit('mousedown', {});
  assert.equal(clicks, 1);
  assert.equal(await api.triggerCopyShortcut(), true);
  assert.equal(stops, 0);
  dispose();
  assert.equal(stops, 1);
  assert.equal(hook.listenerCount('mousedown'), 0);
  assert.equal(hook.listenerCount('keydown'), 0);
});
