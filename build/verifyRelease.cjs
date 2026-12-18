// Check the same files that GitHub will serve to electron-updater.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const { join, sep } = require('node:path');
const { load } = require('js-yaml');
const { version, homepage } = require('../package.json');
const { extractSetup, findEmbeddedFile } = require('./patch/extractSetup.cjs');

const sha256 = data => createHash('sha256').update(data).digest('hex');

function directoryManifest(root) {
  const entries = fs.readdirSync(root, { recursive: true })
    .filter(f => fs.lstatSync(join(root, f)).isFile())
    .map(f => f.split(sep).join('/'))
    .sort();
  return Object.fromEntries(entries.map(f => [f, sha256(fs.readFileSync(join(root, f)))]));
}

const dir = join(__dirname, '..', 'dist_electron');
const installer = `XileHUD-Setup-${version}.exe`;
const installerPath = join(dir, installer);
const unpacked = join(dir, 'win-unpacked');
const feed = load(fs.readFileSync(join(unpacked, 'resources/app-update.yml'), 'utf8'));
assert.equal(feed.provider, 'github');
assert.equal(`https://github.com/${feed.owner}/${feed.repo}`, homepage);
const latest = load(fs.readFileSync(join(dir, 'latest.yml'), 'utf8'));
assert.equal(latest.version, version);
assert.equal(latest.path, installer);
assert.equal(latest.files.length, 1);
const [file] = latest.files;
assert.equal(file.url, installer);
const bytes = fs.readFileSync(installerPath);
assert.equal(bytes.toString('ascii', 0, 2), 'MZ');
assert.equal(file.size, bytes.length);
assert.equal(file.sha512, createHash('sha512').update(bytes).digest('base64'));
assert.equal(latest.sha512, file.sha512);
assert.ok(fs.statSync(join(dir, installer + '.blockmap')).size > 0, 'Empty block map');

// Verify the NSIS installer extracts to the exact staged application tree.
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'xilehud-verify-'));
try {
  extractSetup(installerPath, tmp);
  assert.deepEqual(directoryManifest(tmp), directoryManifest(unpacked), 'Extracted Setup files do not match win-unpacked');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (process.env.XILEHUD_FAST_SETUP === '1') {
  const workerPath = join(dir, `XileHUD-fast-${version}.exe`);
  const expected = sha256(fs.readFileSync(workerPath));
  const embedded = findEmbeddedFile(installerPath, 'xile-patch.exe');
  assert.ok(embedded, 'Paired Setup is missing embedded xile-patch.exe');
  assert.equal(sha256(embedded), expected, 'Embedded xile-patch.exe digest mismatch');
  console.log(`Verified embedded fast patch worker (${embedded.length} bytes)`);
}

console.log(`Verified ${installer}, block map and updater metadata for ${homepage}`);
