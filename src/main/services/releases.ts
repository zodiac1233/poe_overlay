import type { AppUpdater } from 'electron-updater';

// electron-builder removes the build section from the packaged manifest.
// The homepage remains available in both development and app.asar.
export const PROJECT_URL: string = require('../../../package.json').homepage;
export const RELEASES_URL = `${PROJECT_URL}/releases`;
const latestReleaseApi = `https://api.github.com/repos${new URL(PROJECT_URL).pathname}/releases/latest`;

export interface OverlayUpdateCheckResult {
  available: boolean;
  version: string | null;
  message: string;
  url?: string;
  error?: boolean;
  ahead?: boolean;
  downloaded?: boolean;
}

export function normalizeVersionString(version?: string | null): string | null {
  return version?.trim().replace(/^v/i, '') || null;
}

function versionParts(version: string): number[] {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/.exec(version);
  if (!match) throw new Error('Invalid release version');
  return match.slice(1).map(Number);
}

function comparePublished(currentVersion: string, version: string): OverlayUpdateCheckResult {
  const remote = versionParts(version);
  const local = versionParts(normalizeVersionString(currentVersion) ?? '');
  const diff = remote.findIndex((part, i) => part !== local[i]);
  if (diff === -1) return { available: false, version, message: 'XileHUD is up to date.' };
  if (remote[diff] < local[diff]) {
    return {
      available: false, ahead: true, version,
      message: 'Your installed version is newer than the latest public release. Drafts and prereleases are excluded.'
    };
  }
  return { available: true, version, message: `Version v${version} is available on GitHub.` };
}

export async function checkOverlayUpdateStatus(currentVersion: string): Promise<OverlayUpdateCheckResult> {
  try {
    const response = await fetch(latestReleaseApi, {
      headers: { 'User-Agent': 'XileHUD-Updater', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000)
    });
    if (response.status === 404) {
      return { available: false, version: null, message: 'No published release is available yet.', url: RELEASES_URL };
    }
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);

    const data = await response.json() as { tag_name?: string };
    const version = normalizeVersionString(data.tag_name);
    if (!version) throw new Error('Missing version');
    return { ...comparePublished(currentVersion, version), url: RELEASES_URL };
  } catch {
    return {
      available: false, version: null, url: RELEASES_URL, error: true,
      message: 'Could not check for updates. Please try again later.'
    };
  }
}

export async function checkSettingsUpdate(
  currentVersion: string,
  updater: Pick<AppUpdater, 'checkForUpdates'> | null,
  downloaded?: string
): Promise<OverlayUpdateCheckResult> {
  if (downloaded) return { available: true, downloaded: true, version: downloaded,
    message: `Version v${downloaded} is ready to install.` };
  // Consume a single result per click. Registering listeners on each check
  // leaves old listeners around when GitHub has no published release yet.
  try {
    const result = await updater?.checkForUpdates();
    // electron-updater also emits an error event. Observe its separate
    // download rejection even though this check already resolved.
    void result?.downloadPromise?.catch(() => {});
    const version = normalizeVersionString(result?.updateInfo?.version);
    if (version && result && typeof result.isUpdateAvailable === 'boolean') {
      if (result.isUpdateAvailable) {
        const progress = result.downloadPromise ? ' Downloading...' : '';
        return { available: true, version, message: `Version v${version} is available.${progress}` };
      }
      const comparison = comparePublished(currentVersion, version);
      // The updater can decline a newer version during staged rollouts.
      if (!comparison.available) return comparison;
      return { available: false, version, message: 'This release is not yet available for automatic updates.' };
    }
  } catch {
    // A manual installer can be available even if latest.yml is missing.
  }
  return checkOverlayUpdateStatus(currentVersion);
}
