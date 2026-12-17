// electron-builder 23.6.0 already includes a native JS reader for the NSIS
// uninstaller. Use it on Linux for the unsigned per-user Windows installer.
const { createRequire } = require('node:module');
const path = require('node:path');
const fs = require('node:fs/promises');
const local = createRequire(path.resolve('package.json'));
const { UninstallerReader } = local('app-builder-lib/out/targets/nsis/nsisUtil');
const { NsisTarget } = local('app-builder-lib/out/targets/nsis/NsisTarget');
const wine = local('app-builder-lib/out/wine');
const makeScript = NsisTarget.prototype.computeScriptAndSignUninstaller;
NsisTarget.prototype.computeScriptAndSignUninstaller = async function(defines, commands, installer, ...args) {
  const previous = wine.execWine;
  wine.execWine = async (file, file64, argv) => {
    if (file !== installer || file64 || argv?.length || !defines.UNINSTALLER_OUT_FILE) {
      throw new Error('Unexpected Windows tool request');
    }
    const output = path.join(this.outDir, path.win32.basename(defines.UNINSTALLER_OUT_FILE));
    await UninstallerReader.exec(file, output);
    const uninstaller = await fs.readFile(output);
    if (uninstaller.readUInt16LE() !== 0x5a4d || !uninstaller.includes('NullsoftInst')) {
      throw new Error('Missing Windows uninstaller');
    }
    console.log('Verified NSIS uninstaller', uninstaller.length, 'bytes');
    if (process.env.NSIS_VERIFY_DIR) {
      await fs.writeFile(path.join(process.env.NSIS_VERIFY_DIR, 'verify-uninstall.exe'), uninstaller);
    }
  };
  try {
    return await makeScript.call(this, defines, commands, installer, ...args);
  } finally {
    wine.execWine = previous;
  }
};
