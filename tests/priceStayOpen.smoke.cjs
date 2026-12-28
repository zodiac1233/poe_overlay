// Offline smoke test for a Price Check panel that stays open: copying past an
// open dialog, signing in, opening the browser mid-search, typing a comma, and
// clickable areas. Trade answers are simulated.
const { app, BrowserWindow, session, shell } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-stay-open-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

const bow = (name, extra = '') => `Item Class: Bows
Rarity: Rare
${name}
Warmonger Bow
--------
Physical Damage: 100-200
Critical Hit Chance: 5.00%
Attacks per Second: 1.20
--------
Requires Level 60
--------
Item Level: 83
--------
{ Suffix Modifier "of the Sniper" (Tier: 1) }
+4(4-4) to Level of all Projectile Skills
{ Prefix Modifier "Vicious" (Tier: 5) }
100(95-109)% increased Physical Damage${extra}`;
const unique = `Item Class: Rings
Rarity: Unique
Test Loop
Gold Ring
--------
Item Level: 80
--------
You cannot be Cursed with Silence
Some wording no trade site has ever heard of`;

async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}

app.whenReady().then(async () => {
  try {
    const { PriceWindow } = require(join(__dirname, '..', 'dist/main/price/priceWindow.js'));
    let searches = 0, hold, opened = 0, loggedIn = false, finishLogin;
    shell.openExternal = async () => { opened++; };
    for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
      client.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
      client.fetch = async (url, opts) => {
        if (opts.method !== 'POST') return Response.json({ result: [] });
        searches++;
        await hold;
        return Response.json({ id: 'Ab3dE5fG', total: 0, result: [] });
      };
    }
    const settings = new Map([['priceCheck', { poe2: { currencies: [], stayOpen: true } }]]);
    const pw = new PriceWindow();
    const show = text => pw.show({
      game: 'poe2', text, settings, league: 'Standard', readTiers: async () => [], hasSession: async () => loggedIn,
      login: () => new Promise(resolve => { finishLogin = resolve; }), addLive: () => ({ ok: true, name: 'x' })
    });
    show(bow('First Bow'));
    await until(() => pw.open && BrowserWindow.getAllWindows()[0]?.isVisible(), 'panel shown');
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.on('render-process-gone', () => console.log('renderer crashed'));
    const js = code => win.webContents.executeJavaScript(code);
    const name = () => js("document.getElementById('name').textContent");
    const text = id => js(`document.getElementById('${id}').textContent`);
    await until(() => js("document.querySelectorAll('.row').length > 3"), 'rows');
    assert.ok(pw.stayOpen);

    // A copy made while a dialog is open replaces the item behind it.
    const dialogs = {
      settings: "document.getElementById('preferences').click()",
      'auto-pick': "document.getElementById('pickSettings').click()",
      tiers: "document.querySelector('[data-key=\"p-dps\"] input[type=number], [data-key=\"p-pdps\"] input[type=number]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))"
    };
    for (let round = 0; round < 4; round++) for (const [kind, open] of Object.entries(dialogs)) {
      await js(open);
      assert.ok(await js("!!document.querySelector('dialog[open]')"), kind + ' opens');
      // Two quick copies end on the last one.
      pw.revisit(bow('Skipped'));
      assert.equal(pw.revisit(bow('After ' + kind + round)), true);
      await until(async () => await name() === 'After ' + kind + round, 'item copied past ' + kind);
      await wait(60);
      assert.equal(await name(), 'After ' + kind + round);
      assert.equal(await js("!!document.querySelector('dialog[open]')"), false);
    }

    // Only ticked rules look ticked.
    await js(dialogs['auto-pick']);
    if (await js("!!document.querySelector('dialog[open]')")) {
      const rules = await js("[...document.querySelectorAll('.rule')].map(r => [r.querySelector('input').checked, getComputedStyle(r).color])");
      assert.ok(rules.length > 3);
      assert.equal(new Set(rules.map(r => r.join())).size, new Set(rules.map(r => r[0])).size, 'colour follows the checkbox');
      if (rules.some(r => r[0]) && rules.some(r => !r[0])) assert.equal(new Set(rules.map(r => r[1])).size, 2);
      await js("(() => { const q = document.querySelector('dialog[open] input[type=search]'); q.focus(); const d = new DataTransfer(); d.setData('text/plain', 'life'); window.prevented = !q.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()");
      assert.equal(await js('prevented'), false, 'pasting into the search box is left alone');
      await js("document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true }))");
    }

    // A comma is a decimal point, however it is typed.
    win.focus();
    const aps = "document.querySelector('[data-key=\"p-aps\"] input[type=number]')";
    await js(`${aps}.focus(); ${aps}.select()`);
    for (const key of ['1', ',', '5']) win.webContents.sendInputEvent({ type: 'char', keyCode: key });
    await until(async () => await js(aps + '.value') === '1.5', 'typed comma: ' + await js(aps + '.value'));
    await js(`${aps}.select()`);
    await win.webContents.insertText('2,25');
    assert.equal(await js(aps + '.value'), '2.25', 'pasted comma');

    // An item level ticked while empty starts at the item's own.
    assert.deepEqual(await js(`(() => { const row = document.querySelector('[data-key="p-ilvl"]'); const [box, min] = row.querySelectorAll('input');
      if (box.checked) box.click(); min.value = ''; box.click(); return [box.checked, min.value]; })()`), [true, '83']);

    // Opening the browser leaves a search in progress alone.
    let release;
    hold = new Promise(resolve => { release = resolve; });
    await wait(1600);
    await js("document.getElementById('search').click()");
    await until(() => searches === 1, 'search sent');
    await js("document.getElementById('open').click()");
    await until(() => opened === 1, 'browser opened');
    assert.equal(await text('searchText'), 'Searching');
    release(); hold = undefined;
    await until(async () => await text('searchText') !== 'Searching', 'search finished');
    assert.doesNotMatch(await js("document.getElementById('results').textContent"), /Checking Trade/);

    // Finishing a sign-in is noticed without copying another item.
    assert.equal(await js("document.getElementById('signInRow').hidden"), false);
    await js("document.getElementById('login').click()");
    await until(() => finishLogin, 'sign-in window');
    loggedIn = true; finishLogin();
    await until(() => js("document.getElementById('signInRow').hidden"), 'signed in');
    assert.equal(await js("document.getElementById('signed').checked"), true);
    await js("(() => { const r = document.getElementById('range'); r.dispatchEvent(new Event('change')); })()");
    await until(() => settings.get('priceCheck').poe2.signedInMode === true, 'preference kept');

    // Every row toggles right up to its boxes, or to the edge without them.
    pw.revisit(unique);
    await until(async () => await name() === 'Test Loop', 'unique');
    for (const item of [null, bow('Last Bow')]) {
      if (item) { pw.revisit(item); await until(async () => await name() === 'Last Bow', 'bow'); }
      const dead = await js(`[...document.querySelectorAll('#rows .row')].filter(r => r.offsetParent).flatMap(row => {
        row.scrollIntoView({ block: 'center' });
        const r = row.getBoundingClientRect(), box = row.querySelector('input[type=number]')?.getBoundingClientRect(), out = [];
        for (let x = r.left + 3; x < (box ? box.left - 7 : r.right - 12); x += 4) {
          const hit = document.elementFromPoint(x, r.top + r.height / 2);
          if (!hit?.closest('label')) out.push(row.dataset.key + '@' + Math.round(x - r.left));
        }
        return out;
      })`);
      assert.deepEqual(dead, []);
    }
    console.log('price stay open smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('price stay open smoke: FAIL', error);
    app.exit(1);
  }
});
