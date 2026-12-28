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
        editor: async id => ({ original: id, link: 'https://pathofexile2.com/trade/search/poe2/Standard/' + id,
          filters: window.linkOnly ? undefined : { status: 'securable', currency: '', price: { max: 45 }, rarity: 'normal', ranges: [
            { label: 'Adds Irradiated to a Map # uses remaining', min: 10, enabled: true, presence: false },
            { label: 'Increased item rarity', enabled: true, presence: true }
          ] } }),
        edit: async (id, edit) => {
          calls.push(['edit', id, edit]);
          if (edit.link === 'bad') return { ok: false, message: 'Invalid link' };
          saved.find(s => s.id === id).name = edit.name;
          return { ok: true };
        },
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

    assert.match(await run("document.querySelector('.live-run-status').textContent"), /Connected .*No matches yet/);
    await run("emit('event',{type:'match', searchId:'a', totalResults:1, at:Date.now()})");
    await wait(50);
    assert.match(await run("document.querySelector('.live-run-status').textContent"), /Last match/);
    assert.equal(await run("document.querySelectorAll('.live-result').length"), 0, 'a match is separate from a displayed listing');

    // The one pending retry keeps its slot. A failed retry waits for a click.
    await run("Object.assign(state.running[0], { state: 'connecting', retryAt: Date.now() + 60000 }); emit('state', JSON.parse(JSON.stringify(state)))");
    assert.match(await run("document.querySelector('.live-run-status').textContent"), /One retry in (59|60)s/);
    assert.equal(await run("document.querySelector('.live-run .live-actions').textContent.includes('Retry')"), false);
    await run("(() => { const next = JSON.parse(JSON.stringify(state)); delete next.running[0].retryAt; Object.assign(next.running[0], { state: 'disconnected', opened: false, noAnswer: true }); emit('state', next); })()");
    await wait(60);
    assert.match(await run("document.querySelector('.live-run-status').textContent"), /Trade did not answer\. Retry when ready\./);
    await run("delete state.running[0].retryAt; state.running[0].state = 'disconnected'; state.startBlockedUntil = Date.now() + 3600000; emit('state', JSON.parse(JSON.stringify(state)))");
    assert.match(await run("document.querySelector('.live-notice').textContent"), /limited new Live starts/);
    assert.ok(await run("document.querySelector('.live-saved-row .start').disabled"));
    const retry = "[...document.querySelectorAll('.live-run .live-btn')].find(b => b.textContent === 'Retry')";
    assert.ok(await run(retry + ".disabled"));
    await run(retry + ".click()");
    assert.equal(await run("calls.filter(c => c[0] === 'start').length"), 2);
    await run("state.startBlockedUntil = Date.now() - 1; emit('state', JSON.parse(JSON.stringify(state)))");
    assert.equal(await run(retry + ".disabled"), false);
    assert.equal(await run("document.querySelector('.live-saved-row .start').disabled"), false);
    assert.equal(await run("calls.filter(c => c[0] === 'start').length"), 2, 'no automatic start on cooldown expiry');
    await run("state.running[0].state = 'live'; emit('state', JSON.parse(JSON.stringify(state)))");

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
    // A click in the moment rows moved was aimed at the row that was there.
    await run("document.querySelector('.live-result .travel').click()");
    assert.equal(await run("calls.filter(c => c[0] === 'travel').length"), 0, 'a click while rows move is ignored');
    await wait(400);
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

    // Edit the saved entry in place, with no Live connection or loss of focus.
    assert.doesNotMatch(await run("document.querySelector('.live-account').textContent"), /one click/i);
    const editSearch = async () => {
      await run("document.querySelector('.live-saved-row .icon').click(); [...document.querySelectorAll('.live-menu-item')].find(b=>b.textContent==='Edit search').click()");
      await wait(80);
      assert.ok(await run("document.querySelector('.live-editor').open"));
    };
    await editSearch();
    assert.equal(await run(`document.querySelector('.live-editor [aria-label="Price max"]').value`),'45');
    assert.equal(await run("document.querySelector('.live-edit-link').getClientRects().length"),0);
    if (shot) fs.writeFileSync(shot.replace('.png', '-editor.png'), (await win.webContents.capturePage()).toPNG());
    await run(`(() => {
      const field = document.querySelector('.live-editor [aria-label="Price max"]');
      field.value='3,5'; field.dispatchEvent(new Event('input'));
      const sel = document.querySelector('.live-editor [aria-label="Price currency"]');
      sel.value='divine'; sel.dispatchEvent(new Event('change'));
      document.querySelector('.live-editor input[type=checkbox]').click();
      emit('state', JSON.parse(JSON.stringify(state)));
      document.querySelector('.live-editor .primary').click();
    })()`);
    await wait(80);
    const change = await run("calls.find(c=>c[0]==='edit')[2]");
    assert.equal(change.filters.price.max,3.5);
    assert.equal(change.filters.currency,'divine');
    assert.equal(change.filters.ranges[0].enabled,false);
    assert.equal(change.filters.ranges[1].enabled,true);
    assert.equal(await run("!!document.querySelector('.live-editor')"),false);
    // Links with a short ID have no filters to show, so the editor says why.
    await run("state.saved.forEach(s => { s.game = 'poe1'; s.id = 'one-' + s.id; }); state.game = 'poe1'; emit('state', JSON.parse(JSON.stringify(state)))");
    await wait(60);
    await editSearch();
    assert.ok(await run("[...document.querySelector('.live-editor [aria-label=\"Price currency\"]').options].some(o => o.text === 'Chaos + Divine')"));
    await run("document.querySelector('.live-edit-footer button').click()");
    await wait(60);
    await run('window.linkOnly = true');
    await editSearch();
    assert.match(await run("document.querySelector('.live-edit-link').textContent"), /doesn't include filters XileHUD can edit/);
    await run("document.querySelector('.live-edit-link input').value='bad'; document.querySelector('.live-editor .primary').click()");
    await wait(50);
    assert.match(await run("document.querySelector('.live-edit-error').textContent"),/Invalid link/);
    await run("document.querySelector('.live-edit-footer button').click()");
    await wait(60);
    await run("state.saved.forEach(s => { s.game = 'poe2'; s.id = s.id.slice(4); }); state.game = 'poe2'; emit('state', JSON.parse(JSON.stringify(state)))");
    await wait(60);
    assert.equal(await run("calls.filter(c => c[0]==='start').length"),2);

    // Rename from the menu.
    await run("document.querySelector('.live-saved-row .live-btn.icon').click()");
    await run("[...document.querySelectorAll('.live-menu-item')].find(b => b.textContent === 'Rename').click()");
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

    // Real mouse: new results wait while the pointer is on the list, and a
    // press survives anything that arrives before the release.
    const mouse = (type, p, extra = {}) => win.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }), ...extra });
    const centre = code => run(`(() => { const r = ${code}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const travels = () => run("calls.filter(c => c[0] === 'travel').map(c => c[1])");
    const item = (id, name) => `emit('event', { type: 'rows', searchId: 'a', rows: [{ id: '${id}', name: '${name}', baseType: 'Bow', rarity: 'Rare', price: { amount: 0.004, currency: 'divine' }, mods: [], travel: true }] })`;
    await run(item('M1', 'Aimed'));
    await wait(400);
    let at = await centre("[...document.querySelectorAll('.live-result')].find(r => r.textContent.includes('Aimed')).querySelector('.travel')");
    mouse('mouseMove', at); await wait(50); mouse('mouseMove', { x: at.x + 1, y: at.y }); await wait(100);
    await run(item('M2', 'Newcomer'));
    assert.equal(await run("document.querySelector('.live-result-title').textContent.includes('Aimed')"), true, 'the row under the pointer stays');
    assert.match(await run("document.querySelector('.live-offer-head').textContent"), /Show 1 new/);
    mouse('mouseDown', at); await wait(30);
    await run(item('M3', 'Newcomer 2') + "; emit('event', { type: 'travel', listingId: 'M1', state: 'idle' }); emit('state', JSON.parse(JSON.stringify(state)))");
    await wait(60);
    mouse('mouseUp', at); await wait(150);
    assert.equal((await travels()).at(-1), 'M1', 'the pressed item is the one traveled to');
    mouse('mouseMove', { x: 100, y: 20 }); await wait(150);
    assert.match(await run("document.querySelector('.live-result-title').textContent"), /Newcomer 2/, 'held results show once the pointer leaves');
    assert.match(await run("document.querySelector('.live-price-line b').textContent"), /^0\.004 divine$/);

    // A press on Start survives a redraw, and focus stays on a button.
    at = await centre("document.querySelector('.live-saved-row .start')");
    const startsBefore = await run("calls.filter(c => c[0] === 'start').length");
    mouse('mouseMove', at); mouse('mouseDown', at); await wait(30);
    await run("state.saved[0].name += ' x'; emit('state', JSON.parse(JSON.stringify(state)))");
    mouse('mouseUp', at); await wait(150);
    assert.equal(await run("calls.filter(c => c[0] === 'start').length"), startsBefore + 1);
    await run("document.querySelector('.live-saved-row .start').focus()");
    await run("state.saved.at(-1).name += ' y'; emit('state', JSON.parse(JSON.stringify(state)))");
    assert.equal(await run("document.activeElement.classList.contains('start')"), true, 'keyboard focus survives a redraw');

    // The menu is fully on screen for every row, and stays open for results.
    await run("while (state.running.length < 4) { const s = state.saved.find(s => !state.running.some(r => r.id === s.id)); if (!s) break; state.running.push({ id: s.id, state: 'signin', results: 0, history: [] }); }");
    await run("for (let i = 0; i < 12; i++) state.saved.push({ ...state.saved[0], id: 'z' + i, name: 'Extra ' + i }); emit('state', JSON.parse(JSON.stringify(state)))");
    for (const [w, h] of [[900, 620], [900, 480], [620, 600]]) {
      win.setContentSize(w, h); await wait(150);
      const seen = await run(`(() => {
        const visible = n => { n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (n.contains(hit) || hit === n); };
        const rows = [...document.querySelectorAll('.live-saved-row')];
        const menus = rows.map(row => { row.scrollIntoView({ block: 'nearest' }); row.querySelector('.icon').click(); const ok = [...document.querySelectorAll('.live-menu-item')].length === 5 && [...document.querySelectorAll('.live-menu-item')].every(visible); row.querySelector('.icon').click(); return ok; });
        return { menus, saved: document.querySelector('.live-saved-list').clientHeight, runs: [...document.querySelectorAll('.live-run')].map(visible), signin: visible(document.querySelector('.live-account .live-btn')) };
      })()`);
      assert.ok(seen.menus.length > 10 && seen.menus.every(Boolean), `menus at ${w}x${h}: ${seen.menus}`);
      assert.ok(seen.saved >= 60, `saved list at ${w}x${h}: ${seen.saved}px`);
      assert.ok(seen.runs.every(Boolean) && seen.signin, `running rows and Sign in at ${w}x${h}: ${JSON.stringify(seen)}`);
      if (shot) fs.writeFileSync(shot.replace('.png', `-${w}x${h}.png`), (await win.webContents.capturePage()).toPNG());
    }
    win.setContentSize(900, 620); await wait(100);
    await run("document.querySelector('.live-saved-row .icon').click()");
    await wait(20);
    await run(item('M4', 'While open') + "; emit('state', JSON.parse(JSON.stringify(state)))");
    assert.equal(await run("document.querySelectorAll('.live-menu').length"), 1, 'the menu stays open');
    await run("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    assert.equal(await run("document.querySelectorAll('.live-menu').length"), 0, 'Escape closes it');

    // Clear stays cleared when the next state still carries the history.
    await run("state.running[0].history = [{ id: 'H1', name: 'Old', baseType: 'Bow', mods: [], travel: true }]");
    await run("[...document.querySelectorAll('.live-offer-head .live-btn')].find(b => b.textContent === 'Clear').click()");
    await run("emit('state', JSON.parse(JSON.stringify(state)))");
    assert.equal(await run("document.querySelectorAll('.live-result').length"), 0);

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
