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
const out = path.resolve(__dirname, '../../dist_electron');
const dest = path.join(out, 'win-unpacked');
const base = path.resolve(process.argv[2]);
const setup = process.argv[3];
const asar = 'resources/app.asar';
const hash = data => createHash('sha256').update(data).digest('hex');
const read = (root, name) => fs.readFileSync(path.join(root, name));
const meta = root => JSON.parse(extractFile(path.join(root, asar), 'package.json'));
const { version: from, name } = meta(base);
const { version: to } = meta(dest);
assert.equal(name, pkg.name);
assert.equal(meta(dest).name, name);
assert.equal(to, pkg.version);
assert.match(from, /^\d+\.\d+\.\d+$/);
assert.match(to, /^\d+\.\d+\.\d+$/);
assert(from.localeCompare(to, 'en', { numeric: true }) < 0);
const guid = pkg.build.nsis.guid || UUID.v5(pkg.build.appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
const inventory = root => fs.readdirSync(root, { recursive: true }).filter(f => {
  const stat = fs.lstatSync(path.join(root, f));
  assert(!stat.isSymbolicLink());
  return stat.isFile();
}).map(f => f.split(path.sep).join('/')).sort();
const paths = inventory(dest);
assert.deepEqual(paths, inventory(base), 'File additions or removals require full setup');
assert(paths.includes('XileHUD.exe') && paths.includes(asar));
const files = [...paths.filter(f => f !== asar), asar].map(f => {
  const old = hash(read(base, f));
  const current = read(dest, f);
  const next = hash(current);
  if (old === next) return { path: f, old, new: next };
  assert(f === asar || f === 'NOTICE.txt' || /^resources\/(data|price|bundled-images)\//.test(f),
    'Runtime or installer change requires full setup: ' + f);
  console.log('Patch', f, current.length);
  return { path: f, old, new: next, data: current.toString('base64') };
});
assert(files.at(-1).data, 'Missing app version change');
const payload = gzipSync(JSON.stringify({ from, to, guid, files }), { level: 9 });
const tmp = fs.mkdtempSync(path.join(out, 'patch-build-'));
try {
  for (const f of ['engine.go','main_windows.go','progress_windows.go','go.mod','go.sum','engine_test.go']) {
    fs.copyFileSync(path.join(__dirname, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'patch.gz'), payload);
  fs.writeFileSync(path.join(tmp, 'payload.go'), 'package main\nimport _ "embed"\n//go:embed patch.gz\nvar payload []byte\n');
  const build = (args, env) => execFileSync('go', args, { cwd: tmp, stdio: 'inherit', env: { ...process.env, ...env } });
  build(['test', '-count=1', '.'], { PATCH_BASE: base, PATCH_TARGET: dest });
  const exe = setup ? `XileHUD-Patch-${from}-to-${to}.exe` : `XileHUD-fast-${to}.exe`;
  let flags = `-s -w -H=windowsgui -X main.targetVersion=${to}`;
  if (setup) {
    assert.equal(path.basename(setup), `XileHUD-Setup-${to}.exe`);
    flags += ' -X main.setupHash=' + hash(fs.readFileSync(setup));
  }
  build(['build','-trimpath','-buildvcs=false','-ldflags',flags,'-o',path.join(out,exe),'.'],
    { GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' });
  console.log(exe, fs.statSync(path.join(out, exe)).size);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
