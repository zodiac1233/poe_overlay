// Offline smoke test: the Travel button on Price Check listings. Trade is
// faked; nothing leaves the computer.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-price-travel-'));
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

async function until(fn, what, timeout = 8000) {
  const end = Date.now() + timeout;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}
const listing = (id, amount, token) => ({
  id, item: { name: 'Bow ' + id, baseType: 'Warmonger Bow', typeLine: 'Warmonger Bow', rarity: 'Rare', ilvl: 80, explicitMods: ['+4 to Level of all Projectile Skills'] },
  listing: { indexed: new Date(Date.now() - 3e5).toISOString(), account: { name: 'Seller' + id }, price: { amount, currency: 'divine' }, ...(token && { hideout_token: token }) }
});

app.whenReady().then(async () => {
  try {
    const { PriceWindow } = require(join(__dirname, '..', 'dist/main/price/priceWindow.js'));
    const { LiveFeature } = require(join(__dirname, '..', 'dist/main/live/liveFeature.js'));
    const travels = [];
    let reply = { success: true };
    for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
      client.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
      client.fetch = async (url, opts) => {
        if (url.endsWith('/whisper')) { travels.push({ url, body: opts.body, referer: opts.headers.Referer }); return Response.json(reply); }
        if (opts.method === 'POST') return Response.json({ id: 'Ab3dE5fG', total: 3, result: ['a1', 'b2', 'c3'] });
        // A guest who somehow got tokens must still not be offered Travel.
        return Response.json({ result: [listing('a1', 1, 'SECRET-A'), listing('b2', 2, 'SECRET-B'), listing('c3', 3)] });
      };
    }
    const pw = new PriceWindow();
    const live = new LiveFeature({
      store: { get: () => [], set() {} }, cardStore: { get: () => ({}), set() {} }, openLive() {},
      game: () => 'poe2', overlay: () => null, onTravelState: (id, state) => pw.travelState(id, state)
    });
    const js = code => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code);
    async function open(signedInMode, loggedIn = signedInMode) {
      const settings = new Map([['priceCheck', { poe2: { currencies: [], signedInMode } }]]);
      pw.show({
        game: 'poe2', text: bow, settings, league: 'Standard', readTiers: async () => [], hasSession: async () => loggedIn, login: async () => {},
        travel: (id, confirm, offer) => live.travelClick(id, confirm, offer)
      });
      await until(() => pw.open && BrowserWindow.getAllWindows()[0]?.isVisible(), 'panel shown');
      await until(() => js("document.querySelectorAll('.row').length > 0 && !document.getElementById('search').disabled"), 'search ready');
      await js("document.getElementById('search').click()");
      await until(() => js("document.querySelectorAll('.offer').length === 3"), 'listings');
    }
    const shot = async name => { if (process.env.TRAVEL_SHOTS) { await wait(150); fs.writeFileSync(join(process.env.TRAVEL_SHOTS, name + '.png'), (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG()); } };

    await open(false);
    assert.equal(await js("document.querySelectorAll('.travel').length"), 0, 'guest searches offer no Travel');
    assert.match(await js("document.querySelector('.trade-note').textContent"), /Sign in below to Travel/);
    pw.close();
    await until(() => !pw.open, 'guest panel closed');
    await wait(1700); // Price Check's short guard between Trade requests

    await open(true);
    assert.equal(await js("document.querySelectorAll('.travel').length"), 2, 'only listings with Travel have the button');
    assert.doesNotMatch(await js("document.documentElement.outerHTML"), /SECRET/, 'the token stays in main');
    assert.doesNotMatch(await js("document.querySelector('.trade-note').textContent"), /Travel/);
    await wait(400); // clicks right after the page moves are ignored
    await shot('idle');

    // A real mouse double-click on the first listing's button.
    const spot = await js("(() => { const r = document.querySelector('.travel').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()");
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...spot, button: 'left', clickCount });
    await until(() => js("document.querySelector('.travel').textContent === 'Travel sent'"), 'Travel sent');
    await wait(200);
    assert.deepEqual(travels, [{ url: 'https://www.pathofexile.com/api/trade2/whisper', body: '{"token":"SECRET-A"}', referer: 'https://www.pathofexile.com/trade2/search/poe2/Standard/Ab3dE5fG' }]);
    assert.equal(await js("document.querySelector('.offer').open"), false, 'Travel does not open the details');
    await js("document.querySelector('.offer summary .listing-title').click()");
    assert.equal(await js("document.querySelector('.offer').open"), true, 'the rest of the row still does');
    assert.equal(travels.length, 1);
    await js("document.querySelector('.offer').open = false");

    // A refusal is shown on its own listing.
    reply = { error: { message: 'Item no longer available' } };
    await js("document.querySelectorAll('.travel')[1].click()");
    await until(() => js("document.querySelectorAll('.offer')[1].textContent.includes('Item no longer available')"), 'refusal shown');
    assert.equal(await js("document.querySelectorAll('.travel')[1].textContent"), 'Travel');
    assert.equal(travels.length, 2);
    await shot('sent-and-refused');
    // Short screens put the listings beside the filters.
    wc.setZoomFactor(1.65);
    await js("document.getElementById('panel').style.width = '780px'");
    await wait(300);
    await shot('short');
    assert.ok(await js("[...document.querySelectorAll('.offer')].every(o => o.scrollWidth <= o.clientWidth + 1)"), 'no overflow on a short screen');
    await js("document.getElementById('panel').style.width = ''");
    wc.setZoomFactor(1);
    assert.ok(await js("[...document.querySelectorAll('.offer')].every(o => o.scrollWidth <= o.clientWidth + 1)"), 'no overflow');

    await until(() => js("document.querySelector('.travel').textContent === 'Travel again'"), 'Travel again');
    reply = { success: true };
    await js("document.querySelector('.travel').click()");
    await until(() => travels.length === 3, 'second trip');
    live.shutdown();
    console.log('price travel smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('price travel smoke: FAIL', error);
    app.exit(1);
  }
});
