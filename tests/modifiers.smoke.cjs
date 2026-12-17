// Offline regression test for the built modifier panel in both games.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const profile = fs.mkdtempSync(join(tmpdir(), 'xilehud-modifiers-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('disable-background-networking');
app.on('window-all-closed', () => {});
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }));

const resources = process.env.XILEHUD_TEST_RESOURCES;
if (resources) {
  Object.defineProperty(process, 'resourcesPath', { value: resolve(resources) });
  Object.defineProperty(app, 'isPackaged', { value: true });
}
const root = resources ? join(process.resourcesPath, 'app.asar') : resolve(__dirname, '..');

async function check(game) {
  const { ModifierDatabase } = require(join(root, 'dist/main/modifier-database.js'));
  const dataPath = join(resources || root, 'data', game, game === 'poe1' ? 'PoE1Modifiers' : 'Rise of the Abyssal');
  const database = new ModifierDatabase(dataPath, false, game);
  await database.loadAsync();
  const bows = await database.getModifiersForCategory('Bows');
  assert.ok(bows.length);
  if (game === 'poe2') {
    for (const slot of ['Gloves', 'Boots', 'Helmets']) {
      const rows = await database.getModifiersForCategory(slot + '_str_dex_int');
      assert.ok(rows.some(section => section.domain === 'normal' && section.mods.some(
        m => m.text_plain.includes('increased Armour, Evasion and Energy Shield'))), slot);
    }
  }
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  const run = code => win.webContents.executeJavaScript(code);
  await win.loadFile(join(root, 'dist/renderer/src/renderer/overlay.html'));
  await run(`(async () => {
    applyOverlayVersionMode('${game}');
    const bows = ${JSON.stringify(bows)};
    window.calls = [];
    window.electronAPI = {
      getAllCategories: async () => ['Bows','Rings','Amulets'],
      getModifierData(category) {
        calls.push(category);
        if (category === 'Bows') return new Promise(resolve => window.finishBows = () => resolve(bows));
        if (category === 'Amulets' && calls.filter(c => c === category).length === 1) return Promise.resolve(null);
        return Promise.resolve([]);
      }
    };
    await populateCategoryDropdown();
    window.choose = category => {
      document.getElementById('categorySelect').value = category;
      return switchCategory();
    };
    const first = choose('Bows');
    await Promise.all([choose('Rings'), choose('Rings')]);
    finishBows();
    await first;
  })()`);
  assert.deepEqual(await run('[calls, originalData.item.category, currentModifierCategory]'), [['Bows','Rings'], 'Rings', 'Rings']);
  await run("openModifiersCategory(['unavailable'])");
  assert.deepEqual(await run('[calls, originalData.item.category, currentModifierCategory]'), [['Bows','Rings'], 'Rings', 'Rings']);
  await run("choose('Amulets')");
  await run("document.querySelector('#content button').click()");
  assert.equal(await run('originalData.item.category'), 'Amulets');

  await run(`(async () => {
    const loading = choose('Bows');
    setView('character');
    setHeader('Anoints');
    finishBows();
    await loading;
  })()`);
  assert.deepEqual(await run("[document.getElementById('headerTitle').textContent, lastContext.view]"), ['Anoints','character']);

  assert.equal(await run('originalData'),null);
  await run("document.getElementById('tabModifier').click(); finishBows()");
  assert.equal(await run("originalData.item.category"),'Bows');
  const result = await run(`(() => {
    const search = document.getElementById('search-input');
    const filter = value => { search.value = value; search.dispatchEvent(new Event('input')); };
    filter('Glinting');
    document.querySelector('#modResultsWrapper .mod-text').click();
    const tiers = Array.from(document.querySelectorAll('.tier-name'), el => el.textContent);
    filter('');
    const tag = () => document.querySelector('.mod-item .tag[data-tag="damage"]');
    tag().click();
    const included = Array.from(document.querySelectorAll('.mod-item')).every(el => el.querySelector('[data-tag="damage"]'));
    tag().click();
    const mode = document.getElementById('tagFilterModeToggle');
    mode.click();
    const { item, modifiers } = originalData;
    const next = { item, modifiers: modifiers.map(section => ({ ...section,
      mods: [...section.mods, { text_plain: 'New entry', tags: ['extra'], tiers: [] }] })) };
    OverlayModifiers.renderFilteredContent(next);
    OverlayModifiers.renderFilteredContent(next);
    const chip = document.querySelector('.filter-tag[data-tag="damage"]');
    return [tiers.includes('Glinting'), included, !tag(), chip.dataset.filterMode,
      document.getElementById('tagFilterModeToggle').dataset.mode, !!document.querySelector('.filter-tag[data-tag="extra"]')];
  })()`);
  assert.deepEqual(result, [true, true, true, 'exclude', 'or', true]);
  if (game === 'poe2') {
    const outcome = await run(`(async () => {
      electronAPI.getEssences = () => new Promise(resolve => window.finishEssences = resolve);
      electronAPI.getOmens = async () => ({ error: 'fixture' });
      const slow = runStoredAction('crafting:essences');
      await runStoredAction('crafting:omens');
      const panel = document.getElementById('craftingPanel');
      const before = panel.innerHTML;
      finishEssences({ error: 'late' });
      await slow;
      return [headerTitleEl.textContent, before === panel.innerHTML, /Omens/i.test(panel.textContent)];
    })()`);
    assert.deepEqual(outcome, ['Omens',true,true]);
  }
  win.destroy();
  console.log('PASS modifier panel', game);
}

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  for (const game of ['poe1', 'poe2']) await check(game);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
