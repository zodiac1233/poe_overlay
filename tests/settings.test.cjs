require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { SettingsService } = require('../src/main/services/settingsService.ts');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('related preferences are replaced in one write and clearing one game preserves the other', t => {
  const dir = scratch(t);
  const settings = new SettingsService(dir);
  settings.set('merchantHistoryLeaguePoe1', 'Standard');
  const writes = t.mock.method(fs, 'writeFileSync');
  settings.setMany({ merchantHistoryLeaguePoe2: 'Hardcore', merchantHistoryLeagueSourcePoe2: 'manual' });
  assert.equal(writes.mock.callCount(), 1);
  const saved = new SettingsService(dir);
  assert.equal(saved.get('merchantHistoryLeaguePoe2'), 'Hardcore');
  assert.equal(saved.get('merchantHistoryLeagueSourcePoe2'), 'manual');
  saved.setMany({ merchantHistoryLeaguePoe2: undefined, merchantHistoryLeagueSourcePoe2: undefined });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'))), { merchantHistoryLeaguePoe1:'Standard' });
});

test('failed replacement keeps the last valid file and later saves can retry', t => {
  const dir = scratch(t);
  const settings = new SettingsService(dir);
  settings.set('fontSize', 120);
  const fail = t.mock.method(fs, 'renameSync', () => { throw Error('busy'); });
  const errors = t.mock.method(console, 'error', () => {});
  settings.set('fontSize', 130);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(new SettingsService(dir).get('fontSize'), 120);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  fail.mock.restore();
  settings.set('fontSize', 130);
  assert.equal(new SettingsService(dir).get('fontSize'), 130);
});

test('non-object settings cannot break initialization or silently lose preferences', t => {
  const dir = scratch(t);
  t.mock.method(console, 'warn', () => {});
  for (const value of ['null','[]','42']) {
    fs.writeFileSync(path.join(dir, 'settings.json'), value);
    const settings = new SettingsService(dir);
    settings.set('fontSize', 110);
    assert.equal(new SettingsService(dir).get('fontSize'), 110);
  }
});
