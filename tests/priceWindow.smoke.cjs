// Run in Electron with a display. No game, clipboard access, account or network required.
const { app, BrowserWindow, screen, session, shell } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const temp = mkdtempSync(join(tmpdir(), 'xilehud-price-test-'));
const resources = process.env.XILEHUD_TEST_RESOURCES;
if (resources) {
  Object.defineProperty(process, 'resourcesPath', { value: resources });
  Object.defineProperty(app, 'isPackaged', { value: true });
}
app.setPath('userData', temp);
app.on('window-all-closed', () => {}); // Reopen several times in the same process.
app.on('quit', () => {
  try { rmSync(temp, { recursive: true, force: true }); } catch { /* Chromium may still hold the profile. */ }
});

const bow = `Item Class: Bows
Rarity: Rare
Dusk Flight
Gemini Bow
--------
Physical Damage: 140-260 (augmented)
Attacks per Second: 1.40
--------
Sockets: S S S
--------
Item Level: 83
--------
{ Suffix Modifier "of the Hunt" (Tier: 1) }
+4(4-4) to Level of all Projectile Skills
--------
Note: ~price 100 divine`;
const ring = `Item Class: Rings
Rarity: Rare
Flame Knot
Iron Ring
--------
Requirements:
Level: 43
--------
Item Level: 75
--------
+30 to maximum Life
+10% to Fire Resistance`;

async function until(test, description) {
  const end = Date.now() + 6000;
  do {
    if (await test()) return;
    await wait(20);
  } while (Date.now() < end);
  throw Error('Timed out waiting for ' + description);
}

async function main() {
  const root = resources ? join(process.resourcesPath, 'app.asar') : join(__dirname, '..');
  const { PriceWindow, priceTarget } = require(join(root, 'dist/main/price/priceWindow.js'));
  // The game can occupy a different monitor or extend behind the taskbar.
  const gameRect = { x: -2560, y: -160, width: 2560, height: 1600 };
  const view = { ...gameRect, height: 1536 };
  const pick = priceTarget({ x: -800, y: 32 }, gameRect, view);
  assert.equal(pick.edge, 'right');
  assert.equal(pick.x, 1760);
  assert.equal(pick.y, 192);
  assert.equal(pick.panelWidth, 986);
  assert.equal(priceTarget({ x: -2500, y: 0 }, gameRect, view).edge, 'left');
  assert.equal(priceTarget({ x: 1, y: 0 }, gameRect, view), undefined);
  assert.equal(priceTarget({ x: -2500, y: 1400 }, gameRect, view), undefined);
  // Both hotkeys use this one click-through marker, independent of the panel.
  const markerStyle = `(() => {
    const marker = document.getElementById('item-marker');
    return Array.from(marker.children, ring => {
      const css = getComputedStyle(ring);
      return [css.width, css.border, css.boxShadow, css.backgroundImage, css.animationName, css.animationDuration];
    });
  })()`;
  const lookup = new BrowserWindow({ width: 160, height: 160, show: false, frame: false });
  await lookup.loadFile(join(root, 'dist/renderer/src/renderer/itemMarker.html'));
  await lookup.webContents.executeJavaScript("document.getElementById('item-marker').hidden = false");
  const lookupStyle = await lookup.webContents.executeJavaScript(markerStyle);
  await lookup.webContents.executeJavaScript("document.querySelector('#item-marker').style.cssText='left:63px;top:88px'");
  assert.deepEqual(await lookup.webContents.executeJavaScript(`(() => {
    const m = document.querySelector('#item-marker'), r = m.getBoundingClientRect();
    return [r.width,r.x + r.width/2,r.y + r.height/2,getComputedStyle(m).pointerEvents];
  })()`), [34,63,88,'none']);
  lookup.showInactive();
  await until(() => lookup.webContents.executeJavaScript(`(() => {
    const anchor = document.getElementById('item-marker');
    return !anchor.getAnimations({subtree:true}).length && getComputedStyle(anchor.firstElementChild).opacity === '0' &&
      getComputedStyle(anchor.lastElementChild).opacity === '0.92';
  })()`), 'pulse fades and the selected item stays marked');
  lookup.destroy();
  assert.equal(lookupStyle.length, 2);
  assert.equal(lookupStyle[0].at(-1), '0.36s');
  const requests = [];
  let loggedIn = false;
  let rejectLogin = false;
  let attempts = 0;
  for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
    client.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => {
      attempts++;
      done({ cancel: true });
    });
    client.fetch = async (url, options) => {
      requests.push({ url, options, signed: client === session.defaultSession, at: Date.now() });
      if (rejectLogin) return Response.json({}, { status: 401 });
      return Response.json(options.method === 'POST' ? { id: 'test-id', total: 1, result: ['offer'] } : {
        result: [{
          item: { name: 'Comparable', typeLine: 'Gemini Bow', explicitMods: ['+4 to Level of all Projectile Skills'] },
          listing: { price: { amount: 4, currency: 'divine' }, account: { name: 'Example' } }
        }]
      });
    };
  }
  let opened;
  shell.openExternal = async url => { opened = url; };
  const settings = new Map();
  const listeners = ['display-metrics-changed', 'display-removed'].map(event => [event, screen.listenerCount(event)]);
  const panel = new PriceWindow();
  const active = () => BrowserWindow.getAllWindows();
  const js = code => active()[0].webContents.executeJavaScript(code);
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const closed = () => until(() => !panel.open && active().length === 0, 'window destruction');
  // Destroying the renderer can interrupt the reply to executeJavaScript.
  // The window's disappearance is the acknowledgement for these actions.
  const closeWith = async action => {
    void js(action).catch(() => {});
    await closed();
  };
  const bounds = screen.getPrimaryDisplay().bounds;
  const stash = { x: bounds.x + Math.round(bounds.width * .12), y: bounds.y + Math.round(bounds.height * .4) };
  const inventory = { ...stash, x: bounds.x + Math.round(bounds.width * .88) };
  async function assertPlacement(point, selector = '#panel', flush = true) {
    // The window manager may apply the initial 1px clamp after show().
    // Wait for the controller's bounded placement correction before measuring.
    await wait(130);
    await until(async () => {
      const frame = active()[0].getContentBounds();
      return frame.width === bounds.width && frame.height === bounds.height &&
        await js('innerHeight === ' + frame.height + ' && innerWidth === ' + frame.width);
    }, 'viewport resize');
    const frame = await js(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
    const win = active()[0].getContentBounds();
    assert.equal(await js("document.querySelectorAll('#item-marker').length"), 0, 'no duplicate pulse in Price Check');
    assert.ok(frame.width > 0 && frame.left >= 0 && frame.right <= win.width + 1, selector);
    if (win.height >= 680 && selector === '#panel') {
      assert.equal(frame.height, win.height);
      assert.equal(frame.top, 0);
      assert.equal(await js("getComputedStyle(document.querySelector('#panel')).borderRadius"),'0px');
      assert.notEqual(await js("getComputedStyle(document.body).backgroundColor"),'rgba(0, 0, 0, 0)');
      assert.ok(await js(`(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        return box('#rows').height > 80 && box('#results').height > 80
          && box('#rows').bottom <= box('#results').top
          && box('#results').bottom <= box('footer').top + 1
          && box('footer').bottom <= innerHeight;
      })()`), 'both lists visible with offers below the filters');
    }
    const reserve = Math.min(bounds.height * 986 / 1600, bounds.width / 2);
    if (flush && selector === '#panel') assert.ok(Math.abs((point === stash ? frame.left : win.width - frame.right) - reserve) < 1);
    if (point === stash) assert.ok(win.x + frame.left >= bounds.x + reserve, 'stash covered by ' + selector);
    else assert.ok(win.x + frame.right <= bounds.x + bounds.width - reserve, 'inventory covered by ' + selector);
  }
  let releaseRates;
  const pendingRates = new Promise(resolve => { releaseRates = resolve; });
  const prices = { async read(_game, _league, query) {
    await pendingRates;
    return { prices: Object.fromEntries(query.map(([id, [hour]]) => [id, { [hour]: 0.01 }])) };
  } };
  async function show(game, text, cursor, source) {
    assert.equal(active().length, 0);
    panel.show({ game, text, cursor, source, league: 'Standard', settings, prices,
      capture: source && {signal:new AbortController().signal, released:Promise.resolve(true)},
      historyFile: league => join(temp,game+'-'+league), readTiers: async () => [],
      hasSession: async () => loggedIn, login: async () => {} });
    await until(() => panel.open && active()[0].isVisible(), 'visible panel');
    if (source && !panel.stayOpen) await until(() => panel.focused, 'price shortcuts enabled after key release');
    assert.equal(active().length, 1);
    assert.equal(await js('typeof window.require'), 'undefined');
  }

  // A game-triggered miss must not raise a paste window, even if the
  // game is still foreground and would normally allow the panel to open.
  const windows = require(join(root, 'dist/main/ui/windowsOverlay.js'));
  const source = { hwnd: 123n, pid: 42 };
  const foreground = windows.foregroundGame;
  windows.foregroundGame = () => source;
  let shown = 0, focused = 0, sessions = 0;
  const watch = (_, win) => {
    win.on('show', () => shown++);
    win.on('focus', () => focused++);
  };
  app.on('browser-window-created', watch);
  for (const game of ['poe1','poe2']) {
    const options = { game, source, cursor: stash, league: 'Standard', settings, prices,
      readTiers: async () => [], hasSession: async () => { sessions++; return false; }, login: async () => {} };
    const before = sessions;
    for (const text of [undefined, '', '  ']) {
      panel.show({ ...options, text });
      assert.equal(active().length, 0);
      assert.equal(sessions, before, 'empty hotkey must skip login lookup');
    }
    panel.show({ ...options, text: 'Item Class: Boots\nRarity: Rare\n' });
    await closed();
    assert.deepEqual([shown,focused,requests.length], [0,0,0]);
  }
  // Prepare a blank page and discard it on a foreground change. Nothing
  // should be shown or requested until the common hotkey delivers an item.
  panel.prepare();
  panel.prepare();
  assert.equal(active().length, 1);
  await until(() => !active()[0].webContents.isLoading(), 'idle renderer');
  assert.equal(panel.open, false);
  panel.discardPrepared();
  await closed();
  panel.prepare();
  const prepared = active()[0];
  await until(() => !prepared.webContents.isLoading(), 'preloaded price page');
  assert.deepEqual([shown,focused,requests.length], [0,0,0]);
  let release, dismissed = 0;
  const capture = new AbortController();
  capture.released = new Promise(resolve => { release = resolve; });
  panel.show({game:'poe2',source,text:bow,cursor:stash,settings,league:'Standard',capture,
    dismissMarker:()=>dismissed++,readTiers:async()=>[],hasSession:async()=>false,login:async()=>{}});
  await until(() => panel.visible, 'passive first paint before key release');
  assert.equal(active()[0], prepared);
  assert.equal(await js("document.querySelector('#name').textContent"),'Dusk Flight');
  assert.equal(focused,0);
  windows.foregroundGame = () => null;
  release(true);
  await closed();
  assert.equal(dismissed,1);
  assert.equal(focused,0, 'no focus theft on Alt+Tab');
  windows.foregroundGame = () => source;
  app.removeListener('browser-window-created', watch);
  await show('poe2', bow, stash, source);
  windows.foregroundGame = foreground;
  const rowHeight = () => js("document.querySelector('#signInRow').offsetHeight");
  assert.ok(await rowHeight() > 0);
  await assertPlacement(stash);
  await click('#preferences');
  await assertPlacement(stash, '#settings');
  const info = await js("document.querySelector('#viewportInfo').innerText");
  assert.match(info, /Display \d+ × \d+ px · \d+% scale/);
  assert.match(info, /Overlay \d+ × \d+ px/);
  // Reproduce a work-area clamp while the modal backdrop is visible.
  const clipped = Math.ceil(62 / screen.getPrimaryDisplay().scaleFactor);
  active()[0].setContentBounds({ ...bounds, height: bounds.height - clipped });
  await until(() => active()[0].getContentBounds().height < bounds.height - 10, 'test taskbar clamp');
  screen.emit('display-metrics-changed', {}, screen.getPrimaryDisplay(), ['workArea']);
  await until(async () => {
    const actual = active()[0].getContentBounds();
    return Math.abs(actual.height - bounds.height) <= 2 && Math.abs(actual.y - bounds.y) <= 1 &&
      Math.abs(await js('innerHeight') - bounds.height) <= 2;
  }, 'settings backdrop restored to full height');
  await assertPlacement(stash, '#settings');
  await click('#cancelPrefs');
  assert.equal(await js("document.querySelectorAll('.conditions li').length"), 3);
  assert.equal(await js("document.querySelector('.tier').textContent"), 'S1');
  await click('.conditions li button');
  assert.equal(await js("document.activeElement.value"), '302');
  await js("document.activeElement.dispatchEvent(new WheelEvent('wheel',{deltaX:-1,shiftKey:true}))");
  assert.equal(await js('document.activeElement.value'), '312');
  await js("document.activeElement.dispatchEvent(new MouseEvent('contextmenu'))");
  assert.equal(await js("document.querySelectorAll('.row.on').length"), 2);
  await click('.remove-filter');
  assert.equal(await js("document.querySelectorAll('.row.on').length"), 1);
  await click('#pick');
  assert.equal(await js("document.querySelectorAll('.row.on').length"), 3);
  assert.equal(requests.length, 0);
  await js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await until(() => js("document.querySelector('.offer')?.textContent.includes('4 Divine')"), 'a priced offer');
  await js("document.querySelector('.offer summary').dispatchEvent(new MouseEvent('mouseenter'))");
  assert.equal(await js("document.querySelector('#tooltip').hidden"), false);
  releaseRates();
  await until(() => js("document.querySelector('.offer .equivalents')?.textContent.includes('400 C')"), 'local conversion');
  assert.equal(await js("document.querySelector('#tooltip').hidden"), false, 'rate arrival must preserve the hovered item');
  assert.match(await js("document.querySelector('#tooltip').textContent"), /400 C/);
  await assertPlacement(stash, '#tooltip');
  if (active()[0].getContentBounds().height >= 680) {
    assert.ok(await js("document.querySelector('#tooltip').getBoundingClientRect().bottom <= document.querySelector('.offer summary').getBoundingClientRect().top"),
      'hovering a listing should leave its price visible');
  }
  await assertPlacement(stash);
  await click('.offer summary');
  assert.equal(await js("document.querySelector('.offer').open"), true);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].signed, false);
  const filters = JSON.parse(requests[0].options.body).query.filters;
  assert.equal(filters.trade_filters.filters.price, undefined, 'default search accepts every asking currency');
  const props = filters.equipment_filters.filters;
  assert.equal(props.dps.min, 302);
  assert.equal(props.pdps, undefined, 'base damage alone must not activate a physical filter');
  assert.doesNotMatch(requests[0].options.body, /Dusk Flight|~price/);
  // The mock has no budget headers. Let the short unconfirmed-request
  // guard expire before clicking the same selection again.
  await until(() => js("!document.querySelector('#search').disabled"), 'search enabled');
  await click('#search');
  await until(() => js("document.querySelector('#resultInfo').textContent.includes('Cached')"), 'cache hit');
  assert.equal(requests.length, 2);
  await closeWith("document.querySelector('#open').click()");
  assert.equal(opened, 'https://pathofexile2.com/trade/search/poe2/Standard/test-id');

  await show('poe1', ring, inventory);
  await assertPlacement(inventory);
  const cap = '.row[data-key="p-lvl"]';
  assert.equal(await js(`document.querySelector('${cap} input[type=checkbox]').checked`), false);
  assert.equal(await js(`document.querySelector('${cap} input[type=number]').value`), '43');
  await click(cap + ' input[type=checkbox]');
  assert.match(await js("document.querySelector('.conditions').textContent"), /Max required level≤ 43/);
  await js(`document.querySelector('${cap} input[type=number]').dispatchEvent(new WheelEvent('wheel', {deltaY:1}))`);
  assert.match(await js("document.querySelector('.conditions').textContent"), /Max required level≤ 42/);
  await click('#switch');
  await assertPlacement(inventory, '#panel', false);
  await click('#signed');
  assert.ok(await rowHeight() > 0, 'checking the preference does not mean login succeeded');
  await closeWith("document.querySelector('#close').click()");
  await show('poe1');
  assert.ok(await js("!document.body.dataset.source"));
  assert.equal(settings.get('priceCheck').poe1.target, undefined);
  assert.equal(settings.get('priceCheck').poe1.viewport, undefined);
  assert.ok(await js("document.querySelector('#signed').checked"));
  assert.ok(await js("document.querySelector('#workbench').hidden"));
  active()[0].webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await closed();
  await show('poe2', bow, inventory);
  assert.equal(await js("document.querySelector('#signed').checked"), false);
  await assertPlacement(inventory);
  await js(`(() => {
    const data = new DataTransfer();
    data.setData('text/plain', ${JSON.stringify(ring)});
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  })()`);
  await until(() => js("document.querySelector('#name').textContent === 'Flame Knot'"), 'replacement item');
  screen.emit('display-metrics-changed', {}, screen.getPrimaryDisplay(), ['workArea']);
  await wait(125);
  assert.ok(await js("!document.body.dataset.source"));
  active()[0].emit('blur');
  await closed();
  await show('poe2', 'invalid item', stash);
  assert.ok(await js("document.querySelector('#workbench').hidden"));
  assert.ok(await js("!document.body.dataset.source"));
  await closeWith("document.body.dispatchEvent(new MouseEvent('mousedown',{button:0,bubbles:true}))");
  assert.equal(requests.length, 2);
  loggedIn = true;
  await show('poe2', bow, inventory);
  assert.equal(await rowHeight(), 0, 'existing login hides the whole prompt even in guest mode');
  assert.equal(await js("document.querySelector('#signed').checked"), false);
  await click('#preferences');
  await click('#useLogin');
  await click('#cancelPrefs');
  assert.equal(await js("document.querySelector('#signed').checked"), false);
  await click('#mode');
  assert.equal(await js("document.querySelector('#useLogin').checked"), false);
  await click('#useLogin');
  await click('#savePrefs');
  assert.equal(await js("document.querySelector('#signed').checked"), true);
  assert.equal(await rowHeight(), 0);
  await closeWith("window.priceCheck.close()");
  assert.equal(settings.get('priceCheck').poe2.signedInMode, true);
  assert.equal(settings.get('priceCheck').poe2.loggedIn, undefined);
  await show('poe1', ring, stash);
  assert.equal(await rowHeight(), 0);
  assert.doesNotMatch(await js("document.querySelector('#help').textContent"), /sign in|sign-in/i);
  rejectLogin = true;
  // The request budget survives closing and reopening the panel.
  await wait(Math.max(0, requests.at(-1).at + 1500 - Date.now()));
  await click('#search');
  await until(async () => (await rowHeight()) > 0, 'sign-in prompt after rejected session');
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).signed, true);
  await closeWith("window.priceCheck.close()");
  loggedIn = false;
  await show('poe2', bow, inventory);
  assert.ok(await rowHeight() > 0, 'sign-out restores prompt despite saved login preference');
  await closeWith("document.querySelector('#login').click()");
  assert.equal(attempts, 0);
  // Repeat the public search, with local sales available this time.
  rejectLogin = false;
  await wait(Math.max(0, requests.at(-1).at + 1550 - Date.now()));
  writeFileSync(join(temp,'poe2-Standard'), JSON.stringify({league:'Standard',entries:[{
    time: Date.now() - 86400000, price:{amount:3,currency:'divine'},
    item:{name:'Tempest Reach',baseType:'Gemini Bow',ilvl:84,frameType:2,sockets:[{},{},{}],
      properties:[{name:'Physical Damage',values:[['150-280',0]]},{name:'Attacks per Second',values:[['1.45',0]]}],
      explicitMods:['+4 to Level of all Projectile Skills','12% increased Attack Speed']}
  }]}));
  await show('poe2',bow,inventory);
  const priceWin = active()[0];
  const panelFits = async () => {
    const win = active()[0].getContentBounds();
    const box = await js("document.querySelector('#panel').getBoundingClientRect().toJSON()");
    return win.width < bounds.width && box.x === 0 && box.y === 0 &&
      Math.abs(win.width - box.width) <= 1 && Math.abs(win.height - box.height) <= 1;
  };
  const pinned = () => js("document.querySelector('#pin').getAttribute('aria-pressed') === 'true'");
  assert.equal(await pinned(),false);
  const togglePin = async () => {
    const sizes = await js(`(() => {
      const box = () => document.querySelector('#panel').getBoundingClientRect().width;
      const before = box();
      document.querySelector('#pin').click();
      return [before, box()];
    })()`);
    assert.ok(Math.abs(sizes[0] - sizes[1]) < 1, 'keep the current panel width until the native resize: ' + sizes);
  };
  await togglePin();
  assert.ok(await pinned());
  await click('#signed');
  await until(()=>panel.stayOpen,'saved Stay open');
  await until(panelFits,'native window fits visible panel');
  await click('#preferences');
  assert.ok(await js("document.querySelector('#stayOpen').checked"));
  assert.ok(await panelFits(), 'settings do not block the rest of the game');
  await click('#cancelPrefs');
  assert.ok(await panelFits());
  await click('#search');
  await until(()=>js("!document.querySelector('#sales').hidden"),'matching sale');
  assert.equal(await js("document.querySelector('#sales').open"),false);
  await click('#sales > summary');
  await until(()=>js("!!document.querySelector('#sales .offer.sale')"),'sale card');
  await until(()=>settings.get('priceCheck').poe2.salesExpanded,'saved expansion');
  assert.match(await js("getComputedStyle(document.querySelector('.sale .listing-title'),'::after').content"), /[+]/);
  await js("document.querySelector('.sale summary').dispatchEvent(new MouseEvent('mouseenter'))");
  assert.match(await js("document.querySelector('#tooltip').textContent"),/Sold for 3 Divine/);
  await click('.sale summary');
  assert.match(await js("document.querySelector('.sale .stat-table').textContent"),/Sold/);
  await until(()=>js("!!document.querySelector('#marketResults .listing')"),'separate public listing');
  assert.match(await js("document.querySelector('#resultInfo').textContent"), /1 of 1/);
  if (process.env.PRICE_CAPTURE) {
    await click('.sale summary');
    await wait(180);
    const rect = await js("document.querySelector('#panel').getBoundingClientRect().toJSON()");
    const image = await active()[0].webContents.capturePage(Object.fromEntries(['x','y','width','height'].map(k=>[k,Math.round(rect[k])])));
    writeFileSync(join(process.env.PRICE_CAPTURE,'personal-sales.png'),image.toPNG());
  }
  await js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.body.dispatchEvent(new MouseEvent('mousedown',{button:0,bubbles:true}))");
  active()[0].emit('blur');
  await wait(70);
  assert.ok(panel.visible);
  panel.revisit(ring);
  await until(()=>js("document.querySelector('#name').textContent === 'Flame Knot'"),'next hotkey in same window');
  assert.ok(await js("document.querySelector('#sales').hidden"));
  panel.revisit('Item Class: Stackable Currency\nRarity: Currency\nOrb of Chance\n--------\nStack Size: 1/20');
  await until(async () => priceWin.getContentBounds().height < bounds.height && await panelFits(), 'compact currency window');
  panel.revisit(bow);
  await until(async () => priceWin.getContentBounds().height === bounds.height && await panelFits(), 'restore panel after currency');
  await closeWith("document.querySelector('#close').click()");
  windows.foregroundGame = () => source;
  await show('poe2',bow,inventory,source);
  await wait(150);
  assert.ok(panel.stayOpen);
  assert.ok(await pinned(), 'saved pin is active on reopen');
  assert.equal(panel.focused,false,'pinned hotkey keeps focus with the game');
  windows.foregroundGame = foreground;
  await click('#search');
  await until(()=>js("!document.querySelector('#sales').hidden && document.querySelector('#sales').open"),'restored expansion');
  await click('#sales > summary');
  await until(()=>settings.get('priceCheck').poe2.salesExpanded===false,'remember collapse');
  await click('#preferences');
  await click('#stayOpen');
  await click('#savePrefs');
  await until(()=>!panel.stayOpen && active()[0].getContentBounds().width === bounds.width,'disabled Stay open');
  await until(()=>js("innerWidth === " + bounds.width + " && !document.body.classList.contains('panel-window')"),'full viewport after settings');
  assert.equal(await pinned(),false,'settings also update the pin');
  await togglePin();
  await until(panelFits,'pinned from header');
  await togglePin();
  await until(()=>!panel.stayOpen,'unpinned from header');
  await assertPlacement(inventory, '#panel');
  active()[0].emit('blur');
  await closed();
  for (const [event, count] of listeners) assert.equal(screen.listenerCount(event), count, event);
  console.log('PASS: silent hotkey misses, retry, tray paste, login and teardown, saved sales, Stay open, no network traffic.');
}

app.whenReady().then(main).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
