// Package Windows x64 Setup and, whenever the previous published GitHub release
// is app-compatible, embed the fast patch worker inside Setup and produce the
// matching standalone patch installer.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load } = require('js-yaml');
const pkg = require('../package.json');
const { compareVersions, inspectPatchEligibility, buildPatchBinary } = require('./patch/build.cjs');
const { extractSetup } = require('./patch/extractSetup.cjs');

// Keep the Electron launcher version metadata byte-identical to GitHub v0.7.32
// across app-only releases so XileHUD.exe stays unchanged and fast-patchable.
// Update this only when intentionally changing the Electron runtime/launcher.
const PINNED_LAUNCHER_VERSION = '0.7.32';
const VERSION_RE = /^v?(\d+\.\d+\.\d+)$/;

const sha256 = data => createHash('sha256').update(data).digest('hex');
const sha512Base64 = data => createHash('sha512').update(data).digest('base64');

function resolveRepo(homepage = pkg.homepage) {
  if (process.env.GH_REPO) return process.env.GH_REPO;
  const pathname = new URL(homepage).pathname.replace(/^\/+|\/+$/g, '');
  assert.match(pathname, /^[^/]+\/[^/]+$/, `Invalid repository URL: ${homepage}`);
  return pathname;
}

function selectPreviousRelease(releases, targetVersion) {
  let best = null;
  for (const rel of releases) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const match = VERSION_RE.exec(String(rel.tag_name || '').trim());
    if (!match) continue;
    const version = match[1];
    if (compareVersions(version, targetVersion) >= 0) continue;
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const installerName = `XileHUD-Setup-${version}.exe`;
    const installer = assets.find(a => a?.name === installerName && a?.browser_download_url);
    const latestYml = assets.find(a => a?.name === 'latest.yml' && a?.browser_download_url);
    if (!installer || !latestYml) continue;
    const sha256Sums = assets.find(a => a?.name === 'SHA256SUMS.txt' && a?.browser_download_url) || null;
    if (!best || compareVersions(version, best.version) > 0) {
      best = { version, tag: rel.tag_name, installerName, installer, latestYml, sha256Sums };
    }
  }
  return best;
}

function verifyDownloadedSetup(bytes, latestYamlText, sha256SumsText, installerName, expectedVersion) {
  const latest = load(latestYamlText);
  assert.equal(latest?.version, expectedVersion, `Previous latest.yml version mismatch for ${installerName}`);
  assert.equal(latest?.path, installerName, `Previous latest.yml path mismatch for ${installerName}`);
  const fileEntry = Array.isArray(latest?.files) ? latest.files.find(f => f?.url === installerName) : null;
  assert.ok(fileEntry, `Previous latest.yml missing file entry for ${installerName}`);
  assert.equal(bytes.length, fileEntry.size, `Size mismatch for ${installerName}`);
  assert.equal(sha512Base64(bytes), fileEntry.sha512, `SHA-512 mismatch for ${installerName}`);
  if (sha256SumsText) {
    const line = sha256SumsText.split(/\r?\n/).find(entry => {
      const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(entry.trim());
      return m && m[2].trim() === installerName;
    });
    assert.ok(line, `Previous SHA256SUMS.txt missing entry for ${installerName}`);
    const expectedSha256 = line.trim().slice(0, 64).toLowerCase();
    assert.equal(sha256(bytes), expectedSha256, `SHA-256 mismatch for ${installerName}`);
  }
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json();
}

async function fetchBuffer(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchPreviousBase(repo, targetVersion, tmpRoot) {
  const apiHeaders = {
    'User-Agent': 'XileHUD-Release-Builder',
    Accept: 'application/vnd.github+json',
  };
  if (process.env.GH_TOKEN) apiHeaders.Authorization = `Bearer ${process.env.GH_TOKEN}`;

  const releases = await fetchJson(`https://api.github.com/repos/${repo}/releases?per_page=20`, apiHeaders);
  const previous = selectPreviousRelease(releases, targetVersion);
  if (!previous) {
    console.log(`No previous published release older than ${targetVersion} found in ${repo}; building full Setup only.`);
    return null;
  }

  console.log(`Downloading previous release ${previous.tag} (${previous.installerName}) for fast patch check...`);
  const dlHeaders = { 'User-Agent': 'XileHUD-Release-Builder' };
  const [latestText, setupBytes, sumsText] = await Promise.all([
    fetchBuffer(previous.latestYml.browser_download_url, dlHeaders).then(b => b.toString('utf8')),
    fetchBuffer(previous.installer.browser_download_url, dlHeaders),
    previous.sha256Sums
      ? fetchBuffer(previous.sha256Sums.browser_download_url, dlHeaders).then(b => b.toString('utf8'))
      : Promise.resolve(null),
  ]);
  verifyDownloadedSetup(setupBytes, latestText, sumsText, previous.installerName, previous.version);

  const setupPath = path.join(tmpRoot, previous.installerName);
  const baseDir = path.join(tmpRoot, 'base');
  fs.writeFileSync(setupPath, setupBytes);
  const extracted = extractSetup(setupPath, baseDir);
  assert.equal(extracted.version, previous.version, 'Extracted previous installer version mismatch');
  console.log(`Verified and extracted previous base ${extracted.version} (${extracted.fileCount} files)`);
  return { version: previous.version, dir: baseDir };
}

function rceditArgsForLauncher(exePath, rootDir = path.resolve(__dirname, '..')) {
  const company = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
  const args = [
    path.resolve(exePath),
    '--set-version-string', 'FileDescription', pkg.build.productName,
    '--set-version-string', 'ProductName', pkg.build.productName,
    '--set-version-string', 'LegalCopyright', pkg.build.copyright,
    '--set-file-version', PINNED_LAUNCHER_VERSION,
    '--set-product-version', `${PINNED_LAUNCHER_VERSION}.0`,
    '--set-version-string', 'InternalName', pkg.build.productName,
    '--set-version-string', 'OriginalFilename', '',
  ];
  if (company) args.push('--set-version-string', 'CompanyName', company);
  if (pkg.build.win?.icon) args.push('--set-icon', path.resolve(rootDir, pkg.build.win.icon));
  return args;
}

async function brandWindowsLauncher(appDir, rootDir) {
  const exePath = path.join(appDir, `${pkg.build.productName}.exe`);
  if (process.platform === 'win32') {
    const { executeAppBuilder } = require('builder-util');
    await executeAppBuilder(['rcedit', '--args', JSON.stringify(rceditArgsForLauncher(exePath, rootDir))], undefined, {}, 3);
    console.log(`Branded ${path.basename(exePath)} with pinned launcher version ${PINNED_LAUNCHER_VERSION}`);
    return;
  }
  const brandScript = path.join(rootDir, 'tools/windows/brand.mjs');
  execFileSync(process.execPath, [brandScript], { cwd: rootDir, stdio: 'inherit' });
}

function verifyStandalonePatch(patchPath, setupPath) {
  const patchBytes = fs.readFileSync(patchPath);
  assert.equal(patchBytes.toString('ascii', 0, 2), 'MZ', 'Standalone patch missing MZ header');
  const peOffset = patchBytes.readUInt32LE(0x3c);
  assert.equal(patchBytes.toString('ascii', peOffset, peOffset + 4), 'PE\0\0', 'Standalone patch missing PE header');
  assert.equal(patchBytes.readUInt16LE(peOffset + 4), 0x8664, 'Standalone patch is not x64');
  const setupDigest = sha256(fs.readFileSync(setupPath));
  assert(patchBytes.includes(Buffer.from(setupDigest, 'ascii')), 'Standalone patch missing pinned Setup SHA-256');
}

function writeGitHubOutputs(values) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) return;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v ?? ''}\n`).join('');
  fs.appendFileSync(outputFile, lines);
}

function parseCliArgs(argv) {
  let baseDir = null;
  let noPatch = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base' && argv[i + 1]) {
      baseDir = path.resolve(argv[++i]);
    } else if (argv[i] === '--no-patch') {
      noPatch = true;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return { baseDir, noPatch };
}

async function main() {
  const rootDir = path.resolve(__dirname, '..');
  const outDir = path.join(rootDir, 'dist_electron');
  const appDir = path.join(outDir, 'win-unpacked');
  const releaseAssetsDir = path.join(outDir, 'release-assets');
  const { baseDir: explicitBase, noPatch } = parseCliArgs(process.argv.slice(2));
  const builderCli = require.resolve('electron-builder/cli.js');
  const sharedEnv = {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    XILEHUD_OPTIMIZED_ART: process.env.XILEHUD_OPTIMIZED_ART || path.join(rootDir, 'tools/windows/artwork'),
    XILEHUD_ART_BATCHES: process.env.XILEHUD_ART_BATCHES || path.join(rootDir, 'tools/windows/art-batches.json'),
  };
  assert(fs.existsSync(sharedEnv.XILEHUD_OPTIMIZED_ART), `Missing artwork directory: ${sharedEnv.XILEHUD_OPTIMIZED_ART}`);
  assert(fs.existsSync(sharedEnv.XILEHUD_ART_BATCHES), `Missing artwork batches: ${sharedEnv.XILEHUD_ART_BATCHES}`);

  const runNode = (args, extraEnv = {}) => execFileSync(process.execPath, args, {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...sharedEnv, ...extraEnv },
  });

  // Pass 1: stage win-unpacked with app-update.yml, pinned launcher and elevate.exe.
  runNode([
    builderCli, '--dir', '--win', '--x64', '--publish', 'never',
    '-c.afterPack=tools/windows/update.cjs',
    '-c.win.signAndEditExecutable=false',
  ]);
  await brandWindowsLauncher(appDir, rootDir);

  const { NSIS_PATH, NsisTargetOptions } = require('app-builder-lib/out/targets/nsis/nsisUtil');
  NsisTargetOptions.resolve({});
  fs.copyFileSync(path.join(await NSIS_PATH(), 'elevate.exe'), path.join(appDir, 'resources/elevate.exe'));
  assert(fs.existsSync(path.join(appDir, 'NOTICE.txt')), 'Missing NOTICE.txt in win-unpacked');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-release-'));
  let fastPatch = false;
  let patchFrom = '';
  let patchFile = '';
  let baseDir = explicitBase;
  try {
    if (!noPatch) {
      if (!baseDir) {
        const fetched = await fetchPreviousBase(resolveRepo(), pkg.version, tmpRoot);
        if (fetched) baseDir = fetched.dir;
      }
      if (baseDir) {
        const eligibility = inspectPatchEligibility(baseDir, appDir);
        if (eligibility.eligible) {
          console.log(`Fast patch eligible from ${eligibility.from} to ${eligibility.to} (${eligibility.changed.length} changed file(s))`);
          buildPatchBinary(baseDir, undefined, { outDir, destDir: appDir });
          fastPatch = true;
          patchFrom = eligibility.from;
        } else {
          console.log(`Skipping fast patch: ${eligibility.reason}`);
          if (eligibility.added?.length) console.log('  Added:', eligibility.added.join(', '));
          if (eligibility.removed?.length) console.log('  Removed:', eligibility.removed.join(', '));
          if (eligibility.blockedChanges?.length) console.log('  Blocked:', eligibility.blockedChanges.join(', '));
        }
      }
    }

    // Pass 2: wrap win-unpacked into the final NSIS Setup (embedding fast worker when eligible).
    const preload = process.platform === 'linux' ? ['--require', path.join(rootDir, 'tools/windows/nsis-linux.cjs')] : [];
    const nsisEnv = fastPatch ? { XILEHUD_FAST_SETUP: '1' } : { XILEHUD_FAST_SETUP: '0' };
    runNode([
      ...preload, builderCli, '--win', 'nsis', '--x64', '--publish', 'never',
      '-c.win.signAndEditExecutable=false',
      '--prepackaged', appDir,
    ], nsisEnv);

    // Verify Setup, blockmap, latest.yml, extracted files, and embedded fast worker.
    runNode([path.join(rootDir, 'build/verifyRelease.cjs')], nsisEnv);

    const installerName = `XileHUD-Setup-${pkg.version}.exe`;
    const setupPath = path.join(outDir, installerName);
    fs.rmSync(releaseAssetsDir, { recursive: true, force: true });
    fs.mkdirSync(releaseAssetsDir, { recursive: true });
    for (const name of [installerName, `${installerName}.blockmap`, 'latest.yml']) {
      fs.copyFileSync(path.join(outDir, name), path.join(releaseAssetsDir, name));
    }

    if (fastPatch) {
      const standalone = buildPatchBinary(baseDir, setupPath, { outDir, destDir: appDir });
      verifyStandalonePatch(standalone.outputPath, setupPath);
      patchFile = standalone.exe;
      fs.copyFileSync(standalone.outputPath, path.join(releaseAssetsDir, patchFile));
      fs.copyFileSync(path.join(rootDir, 'build/patch/LICENSE-Go.txt'), path.join(releaseAssetsDir, 'LICENSE-Go.txt'));
    }

    writeGitHubOutputs({ fast_patch: String(fastPatch), patch_from: patchFrom, patch_file: patchFile });
    console.log(`Staged release assets in ${releaseAssetsDir}:`, fs.readdirSync(releaseAssetsDir).sort().join(', '));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

module.exports = {
  PINNED_LAUNCHER_VERSION,
  resolveRepo,
  selectPreviousRelease,
  verifyDownloadedSetup,
  rceditArgsForLauncher,
  verifyStandalonePatch,
};

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exitCode = 1;
  });
}
