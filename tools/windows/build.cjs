// Run from the project root. Rebuild the unsigned app, then wrap it in NSIS.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const builder = require.resolve('electron-builder/cli.js');
const app = 'dist_electron/win-unpacked';
const flags = ['--x64', '--publish', 'never', '-c.win.signAndEditExecutable=false'];
const run = args => execFileSync(process.execPath, args, {
  stdio: 'inherit',
  env: { ...process.env, XILEHUD_OPTIMIZED_ART: path.join(__dirname, 'artwork'), XILEHUD_ART_BATCHES: path.join(__dirname, 'art-batches.json'), CSC_IDENTITY_AUTO_DISCOVERY: 'false' }
});
run([builder, '--dir', '--win', '-c.afterPack=tools/windows/update.cjs', ...flags]);
run([path.join(__dirname, 'brand.mjs')]);
fs.copyFileSync('LICENSE', path.join(app, 'LICENSE.XileHUD.txt'));
fs.copyFileSync('data/poe2/LICENSE-PoB.txt', path.join(app, 'LICENSE-PoB.txt'));
fs.copyFileSync('tools/windows/NOTICE.txt', path.join(app, 'NOTICE.txt'));
if (process.argv[2]) {
  run([path.resolve('build/patch/paired.cjs'), process.argv[2]]);
} else {
  const preload = process.platform === 'linux' ? ['--require', path.join(__dirname, 'nsis-linux.cjs')] : [];
  run([...preload, builder, '--win', 'nsis', ...flags, '--prepackaged', app]);
}
