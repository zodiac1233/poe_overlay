// Run after staging win-unpacked. Pass the previous verified win-unpacked as argv[2].
// With argv[3] missing, produce the optional helper for NSIS. With argv[3] set,
// pin the completed full setup by digest and build the standalone patch.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { extractFile } = require('@electron/asar');
const { UUID } = require('builder-util-runtime');
const assert = require('node:assert/strict');
const pkg = require('../../package.json');

const ASAR = 'resources/app.asar';
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;

const sha256 = data => createHash('sha256').update(data).digest('hex');
const read = (root, name) => fs.readFileSync(path.join(root, name));
const readAsarMeta = root => JSON.parse(extractFile(path.join(root, ASAR), 'package.json').toString('utf8'));

function compareVersions(a, b) {
  const ma = VERSION_RE.exec(a);
  const mb = VERSION_RE.exec(b);
  assert(ma && mb, `Invalid semver: ${a} vs ${b}`);
  for (let i = 1; i <= 3; i++) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

function inventory(root) {
  return fs.readdirSync(root, { recursive: true }).filter(f => {
    const stat = fs.lstatSync(path.join(root, f));
    assert(!stat.isSymbolicLink(), `Symlink not supported in patchable build: ${f}`);
    return stat.isFile();
  }).map(f => f.split(path.sep).join('/')).sort();
}

function isPatchablePath(relPath) {
  return relPath === ASAR || relPath === 'NOTICE.txt' || /^resources\/(data|price|bundled-images)\//.test(relPath);
}

function inspectPatchEligibility(base, dest, expectedPkg = pkg) {
  const baseAsar = path.join(base, ASAR);
  const destAsar = path.join(dest, ASAR);
  if (!fs.existsSync(baseAsar) || !fs.existsSync(destAsar)) {
    return { eligible: false, reason: 'Missing resources/app.asar in base or target' };
  }
  const baseMeta = readAsarMeta(base);
  const destMeta = readAsarMeta(dest);
  const from = baseMeta.version;
  const to = destMeta.version;
  if (baseMeta.name !== expectedPkg.name || destMeta.name !== expectedPkg.name) {
    return { eligible: false, reason: 'Package name mismatch', from, to };
  }
  if (to !== expectedPkg.version) {
    return { eligible: false, reason: `Target version ${to} does not match package.json ${expectedPkg.version}`, from, to };
  }
  if (!VERSION_RE.test(from) || !VERSION_RE.test(to)) {
    return { eligible: false, reason: `Non-release version string (${from} -> ${to})`, from, to };
  }
  if (compareVersions(from, to) >= 0) {
    return { eligible: false, reason: `Base version ${from} is not older than target ${to}`, from, to };
  }

  const destPaths = inventory(dest);
  const basePaths = inventory(base);
  const baseSet = new Set(basePaths);
  const destSet = new Set(destPaths);
  const added = destPaths.filter(f => !baseSet.has(f));
  const removed = basePaths.filter(f => !destSet.has(f));
  if (added.length || removed.length) {
    return { eligible: false, reason: 'File additions or removals require full setup', from, to, added, removed };
  }
  if (!destSet.has('XileHUD.exe') || !destSet.has(ASAR)) {
    return { eligible: false, reason: 'Missing XileHUD.exe or resources/app.asar', from, to };
  }

  const blockedChanges = [];
  const changed = [];
  const files = [...destPaths.filter(f => f !== ASAR), ASAR].map(f => {
    const oldHash = sha256(read(base, f));
    const current = read(dest, f);
    const nextHash = sha256(current);
    if (oldHash === nextHash) return { path: f, old: oldHash, new: nextHash };
    if (!isPatchablePath(f)) blockedChanges.push(f);
    changed.push({ path: f, size: current.length });
    return { path: f, old: oldHash, new: nextHash, data: current.toString('base64') };
  });

  if (blockedChanges.length) {
    return {
      eligible: false,
      reason: `Runtime or installer change requires full setup: ${blockedChanges.join(', ')}`,
      from, to, blockedChanges,
    };
  }
  if (!files.at(-1).data) {
    return { eligible: false, reason: 'Missing app version change in resources/app.asar', from, to };
  }
  const guid = expectedPkg.build.nsis.guid || UUID.v5(expectedPkg.build.appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
  return { eligible: true, from, to, guid, files, changed };
}

function buildPatchBinary(base, setup, options = {}) {
  const out = options.outDir || path.resolve(__dirname, '../../dist_electron');
  const dest = options.destDir || path.join(out, 'win-unpacked');
  const plan = inspectPatchEligibility(base, dest);
  assert(plan.eligible, plan.reason);
  for (const item of plan.changed) console.log('Patch', item.path, item.size);

  const payload = gzipSync(JSON.stringify({ from: plan.from, to: plan.to, guid: plan.guid, files: plan.files }), { level: 9 });
  const tmp = fs.mkdtempSync(path.join(out, 'patch-build-'));
  try {
    for (const f of ['engine.go', 'main_windows.go', 'progress_windows.go', 'go.mod', 'go.sum', 'engine_test.go']) {
      fs.copyFileSync(path.join(__dirname, f), path.join(tmp, f));
    }
    fs.writeFileSync(path.join(tmp, 'patch.gz'), payload);
    fs.writeFileSync(path.join(tmp, 'payload.go'), 'package main\nimport _ "embed"\n//go:embed patch.gz\nvar payload []byte\n');
    const runGo = (args, env) => execFileSync('go', args, { cwd: tmp, stdio: 'inherit', env: { ...process.env, ...env } });
    runGo(['test', '-count=1', '.'], { PATCH_BASE: base, PATCH_TARGET: dest });
    const exe = setup ? `XileHUD-Patch-${plan.from}-to-${plan.to}.exe` : `XileHUD-fast-${plan.to}.exe`;
    let flags = `-s -w -H=windowsgui -X main.targetVersion=${plan.to}`;
    if (setup) {
      assert.equal(path.basename(setup), `XileHUD-Setup-${plan.to}.exe`);
      flags += ' -X main.setupHash=' + sha256(fs.readFileSync(setup));
    }
    const outputPath = path.join(out, exe);
    runGo(['build', '-trimpath', '-buildvcs=false', '-ldflags', flags, '-o', outputPath, '.'],
      { GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' });
    const size = fs.statSync(outputPath).size;
    console.log(exe, size);
    return { exe, outputPath, size, from: plan.from, to: plan.to, changed: plan.changed };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { compareVersions, isPatchablePath, inspectPatchEligibility, buildPatchBinary };

if (require.main === module) {
  const base = path.resolve(process.argv[2]);
  const setup = process.argv[3] ? path.resolve(process.argv[3]) : undefined;
  buildPatchBinary(base, setup);
}
