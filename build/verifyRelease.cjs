// Check the same files that GitHub will serve to electron-updater.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { load } = require('js-yaml');
const { version, homepage } = require('../package.json');

const dir = join(__dirname, '..', 'dist_electron');
const installer = `XileHUD-Setup-${version}.exe`;
const feed = load(readFileSync(join(dir, 'win-unpacked/resources/app-update.yml'), 'utf8'));
assert.equal(feed.provider, 'github');
assert.equal(`https://github.com/${feed.owner}/${feed.repo}`, homepage);
const latest = load(readFileSync(join(dir, 'latest.yml'), 'utf8'));
assert.equal(latest.version, version);
assert.equal(latest.path, installer);
assert.equal(latest.files.length, 1);
const [file] = latest.files;
assert.equal(file.url, installer);
const bytes = readFileSync(join(dir, installer));
assert.equal(bytes.toString('ascii', 0, 2), 'MZ');
assert.equal(file.size, bytes.length);
assert.equal(file.sha512, createHash('sha512').update(bytes).digest('base64'));
assert.equal(latest.sha512, file.sha512);
assert.ok(statSync(join(dir, installer + '.blockmap')).size > 0, 'Empty block map');
console.log(`Verified ${installer}, block map and updater metadata for ${homepage}`);
