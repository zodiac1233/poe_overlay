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
  downloading?: boolean;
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
  downloaded?: string,
  onDownload?: (version: string, download: Promise<unknown>) => void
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
        if (result.downloadPromise) onDownload?.(version, result.downloadPromise);
        const progress = result.downloadPromise ? ' Downloading...' : '';
        return { available: true, version, downloading: !!result.downloadPromise, message: `Version v${version} is available.${progress}` };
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

// Startup, Settings and the two overlays share one result. A failed download
// invalidates the "Downloading" status even after the check has resolved.
export class UpdateChecks {
  private pending?: Promise<OverlayUpdateCheckResult>;
  private cached?: { at: number; result: OverlayUpdateCheckResult };
  private downloading?: string;
  private retryAt = 0;

  constructor(private readonly version: string,
    private readonly updater: Pick<AppUpdater, 'checkForUpdates'> | null,
    private readonly downloaded: () => string | undefined) {}

  check(manual = false): Promise<OverlayUpdateCheckResult> {
    const staged = this.downloaded();
    if (staged) return checkSettingsUpdate(this.version, null, staged);
    if (this.pending) return this.pending;
    if (this.downloading) return Promise.resolve({ available: true, version: this.downloading,
      downloading: true, message: 'Version v' + this.downloading + ' is downloading.' });
    const now = Date.now();
    if (this.cached && now - this.cached.at < (this.cached.result.error ? 60_000 : manual ? 0 : 900_000)) {
      return Promise.resolve(this.cached.result);
    }
    if (now < this.retryAt) return Promise.resolve({ available: false, version: null, error: true,
      message: 'Download failed. Try again in a minute.', url: RELEASES_URL });
    this.pending = this.run().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async run() {
    const result = await checkSettingsUpdate(this.version, this.updater, undefined, (version, download) => {
      this.downloading = version;
      const clear = () => { this.downloading = undefined; this.cached = undefined; };
      void download.then(clear, () => {
        clear();
        this.retryAt = Date.now() + 60_000;
      });
    });
    const staged = this.downloaded();
    if (staged) return checkSettingsUpdate(this.version, null, staged);
    if (Date.now() < this.retryAt) return { available: false, version: null, error: true,
      message: 'Download failed. Try again in a minute.', url: RELEASES_URL };
    if (!result.downloading) this.cached = { at: Date.now(), result };
    return result;
  }
}
