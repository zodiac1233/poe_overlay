// Exercise the actual renderer, bundled artwork, requests and saved Live search offline.
const { app, BrowserWindow, session, protocol } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-unique-'));
const resources = process.env.XILEHUD_TEST_RESOURCES;
if (resources) {
  Object.defineProperty(process, 'resourcesPath', { value: resources });
  Object.defineProperty(app, 'isPackaged', { value: true });
}
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => fs.rmSync(dir, { recursive: true, force: true }));

async function until(fn, what) {
  const end = Date.now() + 6000;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}

async function main() {
  const root = resources ? join(resources, 'app.asar') : join(__dirname, '..');
  const { PriceWindow } = require(join(root, 'dist/main/price/priceWindow.js'));
  const { createBundledImageResolver } = require(join(root, 'dist/main/services/imageResolver.js'));
  const requests = [], saved = [];
  const resolve = createBundledImageResolver(() => '', () => 'poe2');
  const load = session.defaultSession.fetch.bind(session.defaultSession);
  protocol.handle('local-image', request => load(resolve(decodeURIComponent(new URL(request.url).pathname))));
  for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
    client.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (_, cb) => cb({ cancel: true }));
    client.fetch = async (_, opts) => {
      assert.equal(opts.method, 'POST');
      requests.push(JSON.parse(opts.body).query);
      return Response.json({ id: 'Ab3dE5fG', total: 0, result: [] });
    };
  }
  const pw = new PriceWindow();
  const window = () => BrowserWindow.getAllWindows()[0];
  const js = code => window().webContents.executeJavaScript(code);
  const click = id => js("document.getElementById('" + id + "').click()");
  const choose = name => js("Array.from(document.querySelectorAll('#uniqueGrid button')).find(b=>b.textContent===" + JSON.stringify(name) + ").click()");
  const paste = text => js(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)});
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d })); })()`);
  const settings = new Map([['priceCheck', { poe2: { currencies: [], searchOnOpen: true } }]]);
  const text = 'Item Class: Belts\nRarity: Unique\nHeavy Belt\n--------\nItem Level: 82\n--------\nUnidentified (Tier 4)';
  pw.show({ game: 'poe2', text, settings, league: 'Standard', readTiers: async () => [],
    hasSession: async () => false, login: async () => {},
    addLive: entry => { saved.push(entry); return {ok:true, name:entry.name, duplicate:false}; }
  });
  await until(() => pw.open && window()?.isVisible(), 'Price Check');
  await until(() => js("Array.from(document.querySelectorAll('#uniqueGrid img')).filter(i=>i.naturalWidth && i.offsetWidth).length===3"), 'three local pictures');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#uniqueGrid button'), b=>b.textContent)"),
    ['Headhunter', 'Waistgate', "Zerphi's Genesis"]);
  assert.ok(await js("document.getElementById('search').disabled && document.getElementById('workbench').hidden"));
  if (process.env.UNIQUE_CAPTURE) {
    const rect = await js("(() => { const {x,y,width,height} = document.getElementById('panel').getBoundingClientRect(); return {x:Math.floor(x),y:Math.floor(y),width:Math.floor(width),height:Math.min(450,Math.floor(height))}; })()");
    fs.writeFileSync(process.env.UNIQUE_CAPTURE, (await window().webContents.capturePage(rect)).toPNG());
  }
  await wait(180);
  assert.equal(requests.length, 0, 'no search before choosing');
  await choose('Headhunter');
  await until(() => requests.length === 1, 'automatic search');
  assert.equal(requests[0].name, 'Headhunter');
  assert.equal(requests[0].filters.misc_filters?.filters.identified, undefined);
  assert.equal(requests[0].filters.misc_filters?.filters.unidentified_tier, undefined);
  assert.equal(await js("document.getElementById('unidOnly').checked"), false);
  assert.equal(await js("document.querySelector('[data-key=p-unidentified_tier]').hidden"), true);
  await until(() => js("!document.getElementById('addLive').disabled"), 'save enabled');
  await click('addLive');
  await until(() => saved.length === 1, 'saved Live search');
  assert.equal(saved[0].name, 'Headhunter');
  assert.deepEqual(saved[0].query.query, requests[0]);
  await click('unidOnly');
  await until(() => settings.get('priceCheck').poe2.uniqueUnidOnly?.Headhunter === true, 'saved per-unique override');
  assert.equal(await js("document.querySelector('[data-key=p-unidentified_tier]').hidden"), false);
  await click('changeUnique');
  await choose('Waistgate');
  assert.equal(await js("document.getElementById('unidOnly').checked"), false);
  await click('changeUnique');
  await choose('Headhunter');
  assert.equal(await js("document.getElementById('unidOnly').checked"), true);
  await until(() => requests.some(q => q.name === 'Headhunter' && q.filters.misc_filters?.filters.identified?.option === 'false'
    && q.filters.misc_filters.filters.unidentified_tier.min === 4), 'restored unidentified search with tier');
  await click('changeUnique');
  await choose('Waistgate');
  assert.equal(await js("document.getElementById('name').textContent"), 'Waistgate');
  await click('changeUnique');
  await click('anyUnique');
  assert.equal(await js("document.getElementById('name').textContent"), 'Heavy Belt');
  await paste(text.replace('Belts','Jewels').replace('Heavy Belt','Sapphire'));
  await until(() => js("document.getElementById('name').textContent === 'Voices'"), 'single known unique');
  await paste(text);
  await until(() => js("!document.getElementById('uniquePicker').hidden"), 'fresh choice');
  assert.equal(await js("document.querySelectorAll('#uniqueGrid [aria-pressed=true]').length"), 0);
  await paste('Item Class: Gloves\nRarity: Rare\nEagle Hand\nBound Cuffs\n--------\nItem Level: 82\n--------\nAdds 14(11-16) to 26(21-26) Fire damage to Attacks');
  await until(() => js("!!document.querySelector('[data-key=total-ele-attack]')"), 'combined attack filter');
  assert.equal(await js("document.querySelector('[data-key=total-ele-attack] input[type=number]').value"), '18');
  assert.ok(await js("document.getElementById('changeUnique').hidden && document.getElementById('uniquePicker').hidden"));
  pw.close();
  await until(() => !pw.open && BrowserWindow.getAllWindows().length === 0, 'first panel closed');
  const eye = 'Item Class: Jewels\nRarity: Unique\nPrismatic Jewel\n--------\nItem Level: 86\n--------\nUnidentified';
  pw.show({game: 'poe1', text: eye, settings, league: 'Standard', readTiers: async () => [],
    hasSession: async () => false, login: async () => {}});
  await until(() => pw.open && window()?.isVisible(), 'PoE 1 panel');
  await until(() => js("Array.from(document.querySelectorAll('#uniqueGrid img')).filter(i=>i.naturalWidth).length===7"), 'PoE 1 local pictures');
  await choose("Watcher's Eye");
  assert.equal(await js("document.getElementById('unidOnly').checked"), true);
  assert.equal(await js("document.querySelector('#levelFilter input[type=checkbox]').checked"), true);
  assert.equal(await js("document.querySelector('#levelFilter input[type=number]').value"), '86');
  await click('changeUnique');
  await choose('The Anima Stone');
  assert.equal(await js("document.getElementById('unidOnly').checked"), false);
  assert.equal(await js("document.querySelector('#levelFilter input[type=checkbox]').checked"), false);
  console.log('PASS unidentified art, selection, per-game defaults, automatic query, saved Live search, re-paste and elemental filter');
}
app.whenReady().then(main).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
