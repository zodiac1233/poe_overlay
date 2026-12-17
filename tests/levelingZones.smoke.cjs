// Offline integration test. Run in two separate Electron processes (one per game).
const { app, BrowserWindow, dialog, globalShortcut, session } = require('electron');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const game = process.argv.includes('poe1') ? 'poe1' : 'poe2';
const first = game === 'poe1';
const suffix = first ? 'Poe1' : 'Poe2';
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-zones-'));
app.setPath('userData', dir);
app.setPath('appData', dir);
app.on('window-all-closed', () => {});
app.commandLine.appendSwitch('disable-background-networking');
const resources = process.env.XILEHUD_TEST_RESOURCES;
if (resources) {
  Object.defineProperty(process, 'resourcesPath', { value: resolve(resources) });
  Object.defineProperty(app, 'isPackaged', { value: true });
}
const root = resources ? join(process.resourcesPath, 'app.asar') : resolve(__dirname, '..');
const load = file => require(join(root, 'dist', 'main', file));
const log = join(dir, 'logs', 'Client.txt');
const manual = join(dir, 'manual', 'logs', 'Client.txt');
const stamp = '2026/11/12 13:14:00 33390987 1186a023 ';
const gen = id => stamp + '[DEBUG Client 314] Generating level 2 area "' + id + '" with seed 123456\r\n';
const enter = name => stamp + '[INFO Client 314] : You have entered ' + name + '.\r\n';
const point = stamp + '[INFO Client 314] : You have received a Passive Skill Point.\r\n';
const points = stamp + '[INFO Client 314] : You have received 2 Passive Skill Points.\r\n';
const weaponSet = stamp + '[INFO Client 314] : You have received 2 Weapon Set Passive Skill Points.\r\n';
const js = (w, code) => w.webContents.executeJavaScript(code);
async function until(condition, label) {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await delay(50);
  }
  throw new Error('Timeout waiting for ' + label);
}

// Deliberately change builds during the first load of the info bar. A guide can
// advance or switch builds before its companion windows receive their first paint.
async function checkBuildWindows(settings, key, run) {
  const tree = load('windows/levelingTreeWindow.js');
  const bar = load('ui/pobInfoBar.js');
  const options = { settingsService: settings, overlayVersion: game };
  const nodes = first ? [6, 8872, 5622, 25209] : [44871, 4739, 30346, 56216];
  const build = {
    className: 'Witch', level: 17, treeVersion: first ? '3_30' : 'poe2_1.0',
    treeSpecs: [{ title: 'Act 1', classId: first ? 3 : 1, allocatedNodes: nodes }],
    itemSets: [{ title: 'Act 1', items: { Helmet: { name: 'Test Helmet', baseName: 'Iron Hat', rarity: 'RARE' } } }],
    skillSets: [{ title: 'Act 1', socketGroups: [{ gems: [{ nameSpec: 'Fireball', level: 3 }] }] }],
    gems: [{ name: 'Fireball' }]
  };
  const other = { ...build, className: 'Ranger', level: 23, itemSets: [], treeSpecs: [] };
  const builds = [{ id: 'a', name: 'First', build }, { id: 'b', name: 'Second', build: other }];
  settings.update(key, current => ({
    ...current, currentActIndex: 0, pobBuilds: { activeId: 'a', builds },
    uiSettings: { ...current.uiSettings, autoDetectLevelingSets: true, showTreeNodeDetails: true }
  }));
  const gear = load('ui/levelingGearWindow.js').openLevelingGearWindow(options);
  const gems = load('ui/levelingGemsWindow.js').openLevelingGemsWindow(options);
  const ready = (win, selector) => until(async () => {
    if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false;
    return js(win, '!!document.querySelector(' + JSON.stringify(selector) + ')');
  }, selector);
  await ready(gear, '.item-name');
  await ready(gems, '.gem-name');
  await until(() => js(gems, "document.querySelector('img[data-gem-img]')?.naturalWidth > 0"), 'bundled gem icon');
  await run("ipcRenderer.send('open-pob-tree-window')");
  await until(tree.isTreeWindowOpen, 'tree opened');
  const win = tree.getPassiveTreeWindow();
  await ready(win, '#tree-svg svg');
  const state = await js(win, `(() => {
    const svg = document.querySelector('#tree-svg svg');
    const count = nodeProgressionCount;
    prevNode();
    const removed = document.querySelector('[data-path="last-removed"]');
    const delta = count - nodeProgressionCount;
    nextNode();
    const same = removed && removed === document.querySelector('[data-path="last-added"]');
    const input = document.getElementById('tree-search');
    input.value = 'life';
    input.dispatchEvent(new Event('input'));
    const match = document.querySelector('.search-match');
    match.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: innerWidth - 2, clientY: innerHeight - 2 }));
    const rect = document.getElementById('node-tooltip').getBoundingClientRect();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return [delta, same, document.querySelector('#tree-svg svg') === svg, !document.querySelector('.search-match'),
      rect.width > 0 && rect.right <= innerWidth && rect.bottom <= innerHeight];
  })()`);
  assert.deepEqual(state, [1, true, true, true, true]);
  await run("ipcRenderer.send('leveling-settings-update', { showTreeNodeDetails: false })");
  await until(() => js(win, "!document.getElementById('node-tooltip')"), 'live tree setting');
  const existing = new Set(BrowserWindow.getAllWindows());
  bar.openPobInfoBar({ ...options, pobBuild: build, currentAct: 1 });
  const info = BrowserWindow.getAllWindows().find(w => !existing.has(w));
  assert.ok((await run("ipcRenderer.invoke('activate-pob-build','b')")).success);
  await ready(info, '#className');
  await until(() => js(info, "document.getElementById('className').textContent === 'Ranger'"), 'current class');
  await ready(gear, '.no-gear');
  await until(() => win.isDestroyed(), 'no stale tree');
  assert.ok((await run("ipcRenderer.invoke('remove-pob-build')")).success);
  await until(() => [gear, gems, info].every(w => w.isDestroyed()), 'build removed');
  console.log('PASS build changes, passive progression, search, tooltip bounds and teardown');
}

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  globalShortcut.register = () => false;
  require('electron').ipcMain.handle('check-updates', () => ({available:false}));
  const resolveImage = load('services/imageResolver.js').createBundledImageResolver(
    () => join(root, 'data', game), () => game);
  require('electron').ipcMain.handle('get-bundled-image-path', (_, name) => resolveImage(name));
  const { SettingsService } = load('services/settingsService.js');
  const { LevelingWindow } = load('ui/levelingWindow.js');
  const native = load('ui/windowsOverlay.js');
  native.runningGamePath = () => null;
  const settings = new SettingsService(dir);
  settings.set('overlayVersion', game);
  settings.set('clientTxtPath' + suffix, log);
  settings.set('clientTxtAutoDetected' + suffix, false);
  settings.set('clientTxtDetectionAttempted' + suffix, true);
  const key = 'levelingWindow' + suffix;
  settings.set(key, { uiSettings: { autoDetectZones: true, autoDetectMode: 'strict' } });
  const guide = new LevelingWindow({ overlayVersion: game, settingsService: settings });
  assert.equal(load("hotkeys/uiohook-trigger.js").isUiohookActive(), false, "unbound guide stays idle");
  const acts = guide.levelingData.acts;
  assert.equal(acts.length, first ? 10 : 6);
  const visits = acts[0].steps.filter((s, i, a) => !i || s.zoneId !== a[i - 1].zoneId);
  const [start, town, field, next] = visits;
  // Use a different zone from the Coast, which is visited twice in Act 1.
  const later = first ? visits.find(s => s.id === 'a1_tidal_1') : visits[4];
  const at = visit => acts[0].steps.findIndex(s => s.id === visit.id);
  const run = code => js(guide.window, code);
  const progress = () => run('state.completedSteps.size');
  const check = (expression, name) => until(() => run(expression), name);
  const seen = visit => check('state.currentZoneId === ' + JSON.stringify(visit.zoneId), visit.zone);
  const capture = async (w, tag) => {
    if (!process.env.GUIDE_CAPTURE) return;
    await delay(130);
    const image = await w.webContents.capturePage();
    fs.writeFileSync(join(process.env.GUIDE_CAPTURE, game + '-' + tag + '.png'), image.toPNG());
  };

  // The guide opens before the game has written the selected file.
  guide.show();
  await check('typeof trackingReady !== "undefined" && trackingReady && !!document.querySelector(".leveling-group")', 'guide');
  await check('tracking.phase === "missing"', 'missing log');
  await capture(guide.window, 'missing');
  fs.mkdirSync(join(dir, 'logs'), { recursive: true });
  fs.writeFileSync(log, gen(start.zoneId) + points + weaponSet);
  await seen(start);
  assert.ok(await run('grantBox.hidden && !collectedRewards.size'), 'startup never replays a historic reward');
  assert.equal(await progress(), 0);
  fs.appendFileSync(log, enter(town.zone));
  await seen(town);
  assert.equal(await progress(), at(town));
  fs.appendFileSync(log, gen(town.zoneId) + stamp + '[INFO Client 314] #Player: ' + enter(field.zone));
  await delay(700);
  await seen(town);
  assert.equal(await progress(), at(town));
  const nextLine = gen(field.zoneId);
  fs.appendFileSync(log, nextLine.slice(0, -12));
  await delay(650);
  assert.equal(await progress(), at(town));
  fs.appendFileSync(log, nextLine.slice(-12));
  await seen(field);
  assert.equal(await progress(), at(field));
  await capture(guide.window, 'current');
  console.log('PASS late log, named entry, duplicate, chat and split write');

  // Exercise actual settings controls, with just the OS chooser stubbed.
  await run('document.getElementById("zoneStatus").click()');
  let options;
  await until(async () => {
    options = BrowserWindow.getAllWindows().find(w => w !== guide.window);
    return options && !options.webContents.isLoading() &&
      js(options, '!!document.querySelector("#tab-integration.active #clientTracking")');
  }, 'Integration settings');
  await capture(options, 'settings');
  fs.mkdirSync(join(dir, 'manual', 'logs'), { recursive: true });
  fs.writeFileSync(manual, gen(later.zoneId));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [manual] });
  await js(options, 'selectPath()');
  await seen(later);
  assert.equal(await progress(), at(field), 'reading history must not complete quests');
  assert.equal(guide.clientTxtPath, manual);
  assert.equal(settings.get('clientTxtPath' + suffix), manual);
  await until(() => js(options, 'document.getElementById("clientTracking").textContent.includes(' + JSON.stringify(later.zone) + ')'), 'settings detection');
  fs.appendFileSync(log, gen(next.zoneId));
  await delay(750);
  await seen(later);
  await run('document.getElementById("syncZone").click()');
  assert.equal(await run('document.getElementById("zoneSyncPanel").hidden'), false);
  await capture(guide.window, 'sync');
  await run('document.getElementById("cancelZoneSync").click()');
  assert.equal(await progress(), at(field));
  await run('document.getElementById("syncZone").click();document.getElementById("confirmZoneSync").click()');
  assert.equal(await progress(), at(later));
  console.log('PASS Browse, old watcher detached, settings, manual sync and cancel');

  const exe = join(dir, 'PoE.exe');
  fs.writeFileSync(exe, '');
  native.runningGamePath = version => version === game ? exe : null;
  await js(options, 'autoDetectPath()');
  await seen(next);
  assert.equal(guide.clientTxtPath, log);
  assert.equal(await progress(), at(later));
  // Verify live changes while hidden and log rotation.
  guide.hide();
  fs.renameSync(log, log + '.old');
  fs.writeFileSync(log, gen(later.zoneId) + enter(later.zone));
  await seen(later);
  guide.show();
  assert.equal(await progress(), at(later));

  // A replacement can have the same inode and be at least as long as the
  // previous log. In all cases only the latest area is context.
  const replaceLog = (visit, size) => {
    const marker = gen(visit.zoneId);
    fs.writeFileSync(log, ' '.repeat(size - marker.length - 2) + '\r\n' + marker);
  };
  const originalSize = fs.statSync(log).size;
  replaceLog(field, originalSize);
  await seen(field);
  replaceLog(next, originalSize + 10);
  await seen(next);
  fs.renameSync(log, log + '.second');
  fs.writeFileSync(log, visits.map(s => gen(s.zoneId)).join('') + gen(start.zoneId));
  await seen(start);
  assert.equal(await progress(), at(later), 'replacing log must never replay old quests');
  console.log('PASS same-size, longer and imported log replacements');

  const earlier = acts[0].steps.map(s => s.id);
  await run(`(async () => {
    state.completedSteps = new Set(${JSON.stringify(earlier)});
    state.currentActIndex = 1;
    state.actTimers = { 1: 135000 };
    await ipcRenderer.invoke('save-leveling-progress', [...state.completedSteps]);
    saveState();
    render();
  })()`);
  fs.appendFileSync(log, stamp + '[INFO Client 314] : Fleet (Disciple of Varashta) is now level 2\r\n');
  await check('state.characterClass === "Disciple of Varashta" && state.characterLevel === 2', 'multi-word class');
  fs.appendFileSync(log, stamp + '[INFO Client 314] @Sender: Fake (Druid) is now level 98\r\n');
  await delay(650);
  assert.equal(await run('state.characterName'), 'Fleet');
  assert.equal(await progress(), earlier.length);
  assert.equal(await run('syncButton.textContent'), 'New run');
  await run('syncButton.click()');
  await capture(guide.window, 'new-run');
  await run('document.getElementById("cancelZoneSync").click()');
  assert.equal(await progress(), earlier.length);
  assert.equal(settings.get(key).previousRun, undefined);
  await run('syncButton.click();document.getElementById("confirmZoneSync").click()');
  await check('state.currentActIndex === 0 && state.completedSteps.size === 0 && Object.keys(state.actTimers).length === 0', 'confirmed new run');
  assert.equal(await run('state.characterName'), 'Fleet');
  assert.deepEqual(new SettingsService(dir).get(key).previousRun, {currentActIndex: 1, progress: earlier, actTimers:{1:135000}});
  assert.equal(await run('ipcRenderer.invoke("switch-leveling-run", "new")'), false, 'empty run cannot overwrite backup');
  fs.appendFileSync(log, enter(town.zone));
  await seen(town);
  assert.equal(await progress(), at(town));
  await until(() => js(options, '!document.getElementById("returnToRun").disabled'), 'restore control');
  await js(options, `document.querySelector('.tab-button[onclick*="advanced"]').click()`);
  await capture(options, 'restore-run');
  await js(options,'window.confirm = () => false; document.getElementById("returnToRun").click()');
  assert.equal(await progress(), at(town));
  await js(options,'window.confirm = () => true; document.getElementById("returnToRun").click()');
  await check('state.currentActIndex === 1 && state.actTimers[1] === 135000', 'restored act and elapsed time');
  assert.equal(await progress(), earlier.length);
  assert.equal(new SettingsService(dir).get(key).previousRun.progress.length, at(town));
  assert.equal(settings.get(first ? 'levelingWindowPoe2' : 'levelingWindowPoe1')?.previousRun, undefined);
  await js(options, 'switchRun("previous")');
  await check('state.currentActIndex === 0 && state.completedSteps.size === ' + at(town), 'return to new run');
  console.log('PASS multi-word class, cancel, new run, restore and game isolation');
  options.close();
  guide.close();
  await until(() => !guide.window, 'guide closed');
  assert.equal(guide.clientTxtPath, null);
  assert.equal(guide.discoveryTimer, null);
  assert.equal(guide.clientTxtWatchListener, null);
  console.log('PASS Auto Detect, hidden guide, rotation, and watcher cleanup');
  guide.show();
  await check('typeof trackingReady !== "undefined" && trackingReady && !!document.querySelector(".leveling-group")', 'reopened guide');
  await seen(town);
  assert.equal(await progress(), at(town));
  fs.appendFileSync(log, enter(field.zone));
  await seen(field);
  assert.equal(await progress(), at(field));
  console.log('PASS saved guide reopened and advanced');

  // The guide is deliberately behind. With one step visible, the actual
  // reward task is off screen, and tracking must not advance in Strict mode.
  const objective = acts[0].steps.find(s => s.id === (first ? 'a1_flooded_1' : 'poe2_a1_hunting_2'));
  await run(`Object.assign(state,{groupByZone:false, showOptional:false, showHints:false,
    visibleSteps:1, autoDetectMode:'strict', pobImportCardHidden:true}); render(); true`);
  fs.appendFileSync(log, enter(first ? objective.zone : 'The Hunting Grounds'));
  await seen(objective);
  const text = () => run('document.getElementById("zoneRewards").innerText');
  const bonus = first ? /\+1 passive.*Deep Dweller.*Tarkleigh/s : /\+2 passives.*Crowbell.*Book of Specialisation/s;
  assert.match(await text(), bonus);
  assert.equal(await progress(), at(field));
  assert.equal(await run('document.querySelectorAll(".leveling-group[data-visible=true]").length'), 1);
  await capture(guide.window, 'passive');
  for (const mode of ['minimal', 'ultra', 'normal']) {
    await run(`state.minimalMode = '${mode}'; updateViewMode(); document.getElementById('stepsList').scrollTop = 500; true`);
    assert.match(await text(), bonus);
    const fits = await run(`(() => {
      const box = id => document.getElementById(id).getBoundingClientRect();
      const reward = box('zoneRewards');
      return reward.height > 0 && reward.top >= box('dragHandle').bottom &&
        reward.bottom <= box('stepsList').top && reward.right <= innerWidth && box('stepsList').height > 0;
    })()`);
    assert.ok(fits, 'reward stays between the header and the route in ' + mode);
    await until(() => (guide.ultraHeaderHeight > 0) === (mode === 'ultra'), 'header click-through bounds');
    if (mode === 'ultra') await capture(guide.window, 'passive-ultra');
  }
  // A town is visited many times. Never announce a future hand-in simply
  // because the player went back to town, or a stale bonus in a hideout.
  fs.appendFileSync(log, gen(town.zoneId));
  await seen(town);
  assert.ok(await run('rewardBox.hidden && !rewardBox.textContent'));
  await run(`state.completedSteps.add(${JSON.stringify(objective.id)}); render(); true`);
  fs.appendFileSync(log, gen(objective.zoneId.toUpperCase()));
  await seen(objective);
  assert.match(await text(), bonus, 'crossing a zone boundary cannot confirm a book was used');
  await run(`window.receipts = 0;
    ipcRenderer.on('passive-points-received', () => window.receipts++); true`);
  const book = first ? point : points;
  fs.appendFileSync(log, stamp + '[INFO Client 314] #Player: ' + book + weaponSet + book.slice(0, -7));
  await delay(700);
  assert.ok(await run('grantBox.hidden && !window.receipts'), 'chat, duplicate pool and partial lines ignored');
  fs.appendFileSync(log, book.slice(-7) + (first ? '' : weaponSet));
  await check('!grantBox.hidden', 'live passive gain');
  assert.equal(await run('grantBox.textContent'), first ? 'Received 1 passive skill point' : 'Received 2 passive skill points');
  assert.deepEqual(await run('[window.receipts, collectedRewards.size]'), [1, 0]);
  const collected = objective.zoneReward.id;
  const toggle = 'rewardBox.querySelector("input[data-reward]").click()';
  const status = 'collectedRewards.has(' + JSON.stringify(collected) + ')';
  const before = await progress();
  await capture(guide.window, 'gain');
  await run(toggle);
  await check(status, 'player confirmed a book');
  assert.equal(before, await progress());
  assert.deepEqual(new SettingsService(dir).get(key).collectedRewards, [collected]);
  assert.equal(await run('ipcRenderer.invoke("set-leveling-reward","missing-id",true)'), false);
  await run(`state.minimalMode = 'ultra'; updateViewMode(); true`);
  assert.equal(await run('rewardBox.offsetHeight'), 0, 'confirmed book stays out of the click-through view');
  await run(`state.minimalMode = 'normal'; updateViewMode(); true`);
  assert.equal(await run('ipcRenderer.invoke("switch-leveling-run","new")'), true);
  await check('!collectedRewards.size && grantBox.hidden', 'new run clears receipts and confirmations');
  assert.equal(await run('ipcRenderer.invoke("switch-leveling-run","previous")'), true);
  await check(status, 'reward confirmations belong to each run');
  assert.ok(await run('rewardBox.querySelector("input[data-reward]").checked'));
  await run(toggle);
  await check('!collectedRewards.size', 'undo a reward confirmation');
  assert.match(await text(), bonus);
  fs.appendFileSync(log, enter('A Hideout'));
  await check('tracking.phase === "outside" && rewardBox.hidden && !rewardBox.textContent', 'outside the guide');
  fs.appendFileSync(log, book);
  await check('window.receipts === 2 && !grantBox.hidden', 'a saved book used elsewhere');
  assert.ok(await run('rewardBox.hidden && !collectedRewards.size'), 'no assumed source for a saved book');
  const select = s => run(`Object.assign(state,{autoDetectZones:false,showOptional:true,currentActIndex:0});
    state.completedSteps = new Set(state.levelingData.acts[0].steps.slice(0,${at(s)}).map(x=>x.id)); render(); true`);
  await select(objective);
  assert.match(await text(), /Guide · /);
  assert.match(await text(), bonus);
  assert.ok(await run('grantBox.hidden'));
  const handIn = acts[0].steps.find(s => s.id === (first ? 'a1_town4_1' : 'poe2_a1_town5_2'));
  const pickup = acts[0].steps.find(s => s.zoneReward?.id === handIn.zoneReward.id);
  await select(handIn);
  assert.match(await text(), first ? /Deep Dweller.*Tarkleigh/ : /Una/);
  await run(toggle);
  await check('collectedRewards.size === 1', 'confirmed town hand-in');
  await select(pickup);
  assert.ok(await run('rewardBox.querySelector("input[data-reward]").checked'), 'a pickup and hand-in share one reward');
  await run('ipcRenderer.invoke("reset-leveling-progress")');
  await check('!collectedRewards.size', 'reset removes reward confirmations');
  assert.deepEqual(new SettingsService(dir).get(key).collectedRewards, []);
  console.log('PASS live passive grant, confirmation, undo, runs, saved books, manual mode and hand-ins');
  console.log('PASS field rewards outside route, visibility, repeat visits and all three layouts');
  await checkBuildWindows(settings, key, run);
  guide.close();
  await until(() => !guide.window, 'guide closed after reopen');
}

app.whenReady().then(main).then(() => app.exit(0)).catch(error => {
  console.error('FAIL', error);
  app.exit(1);
});
app.on('quit', () => fs.rmSync(dir, { force: true, recursive: true }));
