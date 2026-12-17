/**
 * Merchant History Backup Service
 * 
 * Creates timestamped backups of merchant history files on app startup.
 * Maintains a rolling window of the last 10 backups per game version/league.
 */

import * as fs from 'fs';
import * as path from 'path';

// Group only snapshots we created, even when one league name is a prefix
// of another or a manual cleanup left its own backup in the config folder.
const cleanupSnapshot = /-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d+)?\.json$/;
const snapshot = /^merchant-history-(poe[12])-(.+)-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d{3}Z)?)\.json$/;
const historyPattern = /^merchant-history-(poe[12])-(.+)\.json$/;

export interface BackupResult {
    success: boolean;
    backedUpFiles: string[];
    errors: string[];
    totalBackups: number;
    cleanedOldBackups: number;
}

// Snapshot names contain a sortable UTC timestamp. Group by the entire live
// filename so similarly named leagues never share a retention window.
async function scanBackups(dir: string): Promise<Map<string, string[]>> {
    const groups = new Map<string, string[]>();
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
        const match = entry.isFile() && snapshot.exec(entry.name);
        if (!match) continue;
        const key = `merchant-history-${match[1]}-${match[2]}.json`;
        const files = groups.get(key) ?? [];
        files.push(entry.name);
        groups.set(key, files);
    }
    for (const files of groups.values()) files.sort().reverse();
    return groups;
}

// Timestamps and sizes alone cannot identify a sale edited in place. Compare
// bytes against the last snapshot without allocating another full history.
async function unchanged(content: Buffer, latest: string): Promise<boolean> {
    try {
        if ((await fs.promises.stat(latest)).size !== content.length) return false;
        let offset = 0;
        for await (const chunk of fs.createReadStream(latest)) {
            if (!content.subarray(offset, offset + chunk.length).equals(chunk)) return false;
            offset += chunk.length;
        }
        return offset === content.length;
    } catch {
        return false;
    }
}

async function writeUniqueBackup(dir: string, file: string, content: Buffer): Promise<void> {
    for (let ms = Date.now(); ; ms++) {
        const stamp = new Date(ms).toISOString().replace(/[:.]/g, '-').replace('T', '_');
        const dest = path.join(dir, file.slice(0, -5) + '-' + stamp + '.json');
        let handle;
        try {
            handle = await fs.promises.open(dest, 'wx');
        } catch (err: any) {
            if (err.code === 'EEXIST') continue;
            throw err;
        }
        try {
            await handle.writeFile(content);
            await handle.close();
            return;
        } catch (err) {
            await handle.close().catch(() => {});
            await fs.promises.unlink(dest).catch(() => {});
            throw err;
        }
    }
}

export async function backupMerchantHistories(
    configDir: string,
    maxBackupsPerFile: number = 10
): Promise<BackupResult> {
    const result: BackupResult = {
        success: true, backedUpFiles: [], errors: [], totalBackups: 0, cleanedOldBackups: 0
    };
    const keep = Number.isFinite(maxBackupsPerFile) ? Math.max(1, Math.floor(maxBackupsPerFile)) : 10;
    try {
        const backupDir = path.join(configDir, 'merchant-history-backups');
        await fs.promises.mkdir(backupDir, { recursive: true });
        const histories = (await fs.promises.readdir(configDir))
            .filter(file => historyPattern.test(file) && !cleanupSnapshot.test(file));
        if (!histories.length) return result;
        const groups = await scanBackups(backupDir);
        for (const file of histories) {
            const prior = groups.get(file) ?? [];
            let content: Buffer;
            try {
                content = await fs.promises.readFile(path.join(configDir, file));
                if (prior.length && content.length >= '{"entries":[]}'.length && await unchanged(content, path.join(backupDir, prior[0]))) continue;
                if (!Array.isArray(JSON.parse(content.toString('utf8'))?.entries)) throw Error('Invalid entries');
            } catch {
                result.success = false;
                result.errors.push(`Skipped unreadable history: ${file}`);
                continue;
            }

            try {
                await writeUniqueBackup(backupDir, file, content);
                result.backedUpFiles.push(file);
                result.totalBackups++;
            } catch (err) {
                result.success = false;
                result.errors.push(`Failed to backup ${file}: ${err}`);
                continue;
            }

            // Only prune older snapshots after writing the validated bytes.
            for (const old of prior.slice(keep - 1)) {
                try {
                    await fs.promises.unlink(path.join(backupDir, old));
                    result.cleanedOldBackups++;
                } catch (err) {
                    console.warn(`[Backup] Failed to delete old backup ${old}`, err);
                }
            }
        }
    } catch (err) {
        result.success = false;
        result.errors.push(`Fatal error: ${err}`);
    }
    return result;
}

/**
 * Get backup statistics for a specific game version and league
 */
export function getBackupStats(
    configDir: string,
    gameVersion?: string,
    league?: string
): { count: number; totalSize: number; oldestBackup?: Date; newestBackup?: Date } {
    const stats = {
        count: 0,
        totalSize: 0,
        oldestBackup: undefined as Date | undefined,
        newestBackup: undefined as Date | undefined
    };

    try {
        const backupDir = path.join(configDir, 'merchant-history-backups');
        if (!fs.existsSync(backupDir)) {
            return stats;
        }

        const files = fs.readdirSync(backupDir);
        const backups = files
            .filter(file => {
                const match = snapshot.exec(file);
                return match && (!gameVersion || match[1] === gameVersion) && (!league || match[2] === league);
            })
            .map(file => {
                const filePath = path.join(backupDir, file);
                const stat = fs.statSync(filePath);
                return {
                    mtime: stat.mtime,
                    size: stat.size
                };
            });

        stats.count = backups.length;
        stats.totalSize = backups.reduce((sum, b) => sum + b.size, 0);

        if (backups.length > 0) {
            const times = backups.map(b => b.mtime.getTime());
            stats.oldestBackup = new Date(Math.min(...times));
            stats.newestBackup = new Date(Math.max(...times));
        }
    } catch (err) {
        console.warn('[Backup] Error getting backup stats:', err);
    }

    return stats;
}
