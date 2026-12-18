// Run with node --test tests/patchRelease.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPackage } = require('@electron/asar');
const { dump } = require('js-yaml');
const pkg = require('../package.json');
const { compareVersions, inspectPatchEligibility } = require('../build/patch/build.cjs');
const {
  PINNED_LAUNCHER_VERSION,
  selectPreviousRelease,
  verifyDownloadedSetup,
  rceditArgsForLauncher,
} = require('../build/releaseWindows.cjs');

async function makeFakeApp(root, version, overrides = {}) {
  fs.mkdirSync(path.join(root, 'resources', 'price'), { recursive: true });
  fs.writeFileSync(path.join(root, 'XileHUD.exe'), overrides.exe ?? 'launcher-bytes');
  fs.writeFileSync(path.join(root, 'NOTICE.txt'), overrides.notice ?? `XileHUD ${version}`);
  fs.writeFileSync(path.join(root, 'resources', 'elevate.exe'), overrides.elevate ?? 'elevate-bytes');
  fs.writeFileSync(path.join(root, 'resources', 'price', 'catalog.json'), overrides.price ?? '{}');
  if (overrides.extraFile) {
    fs.writeFileSync(path.join(root, overrides.extraFile), 'extra');
  }
  const asarSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-asar-src-'));
  try {
    fs.writeFileSync(path.join(asarSrc, 'package.json'), JSON.stringify({ name: pkg.name, version }));
    fs.writeFileSync(path.join(asarSrc, 'main.js'), overrides.mainJs ?? `// ${version}`);
    await createPackage(asarSrc, path.join(root, 'resources', 'app.asar'));
  } finally {
    fs.rmSync(asarSrc, { recursive: true, force: true });
  }
}

test('compareVersions orders multi-digit semver segments numerically', () => {
  assert.ok(compareVersions('0.7.9', '0.7.10') < 0);
  assert.ok(compareVersions('0.7.32', '0.7.33') < 0);
  assert.ok(compareVersions('0.9.9', '0.10.0') < 0);
  assert.equal(compareVersions('0.7.32', '0.7.32'), 0);
  assert.ok(compareVersions('0.7.33', '0.7.32') > 0);
});

test('inspectPatchEligibility approves app-only diffs and rejects layout or runtime changes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-patch-elig-'));
  const targetPkg = { ...pkg, version: '0.7.33' };
  try {
    const base = path.join(tmp, 'base');
    const good = path.join(tmp, 'good');
    await makeFakeApp(base, '0.7.32');
    await makeFakeApp(good, '0.7.33', { price: '{"v":2}' });

    const plan = inspectPatchEligibility(base, good, targetPkg);
    assert.equal(plan.eligible, true);
    assert.equal(plan.from, '0.7.32');
    assert.equal(plan.to, '0.7.33');
    assert.equal(plan.files.at(-1).path, 'resources/app.asar');
    assert.deepEqual(
      plan.changed.map(c => c.path).sort(),
      ['NOTICE.txt', 'resources/app.asar', 'resources/price/catalog.json'],
    );

    const runtimeChanged = path.join(tmp, 'runtime');
    await makeFakeApp(runtimeChanged, '0.7.33', { exe: 'new-electron-launcher' });
    const blocked = inspectPatchEligibility(base, runtimeChanged, targetPkg);
    assert.equal(blocked.eligible, false);
    assert.deepEqual(blocked.blockedChanges, ['XileHUD.exe']);

    const addedFile = path.join(tmp, 'added');
    await makeFakeApp(addedFile, '0.7.33', { extraFile: 'new-dll.dll' });
    const layout = inspectPatchEligibility(base, addedFile, targetPkg);
    assert.equal(layout.eligible, false);
    assert.deepEqual(layout.added, ['new-dll.dll']);

    const sameVersion = inspectPatchEligibility(good, good, targetPkg);
    assert.equal(sameVersion.eligible, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('selectPreviousRelease chooses the highest older published release with required assets', () => {
  const mk = (tag, opts = {}) => ({
    tag_name: tag,
    draft: Boolean(opts.draft),
    prerelease: Boolean(opts.prerelease),
    assets: opts.assets ?? [
      { name: 'latest.yml', browser_download_url: `https://example.test/${tag}/latest.yml` },
      { name: `XileHUD-Setup-${tag.replace(/^v/, '')}.exe`, browser_download_url: `https://example.test/${tag}/setup.exe` },
      { name: 'SHA256SUMS.txt', browser_download_url: `https://example.test/${tag}/SHA256SUMS.txt` },
    ],
  });
  const picked = selectPreviousRelease([
    mk('v0.7.34'),
    mk('v0.7.33'),
    mk('v0.7.32', { draft: true }),
    mk('v0.7.32', { prerelease: true }),
    mk('v0.7.31', { assets: [{ name: 'latest.yml', browser_download_url: 'https://example.test/latest.yml' }] }),
    mk('v0.7.29'),
    mk('v0.7.30'),
    mk('untagged-abc123'),
  ], '0.7.33');
  assert.equal(picked?.version, '0.7.30');
  assert.equal(picked?.installerName, 'XileHUD-Setup-0.7.30.exe');
  assert.ok(picked?.sha256Sums);
});

test('verifyDownloadedSetup enforces latest.yml SHA-512, size, version and SHA256SUMS.txt', () => {
  const bytes = Buffer.from('MZfake-setup-bytes-for-hash-check');
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const name = 'XileHUD-Setup-0.7.32.exe';
  const yml = dump({ version: '0.7.32', path: name, sha512, files: [{ url: name, sha512, size: bytes.length }] });
  const sums = `${sha256}  ${name}\n`;

  assert.doesNotThrow(() => verifyDownloadedSetup(bytes, yml, sums, name, '0.7.32'));
  assert.doesNotThrow(() => verifyDownloadedSetup(bytes, yml, null, name, '0.7.32'));
  assert.throws(() => verifyDownloadedSetup(Buffer.from('corrupt'), yml, sums, name, '0.7.32'));
  assert.throws(() => verifyDownloadedSetup(bytes, yml, `${'0'.repeat(64)}  ${name}\n`, name, '0.7.32'));
  assert.throws(() => verifyDownloadedSetup(bytes, yml, `${sha256}  other.exe\n`, name, '0.7.32'));
  assert.throws(() => verifyDownloadedSetup(bytes, yml, sums, name, '0.7.31'));
});

test('rceditArgsForLauncher pins launcher version metadata for byte-stable XileHUD.exe', () => {
  const args = rceditArgsForLauncher('/tmp/XileHUD.exe');
  const fv = args.indexOf('--set-file-version');
  const pv = args.indexOf('--set-product-version');
  assert.ok(fv > 0 && pv > 0);
  assert.equal(args[fv + 1], PINNED_LAUNCHER_VERSION);
  assert.equal(args[pv + 1], `${PINNED_LAUNCHER_VERSION}.0`);
  assert.ok(args.includes('--set-icon'));
});

test('NSIS script and GitHub workflow wire fast patching for updater and manual installs', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installProgress.nsh'), 'utf8');
  assert.match(nsh, /!if "\$%XILEHUD_FAST_SETUP%" == "1"/);
  assert.match(nsh, /--updated/);
  assert.match(nsh, /--silent/);
  assert.match(nsh, /\/FULL/);
  assert.match(nsh, /APP_INSTALLER_STORE_FILE/);
  assert.match(nsh, /current\.blockmap/);
  // Fast setup must no longer exclude electron-updater (--updated) or silent installs.
  const fastBlock = nsh.slice(nsh.indexOf('!if "$%XILEHUD_FAST_SETUP%"'), nsh.indexOf('!endif'));
  assert.doesNotMatch(fastBlock, /\$\{AndIfNot\}\s+\$\{isUpdated\}/);

  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(workflow, /actions\/setup-go@[0-9a-f]{40}/);
  assert.match(workflow, /go-version-file:\s*build\/patch\/go\.mod/);
  assert.match(workflow, /go test -count=1 \.\//);
  assert.match(workflow, /node build\/releaseWindows\.cjs/);
  assert.match(workflow, /dist_electron\/release-assets\//);
  assert.match(workflow, /XileHUD-Patch-\*-to-/);
  assert.match(workflow, /LICENSE-Go\.txt/);
  assert.doesNotMatch(workflow, /XileHUD-fast-/);
});
