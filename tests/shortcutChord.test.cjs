const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');
const fs = require('node:fs');

// Load the real chord sender with a simulated hook. No OS input is generated.
const source = fs.readFileSync(__dirname + '/../src/main/hotkeys/uiohook-trigger.ts', 'utf8');
const code = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
function chord({ release = false, cold = false, loseFocus = false } = {}) {
  const events = [];
  const ctrl = 29, alt = 56, c = 46;
  const held = new Set([ctrl]);
  const handlers = {};
  let focus = true;
  const native = {
    UiohookKey: { Ctrl: ctrl, Alt: alt, C: c },
    uIOhook: {
      start() { if (!cold) handlers.keydown({ keycode: ctrl }); },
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
    require: id => id === 'uiohook-napi' ? native : { copyModifierDown: key => held.has(key === 'control' ? ctrl : alt) },
    setTimeout(done) {
      if (release && held.has(alt)) {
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

test('releasing Ctrl while Alt settles still sends exactly one advanced copy', async () => {
  const { send, events, held } = chord({ release: true });
  assert.equal(await send(), true);
  assert.deepEqual(events.filter(e => e[0] === 46 && e[1] === 'down'), [[46,'down',true,true]]);
  assert.equal(held.size,0);
});
test('first copy after startup leaves the player’s already held Ctrl pressed', async () => {
  const { send, events, held } = chord({ cold:true });
  assert.equal(await send(),true);
  assert.deepEqual([...held],[29]);
  assert.ok(!events.some(e => e[0] === 29));
});
test('a focus change before C cancels the copy and unwinds injected modifiers', async () => {
  const { send, events, held } = chord({ loseFocus:true });
  assert.equal(await send(),false);
  assert.ok(!events.some(e => e[0] === 46));
  assert.deepEqual([...held],[29]);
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
