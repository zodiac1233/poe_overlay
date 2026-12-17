// A two-step build packs the app with the "dir" target first. In that mode
// electron-builder skips the NSIS update file. Use its normal NSIS settings.
const { getAppUpdatePublishConfiguration } = require('app-builder-lib/out/publish/PublishManager');
const { serializeToYaml } = require('builder-util');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');
module.exports = async context => {
  const { packager, arch, appOutDir } = context;
  const feed = await getAppUpdatePublishConfiguration(packager, arch, true);
  if (feed?.provider !== 'github' || `https://github.com/${feed.owner}/${feed.repo}` !== packager.info.metadata.homepage) {
    throw new Error('The GitHub updater and the release links must use the same repository.');
  }
  const filename = path.join(packager.getResourcesDir(appOutDir), 'app-update.yml');
  await writeFile(filename, serializeToYaml(feed));
};
