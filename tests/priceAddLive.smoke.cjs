// Offline smoke test: Price Check's Add to Live saves the same search Open on
// Trade would open, with one search request and no listing fetch.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-add-live-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

const bow = `Item Class: Bows
Rarity: Rare
Dusk Flight
Warmonger Bow
--------
Item Level: 83
--------
{ Suffix Modifier "of the Sniper" (Tier: 1) }
+4(4-4) to Level of all Projectile Skills
{ Prefix Modifier "Vicious" (Tier: 5) }
100(95-109)% increased Physical Damage`;

async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}

app.whenReady().then(async () => {
  try {
    const { PriceWindow } = require(join(__dirname, '..', 'dist/main/price/priceWindow.js'));
    const calls = [];
    let searchId = 'Ab3dE5fG';
    for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
      client.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
      client.fetch = async (url, opts) => {
        calls.push({ url, method: opts.method, body: opts.body && JSON.parse(opts.body) });
        if (opts.method === 'POST') return Response.json({ id: searchId, total: 1, result: ['item0'] });
        return Response.json({ result: [] });
      };
    }
    const saved = [];
    const settings = new Map([['priceCheck', { poe2: { currencies: [] } }]]);
    const pw = new PriceWindow();
    pw.show({
      game: 'poe2', text: bow, settings, league: 'Standard', readTiers: async () => [], hasSession: async () => false, login: async () => {},
      addLive: entry => {
        const duplicate = saved.some(s => s.searchId === entry.searchId);
        if (!duplicate) saved.push(entry);
        return { ok: true, name: entry.name, duplicate };
      }
    });
    await until(() => pw.open && BrowserWindow.getAllWindows()[0]?.isVisible(), 'panel shown');
    const js = code => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code);
    await until(() => js("document.querySelectorAll('.row').length > 0 && !document.getElementById('addLive').disabled"), 'Add to Live ready');
    assert.equal(await js("document.getElementById('addLiveText').textContent"), 'Add to Live');

    // Footer buttons must not shift horizontally when Search/Add labels or timers change.
    const rects = () => js("(['addLive','open','search']).map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.x), Math.round(r.width)]; })");
    const beforeRects = await rects();
    await js("document.getElementById('searchText').textContent = 'Searching'");
    assert.deepEqual(await rects(), beforeRects, 'Searching does not shift footer buttons');
    await js("document.getElementById('searchText').textContent = 'Wait 60s'");
    assert.deepEqual(await rects(), beforeRects, 'Wait countdown does not shift footer buttons');
    await js("document.getElementById('searchText').textContent = 'Search'");
    await js("document.getElementById('addLiveText').textContent = 'Already in Live'");
    assert.deepEqual(await rects(), beforeRects, 'Already in Live does not shift footer buttons');
    await js("document.getElementById('addLiveText').textContent = 'Add to Live'");

    await js("document.getElementById('addLive').click()");
    await until(() => js("document.getElementById('addLiveText').textContent === 'Added to Live'"), 'added');
    if (process.env.ADD_LIVE_SHOT) fs.writeFileSync(process.env.ADD_LIVE_SHOT, (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG());
    assert.equal(saved.length, 1);
    assert.deepEqual(calls.map(c => c.method), ['POST'], 'one search, no fetch');
    assert.equal(saved[0].game, 'poe2');
    assert.equal(saved[0].league, 'Standard');
    assert.equal(saved[0].searchId, 'Ab3dE5fG');
    assert.deepEqual(saved[0].query, calls[0].body, 'the saved query is the one sent');
    assert.match(saved[0].name, /^Bows/);
    assert.match(await js("document.getElementById('addLive').title"), /Saved as "Bows/);

    // A second click finds it already saved.
    await until(() => js("!document.getElementById('addLive').disabled"), 'enabled again');
    await js("document.getElementById('addLive').click()");
    await until(() => js("document.getElementById('addLiveText').textContent === 'Already in Live'"), 'duplicate');
    assert.equal(saved.length, 1);

    // A search id that cannot be watched live is refused with a message.
    searchId = 'abc/123+x';
    await js("document.querySelector('.row input[type=checkbox]').click()");
    await until(() => js("!document.getElementById('addLive').disabled"), 'enabled after edit');
    await wait(1700); // Price Check's short guard between Trade requests
    await js("document.getElementById('addLive').click()");
    await until(() => js("document.getElementById('results').textContent.includes('Could not add to Live')"), 'error shown');
    assert.match(await js("document.getElementById('results').textContent"), /cannot be watched live/);
    assert.equal(saved.length, 1);
    console.log('price add to live smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('price add to live smoke: FAIL', error);
    app.exit(1);
  }
});
