require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const vm = require('node:vm');
const ts = require('typescript');

const { PriceShortcut, priceBinding, bindingError } = require('../src/main/hotkeys/priceShortcut.ts');
const { ItemCapture } = require('../src/main/hotkeys/itemCapture.ts');

const createdWindows = [];
const screenMock = Object.assign(new EventEmitter(), {
  display: {
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 }
  },
  getCursorScreenPoint: () => ({ x: 120, y: 240 }),
  getDisplayNearestPoint() { return this.display; },
  getDisplayMatching() { return this.display; },
  dipToScreenRect: (_, rect) => rect,
  screenToDipRect: (_, rect) => rect
});

class MockBrowserWindow extends EventEmitter {
  constructor(options = {}) {
    super();
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 800,
      height: options.height ?? 600
    };
    this.destroyed = false;
    this.shown = false;
    this.focusedState = false;
    this.modalOpen = false;
    this.modalThrows = false;
    this.sent = [];
    const ipc = new EventEmitter();
    ipc.handlers = new Map();
    ipc.handle = (channel, fn) => { ipc.handlers.set(channel, fn); };
    ipc.handleOnce = (channel, fn) => {
      ipc.handlers.set(channel, (...args) => {
        ipc.handlers.delete(channel);
        return fn(...args);
      });
    };
    ipc.invoke = (channel, ...args) => {
      const handler = ipc.handlers.get(channel);
      if (!handler) throw Error('No IPC handler for ' + channel);
      return handler({}, ...args);
    };
    this.webContents = Object.assign(new EventEmitter(), {
      ipc,
      setWindowOpenHandler() {},
      send: (channel, ...args) => { this.sent.push({ channel, args }); },
      executeJavaScript: async (code) => {
        if (this.modalThrows) throw Error('renderer unavailable');
        if (code.includes('dialog[open]')) return this.modalOpen;
        return false;
      }
    });
    createdWindows.push(this);
  }
  isDestroyed() { return this.destroyed; }
  isVisible() { return !this.destroyed && this.shown; }
  isFocused() { return !this.destroyed && this.focusedState; }
  show() { if (!this.destroyed) { this.shown = true; this.focusedState = true; } }
  showInactive() { if (!this.destroyed) this.shown = true; }
  focus() { if (!this.destroyed) this.focusedState = true; }
  setAlwaysOnTop() {}
  setMenu() {}
  loadURL() { return Promise.resolve(); }
  loadFile() { return Promise.resolve(); }
  getContentBounds() { return { ...this.bounds }; }
  setContentBounds(next) { this.bounds = { ...next }; }
  getNativeWindowHandle() { return Buffer.alloc(8); }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.shown = false;
    this.focusedState = false;
    this.emit('closed');
  }
}

const electronMock = {
  app: { isPackaged: false, getVersion: () => '0.7.30' },
  BrowserWindow: MockBrowserWindow,
  clipboard: { readText: () => '' },
  screen: screenMock,
  session: { defaultSession: {}, fromPartition: () => ({}) },
  shell: { openExternal: async () => {} }
};

const windowsOverlayMock = {
  disableWindowTransitions() {},
  foregroundGame: () => null,
  gameClientRect: () => undefined,
  trackGameReturn: () => () => {},
  fitOverlayPixels: () => undefined,
  monitorPixels: () => undefined
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return electronMock;
  if (parent?.filename && /priceWindow\.(?:ts|js)$/.test(parent.filename) && /windowsOverlay(?:\.(?:ts|js))?$/.test(request)) {
    return windowsOverlayMock;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { PriceWindow } = require('../src/main/price/priceWindow.ts');
Module._load = originalLoad;

const sampleRing = [
  'Item Class: Rings',
  'Rarity: Rare',
  'Bramble Knot',
  'Iron Ring',
  '--------',
  'Item Level: 84',
  '--------',
  '+78 to maximum Life',
  '+42% to Fire Resistance'
].join('\n');

const saleEntry = (amount, currency = 'chaos') => ({
  time: 1700000000,
  price: { amount, currency },
  item: {
    name: 'Dragon Coil',
    baseType: 'Iron Ring',
    ilvl: 82,
    frameType: 2,
    explicitMods: ['+85 to maximum Life', '+41% to Fire Resistance']
  }
});

function readSrc(rel) {
  return fs.readFileSync(path.join(__dirname, '../src', rel), 'utf8');
}

function fragment(src, from, to) {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, from);
  return src.slice(start, end);
}

function makeSettings(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    get: key => store.get(key),
    set: (key, value) => store.set(key, value),
    has: key => store.has(key)
  };
}

test('focused stay-open returnToGame requires validated same-game return and no modal', async () => {
  createdWindows.length = 0;
  const game = { hwnd: 501n, pid: 4242 };
  let activeWindow = null;
  let eligible = true;
  let restoreCalls = 0;
  let tracked = 0;
  windowsOverlayMock.foregroundGame = () => activeWindow;
  windowsOverlayMock.trackGameReturn = (_win, target) => {
    tracked++;
    let canReturn = eligible;
    return restore => {
      if (restore) restoreCalls++;
      if (restore && canReturn) activeWindow = target;
      canReturn = false;
    };
  };

  const panel = new PriceWindow();
  const settings = makeSettings({ priceCheck: { poe2: { stayOpen: true } } });
  panel.show({
    game: 'poe2',
    source: game,
    text: sampleRing,
    league: 'Standard',
    settings,
    hasSession: async () => false,
    login: async () => {},
    readTiers: async () => []
  });
  const win = createdWindows.at(-1);
  await win.webContents.ipc.invoke('price-start');
  win.showInactive();
  win.focus();

  // Open renderer modal blocks focus return and keeps tracking intact.
  win.modalOpen = true;
  assert.equal(await panel.returnToGame(), undefined);
  assert.equal(restoreCalls, 0);

  // Renderer inspection error fails closed.
  win.modalOpen = false;
  win.modalThrows = true;
  assert.equal(await panel.returnToGame(), undefined);
  assert.equal(restoreCalls, 0);

  // Valid same-game return succeeds and re-arms tracking for repeated presses.
  win.modalThrows = false;
  assert.deepEqual(await panel.returnToGame(), game);
  assert.equal(restoreCalls, 1);
  assert.equal(tracked, 2);

  // Second press after user clicks back into panel also works.
  activeWindow = null;
  win.focus();
  assert.deepEqual(await panel.returnToGame(), game);
  assert.equal(restoreCalls, 2);
  assert.equal(tracked, 3);

  // Third-window intervention fails closed without re-arming.
  activeWindow = null;
  win.focus();
  eligible = false;
  const trackedBefore = tracked;
  assert.equal(panel.revisit(sampleRing, undefined, game), true);
  assert.equal(await panel.returnToGame(), undefined);
  assert.equal(tracked, trackedBefore + 1, 'failed return must not re-arm');

  // Returning via a fresh in-game Ctrl+D revisit re-arms same-game tracking.
  eligible = true;
  assert.equal(panel.revisit(sampleRing, undefined, game), true);
  assert.deepEqual(await panel.returnToGame(), game);

  // Mismatched PID from foregroundGame is rejected.
  activeWindow = null;
  win.focus();
  windowsOverlayMock.foregroundGame = () => ({ hwnd: game.hwnd, pid: 9999 });
  assert.equal(await panel.returnToGame(), undefined);

  panel.shutdown();

  // Tray-opened stay-open (no source game) never attempts game return.
  restoreCalls = 0;
  windowsOverlayMock.foregroundGame = () => null;
  panel.show({
    game: 'poe2',
    league: 'Standard',
    settings,
    hasSession: async () => false,
    login: async () => {},
    readTiers: async () => []
  });
  const trayWin = createdWindows.at(-1);
  await trayWin.webContents.ipc.invoke('price-start');
  trayWin.show();
  assert.equal(await panel.returnToGame(), undefined);
  assert.equal(restoreCalls, 0);
  panel.shutdown();
});

test('handleItemHotkey supports Ctrl+D and Ctrl+Q from focused stay-open only when safe', async () => {
  const mainSrc = readSrc('main/main.ts');
  const body = fragment(mainSrc, 'private isSameGame(', 'private async openCapturedCraft(');
  const code = ts.transpile('class App { ' + body + ' }', { target: ts.ScriptTarget.ES2022 });

  const game = { hwnd: 777n, pid: 1234 };
  let active = null;
  let overlayDialogOpen = false;
  let capturedCount = 0;
  let openedPrice = 0;
  let openedCraft = 0;
  let showedDefault = 0;
  let returnResult;

  const { App } = vm.runInNewContext(code + ';({ App })', {
    foregroundGame: () => active,
    hasOpenOverlayDialog: () => overlayDialogOpen,
    ItemCapture,
    trackGameReturn: () => () => {},
    screen: screenMock,
    clipboard: { readText: () => '', writeText() {}, availableFormats: () => ['text/plain'] },
    clipboardSequence: () => 0,
    PRICE_PREWARM_GRACE_MS: 15_000
  });

  function makeApp() {
    const app = new App();
    app.quitting = false;
    app.returningToGame = false;
    app.isOverlayVisible = false;
    app.overlayWindow = {};
    app.priceWindow = {
      open: true,
      stayOpen: true,
      focused: true,
      visible: true,
      async returnToGame() {
        if (returnResult) active = returnResult;
        return returnResult;
      },
      close() {}
    };
    app.captureItem = async () => {
      capturedCount++;
      return { text: sampleRing, cursor: { x: 10, y: 10 }, dismissMarker() {} };
    };
    app.openPrice = async () => { openedPrice++; return true; };
    app.openCapturedCraft = async () => { openedCraft++; return true; };
    app.restoreLastOverlayView = () => false;
    app.showDefaultOverlay = () => { showedDefault++; };
    app.hideTargetIndicator = () => {};
    app.finishGameReturn = () => {};
    return app;
  }

  // Native overlay dialog blocks both Ctrl+D and Ctrl+Q without returning or injecting.
  const app = makeApp();
  overlayDialogOpen = true;
  returnResult = game;
  await app.handleItemHotkey('price');
  await app.handleItemHotkey('craft');
  assert.deepEqual([capturedCount, openedPrice, openedCraft, showedDefault], [0, 0, 0, 0]);

  // Rejected returnToGame (modal, tray-open, third window) blocks both without foreign injection.
  overlayDialogOpen = false;
  active = null;
  returnResult = undefined;
  await app.handleItemHotkey('price');
  await app.handleItemHotkey('craft');
  assert.deepEqual([capturedCount, openedPrice, openedCraft, showedDefault], [0, 0, 0, 0]);

  // Validated same-game return succeeds for Ctrl+D (price) and Ctrl+Q (craft).
  active = null;
  returnResult = game;
  await app.handleItemHotkey('price');
  assert.deepEqual([capturedCount, openedPrice, openedCraft], [1, 1, 0]);

  active = null;
  returnResult = game;
  await app.handleItemHotkey('craft');
  assert.deepEqual([capturedCount, openedPrice, openedCraft], [2, 1, 1]);

  // Focus lost to different PID mid-capture prevents opening.
  active = null;
  returnResult = game;
  app.captureItem = async () => {
    capturedCount++;
    active = { hwnd: game.hwnd, pid: 9999 };
    return { text: sampleRing, cursor: { x: 10, y: 10 }, dismissMarker() {} };
  };
  await app.handleItemHotkey('price');
  active = null; // Return to the panel before trying the other shortcut.
  await app.handleItemHotkey('craft');
  assert.deepEqual([capturedCount, openedPrice, openedCraft, showedDefault], [4, 1, 1, 0]);

  // prepareItemWindows uses grace timer on blur, reuses on focus, and shuts down on quit.
  const calls = [];
  app.ensureTargetIndicatorWindow = () => calls.push('indicator');
  app.priceWindow = {
    open: false,
    prepare: () => calls.push('prepare'),
    discardPrepared: ms => calls.push(['discard', ms]),
    shutdown: () => calls.push('shutdown')
  };
  app.prepareItemWindows(false);
  app.prepareItemWindows(true);
  app.quitting = true;
  app.prepareItemWindows(true);
  assert.deepEqual(calls, [['discard', 15_000], 'indicator', 'prepare', 'shutdown']);
});

test('prewarm grace timer avoids churn on brief focus switches and cleans up on shutdown', async () => {
  createdWindows.length = 0;
  const panel = new PriceWindow();

  panel.prepare();
  assert.equal(createdWindows.length, 1);
  const first = createdWindows[0];
  assert.equal(first.isDestroyed(), false);

  // Brief focus switch away and back within grace reuses the same prepared window.
  panel.discardPrepared(80);
  await wait(25);
  assert.equal(first.isDestroyed(), false);
  panel.prepare();
  await wait(90);
  assert.equal(createdWindows.length, 1);
  assert.equal(first.isDestroyed(), false);

  // Repeated inactive ticks while away must not extend the original grace deadline.
  panel.discardPrepared(70);
  await wait(35);
  panel.discardPrepared(70);
  await wait(55);
  assert.equal(first.isDestroyed(), true);

  // shutdown() immediately cancels pending grace timer and destroys prepared window.
  panel.prepare();
  assert.equal(createdWindows.length, 2);
  const second = createdWindows[1];
  panel.discardPrepared(5_000);
  assert.equal(second.isDestroyed(), false);
  panel.shutdown();
  assert.equal(second.isDestroyed(), true);
});

test('saleReader is reused across short closes within TTL without returning stale data', async t => {
  createdWindows.length = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xile-sales-ttl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const stdFile = path.join(dir, 'poe2-Standard.json');
  const hcFile = path.join(dir, 'poe2-Hardcore.json');
  fs.writeFileSync(stdFile, JSON.stringify({ league: 'Standard', entries: [saleEntry(5)] }));
  fs.writeFileSync(hcFile, JSON.stringify({ league: 'Hardcore', entries: [saleEntry(99)] }));

  let reads = 0;
  const originalReadFile = fsPromises.readFile;
  t.mock.method(fsPromises, 'readFile', async function (file, ...rest) {
    if (file === stdFile || file === hcFile) reads++;
    return originalReadFile.call(this, file, ...rest);
  });

  const panel = new PriceWindow(90);
  const settings = makeSettings({ priceCheck: { poe2: {} } });

  async function querySales(league, fileMap = l => path.join(dir, 'poe2-' + l + '.json')) {
    panel.show({
      game: 'poe2',
      text: sampleRing,
      league,
      settings,
      historyFile: l => fileMap(l),
      hasSession: async () => false,
      login: async () => {},
      readTiers: async () => []
    });
    const win = createdWindows.at(-1);
    const ctx = await win.webContents.ipc.invoke('price-start');
    const result = await win.webContents.ipc.invoke('price-sales', {
      revision: ctx.item.revision,
      league,
      status: 'securable',
      exactBase: false,
      includeCorrupted: false,
      filters: []
    });
    panel.close(false);
    return result;
  }

  // First open reads from disk.
  const first = await querySales('Standard');
  assert.equal(first.length, 1);
  assert.equal(first[0].price.amount, 5);
  assert.equal(reads, 1);

  // Reopen within TTL with unchanged file reuses cached sales without re-reading.
  await wait(20);
  const second = await querySales('Standard');
  assert.equal(second.length, 1);
  assert.equal(second[0].price.amount, 5);
  assert.equal(reads, 1);

  // Modified file on disk is detected immediately within TTL (no stale data).
  fs.writeFileSync(stdFile, JSON.stringify({ league: 'Standard', entries: [saleEntry(12), saleEntry(15)] }));
  const third = await querySales('Standard');
  assert.equal(third.length, 2);
  assert.equal(reads, 2);

  // Switching league/file path reads fresh data for the new file.
  const hc = await querySales('Hardcore');
  assert.equal(hc.length, 1);
  assert.equal(hc[0].price.amount, 99);
  assert.equal(reads, 3);

  // Deleted file returns [] instead of stale cache.
  fs.rmSync(hcFile);
  const missing = await querySales('Hardcore');
  assert.deepEqual(missing, []);

  // Waiting past TTL evicts the cache so reopen reads again.
  const cachedStd = await querySales('Standard');
  assert.equal(cachedStd.length, 2);
  const beforeExpiryReads = reads;
  await wait(120);
  const afterExpiry = await querySales('Standard');
  assert.equal(afterExpiry.length, 2);
  assert.equal(reads, beforeExpiryReads + 1);

  // shutdown() evicts the cache immediately without waiting for TTL.
  const beforeShutdownReads = reads;
  panel.shutdown();
  const afterShutdown = await querySales('Standard');
  assert.equal(afterShutdown.length, 2);
  assert.equal(reads, beforeShutdownReads + 1);
  panel.shutdown();
});

test('default Ctrl+D avoids saved guide/custom keys and leveling-only while preserving explicit prefs and syncing Settings', () => {
  assert.equal(priceBinding(undefined, 'Ctrl+Q'), 'Ctrl+D');
  assert.equal(priceBinding(undefined, 'Ctrl+Q', { reserved: ['Ctrl + D'] }), 'Ctrl+Alt+D');
  assert.equal(priceBinding(undefined, 'Ctrl+Q', { reserved: ['CmdOrCtrl+D', 'Alt + Control + D'] }), '');
  assert.equal(priceBinding(undefined, 'Control+D', { reserved: ['Ctrl+Alt+D'] }), '');
  assert.equal(priceBinding(undefined, 'Ctrl+Q', { reserved: ['Not Set', '', 'F5'] }), 'Ctrl+D');
  assert.equal(priceBinding(undefined, 'Ctrl+Q', { levelingOnly: true }), '');

  // Explicit prefs are always preserved.
  assert.equal(priceBinding('', 'Ctrl+Q', { levelingOnly: false }), '');
  assert.equal(priceBinding('Ctrl+D', 'Ctrl+Q', { levelingOnly: true }), 'Ctrl+D');
  assert.equal(priceBinding('Ctrl+D', 'Ctrl+Q', { reserved: ['Ctrl+D'] }), 'Ctrl+D');
  assert.equal(priceBinding('Ctrl+E', 'Ctrl+Q', { levelingOnly: true, reserved: ['Ctrl+E'] }), 'Ctrl+E');

  const mainSrc = readSrc('main/main.ts');
  const guideHelper = fragment(mainSrc, 'private getSavedGuideHotkeys(', 'private registerSavedGuideHotkeys(');
  const priceMethods = fragment(mainSrc, 'private getPriceHotkey(', '// Only the tray opens');
  const code = ts.transpile('class App { ' + guideHelper + '\n' + priceMethods + ' }', { target: ts.ScriptTarget.ES2022 });

  const synced = [];
  let trays = 0;
  let discarded = 0;
  let blockedKeys = new Set();
  const { App } = vm.runInNewContext(code + ';({ App })', {
    priceBinding,
    bindingError,
    syncSettingsHotkeys: state => synced.push({ ...state })
  });

  function setupApp({ settingsData = {}, levelingOnlyMode = false, craftKey = 'Ctrl+Q' } = {}) {
    const active = new Map();
    const settingsService = makeSettings(settingsData);
    const app = new App();
    app.quitting = false;
    app.overlayVersion = 'poe2';
    app.levelingOnlyMode = levelingOnlyMode;
    app.priceReady = false;
    app.settingsService = settingsService;
    app.getHotkeyKey = () => settingsService.get('hotkey')?.key || craftKey;
    app.registerShortcuts = () => true;
    app.createAppTray = () => { trays++; };
    app.priceWindow = { discardPrepared: () => { discarded++; } };
    app.priceShortcut = new PriceShortcut({
      register(key, fn) {
        if (blockedKeys.has(key) || active.has(key)) return false;
        active.set(key, fn);
        return true;
      },
      unregister(key) { active.delete(key); }
    }, () => false, () => {}, () => true, () => () => {});
    return { app, active, settingsService };
  }

  // Leveling-only with unset priceHotkey leaves shortcut unset and saving Craft never writes priceHotkey: ''.
  {
    const { app, active, settingsService } = setupApp({ levelingOnlyMode: true });
    app.syncPriceShortcut(false);
    assert.equal(app.getPriceHotkey(), '');
    assert.equal(active.size, 0);
    assert.equal(app.saveHotkey('Ctrl+E', 'craft'), undefined);
    assert.equal(settingsService.get('priceHotkey'), undefined);
    assert.equal(synced.at(-1).priceHotkey, '');
    assert.equal(synced.at(-1).currentHotkey, 'Ctrl+E');
  }

  // Changing Craft from Ctrl+D to Ctrl+Q keeps priceHotkey unset, promotes default to Ctrl+D, and syncs Settings.
  {
    const { app, active, settingsService } = setupApp({ settingsData: { hotkey: { key: 'Ctrl+D' } } });
    app.syncPriceShortcut(false);
    assert.deepEqual([...active.keys()], ['Ctrl+Alt+D']);
    assert.equal(app.saveHotkey('Ctrl+Q', 'craft'), undefined);
    assert.equal(settingsService.get('priceHotkey'), undefined);
    assert.deepEqual([...active.keys()], ['Ctrl+D']);
    assert.deepEqual(synced.at(-1), { currentHotkey: 'Ctrl+Q', priceHotkey: 'Ctrl+D', priceReady: true });
  }

  // Adding a guide/custom hotkey on Ctrl+D moves unset Price default to Ctrl+Alt+D, or drops Ctrl+D if fallback unavailable.
  {
    const { app, active, settingsService } = setupApp();
    app.syncPriceShortcut(false);
    assert.deepEqual([...active.keys()], ['Ctrl+D']);
    settingsService.set('levelingWindowPoe2', { hotkeys: { next: 'Ctrl + D' } });
    app.syncPriceShortcut();
    assert.deepEqual([...active.keys()], ['Ctrl+Alt+D']);
    assert.deepEqual(synced.at(-1), { currentHotkey: 'Ctrl+Q', priceHotkey: 'Ctrl+Alt+D', priceReady: true });

    // If fallback Ctrl+Alt+D is unavailable when custom hotkey takes Ctrl+D, Ctrl+D must not remain bound.
    settingsService.set('levelingWindowPoe2', { hotkeys: {}, customHotkeys: [] });
    app.syncPriceShortcut();
    assert.deepEqual([...active.keys()], ['Ctrl+D']);
    blockedKeys = new Set(['Ctrl+Alt+D']);
    settingsService.set('levelingWindowPoe2', { customHotkeys: [{ hotkey: 'Control+D' }] });
    app.syncPriceShortcut();
    assert.equal(active.size, 0);
    assert.deepEqual(synced.at(-1), { currentHotkey: 'Ctrl+Q', priceHotkey: 'Ctrl+Alt+D', priceReady: false });
    blockedKeys = new Set();
  }

  // Explicit priceHotkey is preserved even when guide keys collide or levelingOnly is true.
  {
    const { app, active, settingsService } = setupApp({
      settingsData: { priceHotkey: 'Ctrl+D', levelingWindowPoe2: { hotkeys: { prev: 'Ctrl+D' } } },
      levelingOnlyMode: true
    });
    app.syncPriceShortcut();
    assert.deepEqual([...active.keys()], ['Ctrl+D']);
    assert.equal(settingsService.get('priceHotkey'), 'Ctrl+D');
    assert.deepEqual(synced.at(-1), { currentHotkey: 'Ctrl+Q', priceHotkey: 'Ctrl+D', priceReady: true });
  }

  assert.ok(trays > 0);
  assert.ok(discarded > 0);

  // Settings UI wires live sync updates for both Craft and Price displays.
  const settingsSrc = readSrc('main/ui/settingsSplash.ts');
  assert.match(settingsSrc, /export function syncSettingsHotkeys/);
  assert.match(settingsSrc, /settings-hotkeys-synced/);
});
