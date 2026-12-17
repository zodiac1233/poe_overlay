require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { stripItemWarning } = require('../src/shared/gameText.ts');
const { ItemCapture } = require('../src/main/hotkeys/itemCapture.ts');
const { planPriceCheck } = require('../src/main/price/item.ts');

const item = 'Item Class: Rings\r\nRarity: Unique\r\nThe Taming\r\nPrismatic Ring\r\n--------\r\nItem Level: 80';
const warning = 'You cannot use this item. Its stats will be ignored.\r\n--------\r\n';

function game() {
  const state = {
    rev: 4, text: item, active: true, copies: 0, reads: 0,
    sequence: () => state.rev,
    focused: () => state.active,
    clipboard: {
      readText() { state.reads++; return state.text; },
      writeText(text) { state.text = text; },
      availableFormats: () => ['text/plain']
    },
    async sendCopy(sent) {
      state.copies++;
      state.rev++;
      sent();
      return true;
    }
  };
  return state;
}

test('Craft and Price capture a transient chat item at key-down before release', async () => {
  const state = game();
  let release;
  state.sendCopy = sent => new Promise(resolve => {
    state.copies++;
    state.rev++;
    state.text = warning + item;
    sent();
    release = () => { state.text = 'chat selection'; resolve(true); };
  });
  const capture = ItemCapture.start();
  const pending = capture.read(state);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.reads, 1);
  release();
  const text = await pending;
  assert.equal(await capture.released, true);
  assert.equal(state.copies, 1);
  assert.equal(stripItemWarning(text), item);
  assert.equal((await planPriceCheck(text, 'poe2', 1)).card.base, 'Prismatic Ring');
  assert.equal(stripItemWarning('Other chat\n' + item), 'Other chat\n' + item);
});

test('chat text, busy clipboard and empty reads can precede the actual item on one press', async () => {
  const state = game();
  state.clipboard.readText = () => {
    switch (++state.reads) {
      case 1: state.rev++; return 'ordinary chat selection';
      case 2: throw Error('busy');
      case 3: return '';
      default: return item;
    }
  };
  assert.equal(await ItemCapture.start().read(state), item);
  assert.equal(state.reads, 4);
  assert.equal(state.copies, 1);
});

test('stale, zero and out-of-game sequences cannot supply an item, repeated fresh copies can', async () => {
  await Promise.all([[4,true],[0,true],[5,false]].map(async ([rev,active]) => {
    const state = game();
    state.sendCopy = async sent => { state.rev = rev; state.active = active; sent(); return true; };
    assert.equal(await ItemCapture.start().read(state), undefined);
    assert.equal(state.reads, 0);
  }));
  const state = game();
  for (let i = 0; i < 2; i++) assert.equal(await ItemCapture.start().read(state), item);
  assert.equal(state.reads, 2);
});

test('a fresh shortcut can replace a pending miss only after synthetic keys are up', async () => {
  const state = game();
  const first = ItemCapture.start();
  let release;
  const pending = first.read({ ...state, sendCopy: sent => new Promise(resolve => {
    sent();
    release = () => resolve(true);
  }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ItemCapture.start(first), undefined);
  release();
  await first.released;
  const second = ItemCapture.start(first);
  assert.ok(second && first.signal.aborted);
  assert.equal(await second.read(state), item);
  assert.equal(await pending, undefined);
  assert.equal(state.reads, 1);
});

test('without a sequence counter only previous plain items can be cleared and restored', async () => {
  const state = game();
  state.sequence = () => 0;
  state.sendCopy = async () => { assert.equal(state.text, ''); return false; };
  assert.equal(await ItemCapture.start().read(state), undefined);
  assert.equal(state.text, item);
  state.sendCopy = async sent => { state.text = item; sent(); return true; };
  assert.equal(await ItemCapture.start().read(state), item);
  state.clipboard.availableFormats = () => ['text/plain', 'text/html'];
  state.sendCopy = async () => { assert.equal(state.text, item); return false; };
  assert.equal(await ItemCapture.start().read(state), undefined);
  assert.equal(state.text, item);
});

test('writes during modifier setup are stale, a synchronous C-down write is fresh',async()=>{
  const state=game();
  state.sendCopy=async(sent,beforeKeyDown)=>{
    state.rev++;
    beforeKeyDown();
    sent();
    setTimeout(()=>{state.text=item.replace('80','81');state.rev++;},20);
    return true;
  };
  assert.equal(await ItemCapture.start().read(state),item.replace('80','81'));
  assert.equal(state.reads,1);
  state.sendCopy=async(sent,beforeKeyDown)=>{beforeKeyDown();state.rev++;state.text=item;sent();return true;};
  assert.equal(await ItemCapture.start().read(state),item);
});

test('rapid chat-link retries accept only the new copy after each release', async () => {
  const state = game();
  for (let i = 0; i < 20; i++) {
    const first = ItemCapture.start();
    const miss = first.read({...state, sendCopy: async (sent,before) => {
      before();
      sent();
      return true;
    }});
    await new Promise(resolve => setImmediate(resolve));
    await first.released;
    const second = ItemCapture.start(first);
    assert.ok(second);
    const fresh = item.replace('Level: 80','Level: '+(60+i));
    const captured = await second.read({...state, sendCopy: async (sent,before) => {
      state.text = item;
      state.rev++;
      before();
      state.text = warning + fresh;
      state.rev++;
      sent();
      return true;
    }});
    assert.equal(await miss,undefined);
    assert.equal(stripItemWarning(captured),fresh);
    await second.released;
  }
  assert.equal(state.reads,20);
});
