// Offline smoke test for related items in the exchange panel, in both games.
// Rates are fixed. RELATED_RATES can name a folder with a saved price cache for screenshots.
const { app, BrowserWindow, protocol, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const resources = process.argv.find(a => a.startsWith('--packaged='))?.slice(11);
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-related-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
async function until(fn, what, timeout = 8000) {
  const end = Date.now() + timeout;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}
const copy = (name, count = 3, cls = 'Stackable Currency') => `Item Class: ${cls}\nRarity: Currency\n${name}\n--------\nStack Size: ${count}/10`;

async function main() {
  const root = resources ? join(resources, 'app.asar') : join(__dirname, '..');
  const { PriceWindow } = require(join(root, 'dist/main/price/priceWindow.js'));
  const { createBundledImageResolver } = require(join(root, 'dist/main/services/imageResolver.js'));
  const { HOUR_MS } = require(join(root, 'dist/shared/historyPrices.js'));
  const hour = Math.floor(Date.now() / HOUR_MS) - 1;
  // Divine per unit.
  const fixed = {
    poe2: { exalted: 0.0025, chaos: 0.04, 'diluted-liquid-greed': 0.0075, 'liquid-paranoia': 0.02, 'liquid-envy': 0.01, 'liquid-disgust': 0.04,
      'concentrated-liquid-isolation': 4, 'ancient-liquid-envy': 0.0125, 'simulacrum-splinter': 0.03 },
    poe1: { chaos: 0.005, exalted: 0.02, 'legion-thread': 0.03, 'abyss-thread': 0.02, 'betrayal-thread': 0.001, 'breach-thread': 0.0025,
      'clear-oil': 0.001, 'sepia-oil': 0.0024, 'golden-oil': 0.5 }
  };
  let reads = [], delayed;
  const cache = process.env.RELATED_RATES;
  const { HistoryPrices } = require(join(root, 'dist/main/services/historyPrices.js'));
  const leagues = { poe2: 'Conquerors of Wraeclast', poe1: 'Covens' };
  const prices = cache ? new HistoryPrices(cache, async () => { throw Error('offline'); }) : { read: async (game, league, query) => {
    reads.push(query.map(q => q[0]));
    if (delayed && query.length > 8) await delayed;
    const out = {};
    for (const [key] of query) {
      const rate = fixed[game][key];
      if (rate) out[key] = { [hour]: rate };
    }
    return { prices: out, more: false };
  } };
  const load = session.defaultSession.fetch.bind(session.defaultSession);
  const resolve = createBundledImageResolver(() => '', () => 'poe2');
  protocol.handle('local-image', request => load(resolve(decodeURIComponent(new URL(request.url).pathname))));
  let requests = 0;
  for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
    client.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
    client.fetch = async () => { requests++; return Response.json({ result: [] }); };
  }
  const pw = new PriceWindow();
  const window = () => BrowserWindow.getAllWindows()[0];
  const js = code => window().webContents.executeJavaScript(code);
  const settings = new Map([['priceCheck', { poe2: { searchOnOpen: true }, poe1: { searchOnOpen: true } }]]);
  const show = async (game, text) => {
    pw.show({ game, text, settings, league: leagues[game], prices, readTiers: async () => [], hasSession: async () => false, login: async () => {} });
    await until(() => pw.open && window()?.isVisible(), 'panel');
  };
  const close = async () => { await js('window.priceCheck.close()').catch(() => {}); await until(() => !window(), 'closed'); };
  const related = () => until(() => js("!!document.querySelector('.related:not([hidden]) .peer')"), 'related items');
  const peers = list => js(`Array.from(document.querySelectorAll('.peer-groups > div')[${list}].querySelectorAll('.peer'), e => [e.querySelector('.peer-name').textContent, e.querySelector('b').textContent])`);
  const shot = async name => {
    if (!process.env.RELATED_SHOTS) return;
    await wait(350);
    const r = await js("(() => { const r = document.getElementById('panel').getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()");
    fs.writeFileSync(join(process.env.RELATED_SHOTS, name + '.png'), (await window().webContents.capturePage(r)).toPNG());
  };
  // Every list ends inside the panel, with no clipped or overlapping prices.
  const fits = () => js(`(() => {
    const panel = document.getElementById('panel').getBoundingClientRect();
    return panel.bottom <= innerHeight + 1 && Array.from(document.querySelectorAll('.peer')).every(p => {
      const r = p.getBoundingClientRect(), b = p.querySelector('b').getBoundingClientRect();
      return r.width > 0 && b.right <= r.right + 1 && r.right <= panel.right && p.querySelector('.peer-name').clientWidth > 40;
    });
  })()`);

  if (cache) {
    for (const [game, name, cls] of [['poe2', 'Liquid Envy'], ['poe2', 'Iron Rune', 'Socketable'], ['poe2', 'Omen of Whittling', 'Omen'], ['poe2', 'Uncut Skill Gem (Level 18)', 'Uncut Skill Gems'],
      ['poe2', 'Flesh Catalyst'], ['poe1', 'Legion Thread', 'Threads'], ['poe1', 'Crimson Oil'], ['poe1', 'Shrieking Essence of Woe'], ['poe1', 'Pristine Fossil']]) {
      await show(game, copy(name, 3, cls));
      await related();
      await shot(game + '-' + name.replace(/\W+/g, '-').toLowerCase());
      assert.ok(await fits(), name + ' fits');
      await close();
    }
    return;
  }

  // The copied item is priced first, while a slow list is still loading.
  let release;
  delayed = new Promise(r => { release = r; });
  await show('poe2', copy('Liquid Envy'));
  await until(() => js("document.querySelectorAll('.exchange td').length === 6"), 'own price');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.exchange td'), e => e.textContent)"), ['4', '12', '0.25', '0.75', '0.01', '0.03']);
  assert.equal(await js("document.querySelector('.related').hidden"), true);
  release(); delayed = undefined;
  await related();
  // Tier order, not price order. Whole Divines are shown as Divines.
  assert.deepEqual(await peers(0), [['Concentrated Isolation', '4 Div'], ['Disgust', '16 Ex'], ['Envy', '4 Ex'],
    ['Paranoia', '8 Ex'], ['Diluted Greed', '3 Ex']]);
  assert.deepEqual(await peers(1), [['Envy', '5 Ex']]);
  await until(() => js("document.querySelector('.peer-extra')?.textContent.includes('Simulacrum Splinter')"), 'splinter');
  assert.equal(await js("document.querySelector('.peer-extra b').textContent"), '12 Ex');
  assert.equal(await js("document.querySelector('.peer.copied .peer-name').textContent"), 'Envy');
  assert.equal(await js("document.querySelector('.peer.copied .peer-name').title"), 'Liquid Envy');
  // Three Greed are worth more than one Paranoia, so only Envy is marked.
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.peer-gain'), e => e.textContent)"), ['3→1 +33%']);
  assert.equal(await js("document.querySelector('.peer-upgrade').textContent"), '3 × Liquid Envy 12 Ex → 1 × Liquid Disgust 16 Ex+33%');
  assert.match(await js("document.querySelector('.peer-hidden').textContent"), /^20 without a recent price$/);
  await until(() => js("Array.from(document.querySelectorAll('.peer img')).every(i => i.complete && i.naturalWidth) && document.querySelectorAll('.peer img').length === 7"), 'artwork');
  assert.ok(await fits());
  const count = reads.length;
  await js("document.querySelector('#quantity').dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }))");
  assert.equal(reads.length, count, 'quantity never reads prices');
  // An item with no priced peers keeps the compact panel.
  await js(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(copy('Iron Rune', 1, 'Socketable'))}); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d })); })()`);
  await until(() => js("document.getElementById('name').textContent === 'Iron Rune' && document.querySelectorAll('.exchange td').length === 6"), 'rune');
  await wait(150);
  assert.equal(await js("document.querySelector('.related').hidden"), true);
  await close();

  await show('poe1', copy('Breach Thread', 2, 'Threads'));
  await related();
  // No tiers, so the most valuable comes first. PoE 1 uses Chaos.
  assert.deepEqual(await peers(0), [['Legion Thread', '6 C'], ['Abyss Thread', '4 C'], ['Breach Thread', '0.5 C'], ['Betrayal Thread', '0.2 C']]);
  assert.equal(await js("!!document.querySelector('.peer-upgrade, .peer-gain')"), false);
  await close();
  await show('poe1', copy('Clear Oil'));
  await related();
  assert.deepEqual(await peers(0), [['Golden Oil', '100 C'], ['Sepia Oil', '0.48 C'], ['Clear Oil', '0.2 C']]);
  assert.match(await js("document.querySelector('.peer-upgrade').textContent"), /0\.6 C.*0\.48 C−20%$/);
  await close();
  assert.equal(requests, 0, 'no Trade requests');
}
app.whenReady().then(main).then(() => { console.log('PASS related exchange items'); app.exit(0); }, error => { console.error(error); app.exit(1); });
