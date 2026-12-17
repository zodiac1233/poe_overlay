// Include an optional manual patch and keep electron-updater on regular NSIS.
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { version } = require('../../package.json');
const { NSIS_PATH } = require('app-builder-lib/out/targets/nsis/nsisUtil');
async function paired() {
  const base = path.resolve(process.argv[2]);
  const build = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' });
  const app = 'dist_electron/win-unpacked';
  // The two-pass builder copies this file only during its final NSIS stage.
  const dir = process.env.ELECTRON_BUILDER_NSIS_DIR;
  if (!dir) throw new Error('Set ELECTRON_BUILDER_NSIS_DIR to electron-builder NSIS 3.0.4.1.');
  fs.copyFileSync(path.join(await NSIS_PATH(), 'elevate.exe'), path.join(app, 'resources/elevate.exe'));
  build('build/patch/build.cjs', base);
  process.env.XILEHUD_FAST_SETUP = '1';
  const preload = process.platform === 'linux' ? ['--require', path.resolve('tools/windows/nsis-linux.cjs')] : [];
  build(...preload, require.resolve('electron-builder/cli.js'), '--win','nsis','--x64','--publish','never',
    '-c.win.signAndEditExecutable=false','--prepackaged',app);
  build('build/verifyRelease.cjs');
  build('build/patch/build.cjs', base, `dist_electron/XileHUD-Setup-${version}.exe`);
}
paired().catch(e=>{ console.error(e);process.exitCode=1; });
