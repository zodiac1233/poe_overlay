/**
 * Merchant History CSV Export Service
 * 
 * Provides CSV export functionality for merchant history data.
 * Accessible via tray menu.
 */

import * as fs from 'fs';
import * as path from 'path';
import { shell, BrowserWindow } from 'electron';
import { canonicalTs } from '../../shared/historyTimestamp.js';

import { cleanItemText, resolveItemRarity } from '../../shared/historyItem.js';
import { currencyId } from '../../shared/historyPrices.js';

function escapeCsv(value: unknown): string {
  let str = String(value ?? '');
  // Keep text literal when opened in a spreadsheet, including after whitespace.
  if (typeof value !== 'number' && /^\s*[=+@-]/.test(str)) str = "'" + str;
  return /[\r\n,"]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
}

// One column per common modifier source. Rarer sources share the last column.
const MOD_COLUMNS = [
  ['Enchant', 'enchantMods'], ['Implicit', 'implicitMods'], ['Explicit', 'explicitMods'],
  ['Fractured', 'fracturedMods'], ['Crafted', 'craftedMods'], ['Rune', 'runeMods'], ['Desecrated', 'desecratedMods']
] as const;
const OTHER_MODS = [
  ['Veiled', 'veiledMods'], ['Mutated', 'mutatedMods'], ['Imbued', 'imbuedMods'], ['Bonded', 'bondedMods'],
  ['Scourge', 'scourgeMods'], ['Crucible', 'crucibleMods'], ['Utility', 'utilityMods']
] as const;
const MOD_SEPARATOR = ' | ';

function modLines(item: any, key: string): string[] {
  const mods = item?.[key];
  return Array.isArray(mods) ? mods.map(cleanItemText).filter(Boolean) : [];
}

function itemColumns(item: any): unknown[] {
  const level = Number(item?.ilvl ?? item?.itemLevel);
  const other = OTHER_MODS.flatMap(([label, key]) => modLines(item, key).map(line => label + ': ' + line));
  return [
    Number.isFinite(level) && level > 0 ? level : '',
    item?.corrupted === true ? 'Yes' : '',
    ...MOD_COLUMNS.map(([, key]) => modLines(item, key).join(MOD_SEPARATOR)),
    other.join(MOD_SEPARATOR)
  ];
}

export interface HistoryEntry {
  time?: number | string;
  listedAt?: number | string;
  date?: number | string;
  ts?: number | string;
  price?: { amount?: number; currency?: string };
  amount?: number;
  currency?: string;
  item?: any;
  data?: { item?: any };
  note?: string;
}

export interface HistoryStore {
  entries: HistoryEntry[];
  totals?: Record<string, number>;
  lastSync?: number;
  lastFetchAt?: number;
  league?: string;
}

export class MerchantHistoryExportService {
  /**
   * Export merchant history to CSV file
   */
  static async exportToCsv(configDir: string, overlayWindow: BrowserWindow | null, league?: string): Promise<void> {
    try {
      // Request data from renderer
      if (!overlayWindow || overlayWindow.isDestroyed()) {
        console.warn('[MerchantHistoryExport] No overlay window available');
        return;
      }

      // Get history data from renderer
      const historyData = await overlayWindow.webContents.executeJavaScript(`
        (function() {
          try {
            if (typeof historyState !== 'undefined' && historyState && historyState.store) {
              return historyState.store;
            }
            return null;
          } catch (e) {
            return null;
          }
        })();
      `);

      if (!historyData || !historyData.entries || historyData.entries.length === 0) {
        console.warn('[MerchantHistoryExport] No history data to export');
        return;
      }

      const store = historyData as HistoryStore;
      const leagueName = league || store.league || 'unknown';
      const safeLeagueName = leagueName.replace(/[^a-zA-Z0-9_-]/g, '_');
      
      // Generate CSV content
      const csvLines: string[] = [];
      csvLines.push(['Timestamp', 'Item Name', 'Item Type', 'Rarity', 'Price Amount', 'Price Currency', 'Note',
        'Item Level', 'Corrupted', ...MOD_COLUMNS.map(([label]) => label + ' Mods'), 'Other Mods'].join(','));

      for (const entry of store.entries) {
        const timestamp = canonicalTs(entry);
        const dateStr = timestamp ? new Date(timestamp).toISOString() : '';
        
        const item = entry.item || (entry.data && entry.data.item);
        const itemName = cleanItemText(item?.name);
        const itemType = cleanItemText(item?.typeLine) || cleanItemText(item?.baseType);
        const rarity = item ? resolveItemRarity(item).label : '';
        const priceAmount = entry.price?.amount ?? entry.amount ?? '';
        const rawCurrency = entry.price?.currency || entry.currency || '';
        const priceCurrency = currencyId(rawCurrency) || rawCurrency;
        const note = entry.note || '';

        csvLines.push([
          escapeCsv(dateStr),
          escapeCsv(itemName),
          escapeCsv(itemType),
          escapeCsv(rarity),
          escapeCsv(priceAmount),
          escapeCsv(priceCurrency),
          escapeCsv(note),
          ...itemColumns(item).map(escapeCsv)
        ].join(','));
      }

      // Write CSV file
      const timestamp = new Date().toISOString().replace(/:/g, '-').replace(/\..+/, '');
      const exportFile = path.join(configDir, `merchant-history-export-${safeLeagueName}-${timestamp}.csv`);
      
      fs.writeFileSync(exportFile, csvLines.join('\n'), 'utf8');
      console.log(`[MerchantHistoryExport] Exported ${store.entries.length} entries to ${exportFile}`);

      // Open folder containing the export
      try {
        shell.showItemInFolder(exportFile);
      } catch (e) {
        console.warn('[MerchantHistoryExport] Failed to open folder:', e);
      }
    } catch (e) {
      console.error('[MerchantHistoryExport] Failed to export merchant history:', e);
      throw e;
    }
  }
}
