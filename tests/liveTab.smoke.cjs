// Offline smoke test for the built Live tab: list, filter, start, results,
// Travel, and that typing survives a re-render. The main process is mocked.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const profile = fs.mkdtempSync(join(tmpdir(), 'xilehud-live-tab-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('disable-background-networking');
app.on('window-all-closed', () => {});
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }));
const root = resolve(__dirname, '..');
const shot = process.env.LIVE_TAB_SHOT;
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: true, width: 900, height: 620, webPreferences: { sandbox: true } });
    const run = code => win.webContents.executeJavaScript(code);
    await win.loadFile(join(root, 'dist/renderer/src/renderer/overlay.html'));
    await run(`(() => {
      const day = 86400000, now = Date.now();
      const saved = [
        ['a', 'Bow · +4 proj · under 5 ex', 0], ['b', 'Ring · life + 2 res', 1], ['c', 'Tablet · Irradiated 4 mod', 3],
        ['d', 'Waystone T15 · 6 mod', 1], ['e', 'Quiver · +2 proj', 2], ['f', 'Jewel · crit damage', 4]
      ].map(([id, name, d]) => ({ id, game: 'poe2', league: 'Rise of the Abyssal', searchId: 'S' + id, name, cards: true, sound: false, source: 'link', createdAt: new Date(now - 30 * day).toISOString(), lastRunAt: new Date(now - d * day).toISOString() }));
      window.calls = [];
      window.state = { game: 'poe2', saved, running: [], maxRunning: 4, signedIn: true, cards: { enabled: true, corner: 'top-right', seconds: 30 } };
      const listeners = {};
      window.electronAPI = { live: {
        state: async () => JSON.parse(JSON.stringify(state)),
        addLink: async (link, name) => { calls.push(['add', link, name]); return { ok: false, message: 'That is not a trade search link.' }; },
        start: async id => { calls.push(['start', id]); state.running.push({ id, state: 'live', results: 0, startedAt: Date.now() - 720000, history: [] }); return { ok: true }; },
        stop: async id => { calls.push(['stop', id]); state.running = state.running.filter(r => r.id !== id); },
        stopAll: async () => { state.running = []; },
        resume: async id => calls.push(['resume', id]),
        rename: async (id, name) => { calls.push(['rename', id, name]); saved.find(s => s.id === id).name = name; },
        remove: async id => { calls.push(['remove', id]); const i = saved.findIndex(s => s.id === id); if (i >= 0) saved.splice(i, 1); },
        openSite: async id => calls.push(['site', id]),
        login: async () => { calls.push(['login']); return { ok: true }; },
        travel: async (id, confirm) => {
          calls.push(['travel', id, !!confirm]);
          if (id === 'L2') return { kind: 'error', status: 400, message: 'Rate limited.' };
          if (id === 'L1' && !confirm) return { kind: 'confirm', message: 'Item is in demand. Others may be travelling to it too.' };
          return { kind: 'sent' };
        },
        pauseAll: async paused => { calls.push(['pauseAll', paused]); for (const r of state.running) if (r.state === 'live' || r.state === 'paused') { r.state = paused ? 'paused' : 'live'; r.reason = paused ? 'user' : undefined; } },
        setCardSettings: async patch => { calls.push(['cards', patch]); Object.assign(state.cards, patch); },
        setSearchCards: async (id, on) => { calls.push(['searchCards', id, on]); saved.find(s => s.id === id).cards = on; },
        onState: cb => listeners.state = cb,
        onEvent: cb => listeners.event = cb
      } };
      window.emit = (type, payload) => listeners[type](payload);
    })()`);
    await run("document.getElementById('tabLive').click()");
    await wait(200);
    assert.equal(await run("getComputedStyle(document.getElementById('liveContainer')).display"), 'flex');
    assert.equal(await run("document.querySelectorAll('.live-saved-row').length"), 6);
    assert.equal(await run("document.querySelector('.live-saved-name').textContent"), 'Bow · +4 proj · under 5 ex', 'most recently run first');

    // Filter keeps focus and narrows the list.
    await run("(() => { const f = document.querySelector('.live-filter'); f.focus(); f.value = 'RING'; f.dispatchEvent(new Event('input')); })()");
    assert.equal(await run("document.querySelectorAll('.live-saved-row').length"), 1);
    await run("(() => { const f = document.querySelector('.live-filter'); f.value = ''; f.dispatchEvent(new Event('input')); })()");

    // Start two searches.
    await run("document.querySelector('.live-saved-row .live-btn.start').click()");
    await wait(100);
    await run("[...document.querySelectorAll('.live-saved-row')].find(r => r.textContent.includes('Ring')).querySelector('.start').click()");
    await wait(100);
    assert.equal(await run("document.querySelectorAll('.live-run').length"), 2);
    assert.match(await run("document.querySelector('.live-running .live-label').textContent"), /Running2 of 4/);
    assert.equal(await run("document.getElementById('liveTabCount').textContent"), '2');

    // Typing in the link box survives a pushed state update.
    await run("(() => { const i = document.querySelector('.live-add .live-input'); i.focus(); i.value = 'half typed'; })()");
    await run("emit('state', JSON.parse(JSON.stringify(state)))");
    assert.equal(await run("document.querySelector('.live-add .live-input').value"), 'half typed');
    assert.equal(await run("document.activeElement === document.querySelector('.live-add .live-input')"), true);
    await run("document.querySelector('.live-add .live-input').value = ''");

    // Results arrive; Travel is one click per row, and run.results updates live.
    await run(`emit('event', { type: 'rows', searchId: 'b', totalResults: 1, rows: [{ id: 'L1', name: 'Viper Loop', baseType: 'Prismatic Ring', rarity: 'Rare', price: { amount: 1, currency: 'exalted' }, seller: 'saltmarsh', mods: ['+88 to maximum Life', '+38% to Fire Resistance'], travel: true }] })`);
    await run(`emit('event', { type: 'rows', searchId: 'a', totalResults: 3, rows: [
      { id: 'L2', name: 'Storm Thread', baseType: 'Expert Dualstring Bow', rarity: 'Rare', price: { amount: 4, currency: 'exalted' }, seller: 'rangerpaws', mods: ['+4 to Level of all Projectile Skills', '168% increased Physical Damage'], travel: true },
      { id: 'L3', name: 'Grim Arc', baseType: 'Gemini Bow', rarity: 'Rare', price: { amount: 35, currency: 'chaos' }, seller: 'emberwake', mods: ['+4 to Level of all Projectile Skills'], travel: true },
      { id: 'L4', name: '', baseType: 'Gemini Bow', rarity: 'Normal', mods: [], travel: false }] })`);
    assert.equal(await run("document.querySelectorAll('.live-result').length"), 4);
    assert.equal(await run("document.querySelector('.live-run b').textContent"), '3', 'live result count updates on rows');
    assert.match(await run("document.querySelector('.live-result-title').textContent"), /Storm Thread/, 'newest first');
    assert.equal(await run("document.querySelectorAll('.live-result .travel').length"), 3);
    assert.ok(await run("[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Gemini Bow') && !r.querySelector('.travel')).textContent.includes('Open on Trade')"), 'non-Travel row offers Open on Trade');
    assert.equal(await run("calls.filter(c => c[0] === 'travel').length"), 0, 'nothing travels on arrival');
    await run("[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Grim Arc')).querySelector('.travel').click()");
    await wait(100);
    assert.match(await run("[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Grim Arc')).textContent"), /Travel sent/);
    await run("[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Storm Thread')).querySelector('.travel').click()");
    await wait(100);
    assert.match(await run("document.querySelector('.live-travel-msg').textContent"), /Rate limited/);
    assert.deepEqual(await run("calls.filter(c => c[0] === 'travel').map(c => c[1])"), ['L3', 'L2']);

    // In-demand warning: amber "Travel anyway?", the second click confirms.
    const viper = "[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Viper Loop'))";
    await run(viper + ".querySelector('.travel').click()");
    await wait(100);
    assert.equal(await run(viper + ".querySelector('.travel').textContent"), 'Travel anyway?');
    assert.equal(await run(viper + ".querySelector('.travel').classList.contains('warn')"), true);
    assert.match(await run(viper + ".querySelector('.live-travel-msg').textContent"), /in demand/);
    await run(viper + ".querySelector('.travel').click()");
    await wait(100);
    assert.deepEqual(await run("calls.filter(c => c[0] === 'travel' && c[1] === 'L1').map(c => c[2])"), [false, true]);
    assert.match(await run(viper + ".textContent"), /Travel sent/);

    // Per-search chips filter the results.
    await run("[...document.querySelectorAll('.live-btn.chip')].find(b => b.textContent.startsWith('Ring')).click()");
    assert.equal(await run("document.querySelectorAll('.live-result').length"), 1);
    await run("document.querySelector('.live-btn.chip').click()");

    // A too-broad pause shows Resume.
    await run("state.running[1].state = 'paused'; state.running[1].reason = 'too-many'; state.running[1].results = 61; emit('state', JSON.parse(JSON.stringify(state)))");
    assert.match(await run("document.querySelector('.live-running').textContent"), /over 60 results a minute/);
    await run("[...document.querySelectorAll('.live-run .live-btn')].find(b => b.textContent === 'Resume').click()");
    await wait(50);
    assert.deepEqual(await run("calls.find(c => c[0] === 'resume')"), ['resume', 'b']);

    // Bad link shows the site-side message.
    await run("(() => { const i = document.querySelector('.live-add .live-input'); i.value = 'nope'; document.querySelector('.live-add .live-btn').click(); })()");
    await wait(100);
    assert.match(await run("document.querySelector('.live-notice').textContent"), /not a trade search link/);
    await run("document.querySelector('.live-notice').remove()");

    // Rename from the menu.
    await run("document.querySelector('.live-saved-row .live-btn.icon').click()");
    await run("document.querySelector('.live-menu-item').click()");
    await run("(() => { const i = document.querySelector('.live-rename'); i.value = 'Tablet renamed'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
    await wait(100);
    assert.ok((await run("JSON.stringify(calls)")).includes('Tablet renamed'));

    // Inline two-click Delete inside the menu (no native window.confirm).
    await run("document.querySelector('.live-saved-row .live-btn.icon').click()");
    await run("document.querySelector('.live-menu-item.danger').click()");
    assert.equal(await run("document.querySelector('.live-menu-item.danger').textContent"), 'Confirm delete?');
    assert.equal(await run("calls.filter(c => c[0] === 'remove').length"), 0, 'first click arms delete only');
    await run("document.querySelector('.live-menu-item.danger').click()");
    await wait(100);
    assert.equal(await run("calls.filter(c => c[0] === 'remove').length"), 1, 'second click deletes');

    // Signed-out banner shows a direct Sign in button.
    await run("state.signedIn = false; emit('state', JSON.parse(JSON.stringify(state)))");
    await run("[...document.querySelectorAll('.live-account .live-btn')].find(b => b.textContent === 'Sign in').click()");
    await wait(50);
    assert.ok(await run("calls.some(c => c[0] === 'login')"));
    await run("state.signedIn = true; emit('state', JSON.parse(JSON.stringify(state)))");

    // In-game cards: global switch, corner, time and per-search toggle.
    assert.equal(await run("document.querySelector('.live-switch input').checked"), true);
    await run("(() => { const s = document.querySelector('.live-select[aria-label=\"Card corner\"]'); s.value = 'bottom-left'; s.dispatchEvent(new Event('change')); })()");
    await run("(() => { const s = document.querySelector('.live-select[aria-label=\"How long cards stay\"]'); s.value = '0'; s.dispatchEvent(new Event('change')); })()");
    await wait(100);
    assert.deepEqual(await run("calls.filter(c => c[0] === 'cards').map(c => c[1])"), [{ corner: 'bottom-left' }, { seconds: 0 }]);
    assert.equal(await run("document.querySelector('.live-select[aria-label=\"How long cards stay\"]').selectedOptions[0].textContent"), 'Until used');
    await run("document.querySelector('.live-run .live-btn.toggle').click()");
    await wait(100);
    assert.deepEqual(await run("calls.find(c => c[0] === 'searchCards')"), ['searchCards', 'a', false]);
    assert.equal(await run("document.querySelector('.live-run .live-btn.toggle').getAttribute('aria-pressed')"), 'false');
    await run("document.querySelector('.live-run .live-btn.toggle').click()");
    await run("(() => { const b = document.querySelector('.live-switch input'); b.checked = false; b.dispatchEvent(new Event('change')); })()");
    await wait(100);
    assert.equal(await run("document.querySelector('.live-select').disabled"), true, 'corner and time follow the switch');
    await run("(() => { const b = document.querySelector('.live-switch input'); b.checked = true; b.dispatchEvent(new Event('change')); })()");
    await wait(100);

    // Pause all and resume all.
    await run("[...document.querySelectorAll('.live-bar .live-btn')].find(b => b.textContent === 'Pause all').click()");
    await wait(100);
    assert.ok(await run("[...document.querySelectorAll('.live-bar .live-btn')].some(b => b.textContent === 'Resume all')"));
    await run("[...document.querySelectorAll('.live-bar .live-btn')].find(b => b.textContent === 'Resume all').click()");
    await wait(100);

    // A warning raised from an in-game card shows here too.
    await run("emit('event', { type: 'travel', listingId: 'L2', state: { confirm: 'Item is in demand.' } })");
    assert.equal(await run("[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Storm Thread')).querySelector('.travel').textContent"), 'Travel anyway?');

    // Leaving the tab hides it.
    await run("document.getElementById('tabModifier').click()");
    assert.equal(await run("getComputedStyle(document.getElementById('liveContainer')).display"), 'none');
    if (shot) {
      await run("document.getElementById('tabLive').click()");
      await run("state.running[1].state = 'live'; emit('state', JSON.parse(JSON.stringify(state)))");
      await wait(300);
      fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
    }
    console.log('live tab smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('live tab smoke: FAIL', error);
    app.exit(1);
  }
});
