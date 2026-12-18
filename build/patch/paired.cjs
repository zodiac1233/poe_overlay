// Build a paired Setup (embedding the fast patcher) and standalone patch.
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { version } = require('../../package.json');
const { NSIS_PATH, NsisTargetOptions } = require('app-builder-lib/out/targets/nsis/nsisUtil');
async function paired() {
  const base = path.resolve(process.argv[2]);
  const build = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' });
  const app = 'dist_electron/win-unpacked';
  // The two-pass builder copies this file only during its final NSIS stage.
  NsisTargetOptions.resolve({});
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
