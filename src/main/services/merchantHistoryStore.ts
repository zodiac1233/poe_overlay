import * as fs from 'fs';
import { writeJsonAtomic } from './atomicJson.js';

// Track read failures by file so a broken league cannot block a healthy one.
export class MerchantHistoryStore {
  private unreadable = new Set<string>();

  load(file: string, league: string) {
    try {
      let saved;
      try {
        saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e: any) {
        if (e.code !== 'ENOENT') throw e;
        saved = { entries: [] };
      }
      if (!Array.isArray(saved?.entries)) throw new Error('Invalid history entries');
      this.unreadable.delete(file);
      return {
        entries: saved.entries, totals: saved.totals || {}, league,
        lastSync: Number(saved.lastSync) || 0, lastFetchAt: Number(saved.lastFetchAt) || 0,
        endedLeague: saved.endedLeague,
        ...(Array.isArray(saved.deleted) && { deleted: saved.deleted.filter((key: unknown) => typeof key === 'string') })
      };
    } catch {
      this.unreadable.add(file);
      return { league, error: 'read_failed' };
    }
  }

  save(file: string, league: string, store: any) {
    if (this.unreadable.has(file)) return { ok: false, error: 'read_failed' };
    if (!Array.isArray(store?.entries)) return { ok: false, error: 'invalid_entries' };
    try {
      writeJsonAtomic(file, {
        entries: store.entries, totals: store.totals || {}, league,
        lastSync: store.lastSync || 0, lastFetchAt: store.lastFetchAt || 0,
        endedLeague: store.endedLeague === league ? league : undefined,
        deleted: Array.isArray(store.deleted) && store.deleted.length ? store.deleted : undefined
      });
      return { ok: true, league };
    } catch {
      return { ok: false, error: 'write_failed' };
    }
  }
}
