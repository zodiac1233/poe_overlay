import { randomUUID } from 'node:crypto';
import { writeJsonAtomic } from './atomicJson.js';
import * as fs from 'fs';
import * as path from 'path';
import type { FeatureConfig } from '../features/featureTypes.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { PricePreferences } from '../../shared/price.js';
import type { LiveCardSettings, SavedLiveSearch } from '../../shared/liveSearch.js';

/**
 * Custom hotkey definition for user-defined clipboard paste actions
 */
export interface CustomHotkey {
  id: string; // Unique identifier (UUID)
  name: string; // User-friendly name (e.g., "Movement Boots")
  command: string; // Text/regex/command to paste (e.g., "/hideout" or regex pattern)
  hotkey: string; // Hotkey string (e.g., "Ctrl+Numpad1")
  pressEnter: boolean; // Whether to press Enter after pasting
}

// One reversible guide switch per game. Builds and character details remain
// independent of the saved route.
export interface GuideRun {
  currentActIndex: number;
  progress: string[];
  collectedRewards?: string[];
  actTimers: Record<number, number>;
}

export interface UserSettings {
  enabledFeatures?: FeatureConfig;
  seenFeatureSplash?: boolean; // Track if user has seen feature selection splash at least once
  featureSplashSeen?: Partial<Record<OverlayVersion, boolean>>; // Per-overlay-version splash tracking
  overlayVersion?: OverlayVersion;
  floatingButton?: {
    enabled: boolean;
    position?: { x: number; y: number };
    pinned?: boolean;
  };
  levelingWindow?: {
    enabled?: boolean;
    position?: { x: number; y: number };
    size?: { width: number; height: number };
    wideMode?: boolean;
    progress?: string[]; // Array of completed step IDs
    currentActIndex?: number; // Currently selected act (0-based index)
    actTimers?: Record<number, number>; // Completion time for each act: { 1: 123456, 2: 234567, ... }
    runHistory?: Record<number, Array<{ time: number; timestamp: number; date: string }>>; // Historical run times per act
    uiSettings?: {
      opacity?: number;
      fontSize?: number;
      zoom?: number;
      pobImportCardHidden?: boolean;
      minimalMode?: string;
      mode?: string;
      visibleSteps?: number;
      showHints?: boolean;
      showOptional?: boolean;
      groupByZone?: boolean;
    };
  };
  // Game-specific leveling window state (POE1)
  levelingWindowPoe1?: {
    previousRun?: GuideRun;
    collectedRewards?: string[];
    enabled?: boolean;
    position?: { x: number; y: number };
    size?: { width: number; height: number };
    wideMode?: boolean;
    autoUpdate?: boolean; // Auto-update enabled/disabled (default: true)
    progress?: string[]; // Array of completed step IDs
    currentActIndex?: number; // Currently selected act (0-based index)
    actTimers?: Record<number, number>; // Completion time for each act: { 1: 123456, 2: 234567, ... }
    runHistory?: Record<number, Array<{ time: number; timestamp: number; date: string }>>; // Historical run times per act
    characterLevel?: number; // Current character level (from client.txt)
    characterName?: string; // Character name (from client.txt)
    characterClass?: string; // Character class (from client.txt)
    selectedTreeIndex?: number; // User's last manually selected tree spec index
    selectedGemsIndex?: number; // User's last manually selected gems set index
    selectedGearIndex?: number; // User's last manually selected gear set index
    pobBuild?: {
      code: string;
      className: string;
      ascendancyName: string;
      characterName: string;
      level: number;
      allocatedNodes: number[];
      treeProgression: Array<{
        actNumber: number;
        recommendedLevel: number;
        nodeIds: number[];
        totalPoints: number;
        newNodesFromPreviousAct: number[];
      }>;
      gems: Array<{
        name: string;
        level: number;
        quest?: string;
        act: number;
        availableFrom?: string;
        vendor?: string;
        isSupport: boolean;
      }>;
      treeVersion: string;
      importedAt: number;
    };
    uiSettings?: {
      opacity?: number;
      fontSize?: number;
      zoom?: number;
      pobImportCardHidden?: boolean;
      minimalMode?: string;
      mode?: string;
      visibleSteps?: number;
      showHints?: boolean;
      showOptional?: boolean;
      groupByZone?: boolean;
      showTreeNodeDetails?: boolean;
      autoDetectZones?: boolean;
      autoDetectLevelingSets?: boolean; // Auto-detect tree/gems/gear sets based on act/level (default: true)
    };
    hotkeys?: {
      prev?: string;
      next?: string;
      tree?: string;
      gems?: string;
      gear?: string;
      notes?: string;
      pobBar?: string; // Toggle the PoB Info Bar
      leveling?: string; // Toggle the main leveling window
      logout?: string; // Quick logout via /exit command
      autoGemRegex?: string; // Auto Gem Regex: Ctrl+F and paste regex for next gem task
    };
    customHotkeys?: CustomHotkey[]; // User-defined hotkeys for clipboard paste actions
  };
  // Game-specific leveling window state (POE2)
  levelingWindowPoe2?: {
    previousRun?: GuideRun;
    collectedRewards?: string[];
    campaignVersion?: string;
    interludes?: Pick<NonNullable<UserSettings['levelingWindowPoe2']>, 'progress' | 'actTimers' | 'runHistory'>;
    enabled?: boolean;
    position?: { x: number; y: number };
    size?: { width: number; height: number };
    wideMode?: boolean;
    autoUpdate?: boolean; // Auto-update enabled/disabled (default: true)
    progress?: string[]; // Array of completed step IDs
    currentActIndex?: number; // Currently selected act (0-based index)
    actTimers?: Record<number, number>; // Completion time for each act: { 1: 123456, 2: 234567, ... }
    runHistory?: Record<number, Array<{ time: number; timestamp: number; date: string }>>; // Historical run times per act
    characterLevel?: number; // Current character level (from client.txt)
    characterName?: string; // Character name (from client.txt)
    characterClass?: string; // Character class (from client.txt)
    selectedTreeIndex?: number; // User's last manually selected tree spec index
    selectedGemsIndex?: number; // User's last manually selected gems set index
    selectedGearIndex?: number; // User's last manually selected gear set index
    pobBuild?: {
      code: string;
      className: string;
      ascendancyName: string;
      characterName: string;
      level: number;
      allocatedNodes: number[];
      treeProgression: Array<{
        actNumber: number;
        recommendedLevel: number;
        nodeIds: number[];
        totalPoints: number;
        newNodesFromPreviousAct: number[];
      }>;
      gems: Array<{
        name: string;
        level: number;
        quest?: string;
        act: number;
        availableFrom?: string;
        vendor?: string;
        isSupport: boolean;
      }>;
      treeVersion: string;
      importedAt: number;
    };
    uiSettings?: {
      currentZoneId?: string | null;
      currentZoneName?: string | null;
      autoDetectZones?: boolean;
      autoDetectMode?: 'hybrid' | 'strict' | 'trust';
      opacity?: number;
      fontSize?: number;
      zoom?: number;
      pobImportCardHidden?: boolean;
      minimalMode?: string;
      mode?: string;
      visibleSteps?: number;
      showHints?: boolean;
      showOptional?: boolean;
      groupByZone?: boolean;
      showTreeNodeDetails?: boolean;
      autoDetectLevelingSets?: boolean; // Auto-detect tree/gems/gear sets based on act/level (default: true)
    };
    hotkeys?: {
      prev?: string;
      next?: string;
      tree?: string;
      gems?: string;
      gear?: string;
      notes?: string;
      pobBar?: string; // Toggle the PoB Info Bar
      leveling?: string; // Toggle the main leveling window
      logout?: string; // Quick logout via /exit command
      autoGemRegex?: string; // Auto Gem Regex: Ctrl+F and paste regex for next gem task
    };
    customHotkeys?: CustomHotkey[]; // User-defined hotkeys for clipboard paste actions
  };
  // Leveling settings window state (per-game)
  levelingSettingsWindowPoe1?: {
    position?: { x: number; y: number };
    size?: { width: number; height: number };
  };
  levelingSettingsWindowPoe2?: {
    position?: { x: number; y: number };
    size?: { width: number; height: number };
  };
  hotkey?: {
    key: string; // e.g., "Q", "E", "1", "F1", etc.
    useCtrl?: boolean; // when true (default), register as Ctrl/Cmd + key; when false, register as single key
  };
  priceHotkey?: string; // Empty string explicitly disables the Price shortcut.
  priceCheck?: Partial<Record<OverlayVersion, PricePreferences>>;
  /** Saved trade live searches, both games; see shared/liveSearch.ts. */
  liveSearches?: SavedLiveSearch[];
  /** UTC epoch milliseconds, from the Live connection's rate-limit headers. */
  liveStartBlockedUntil?: number;
  /** In-game live cards: switch, corner and time. */
  liveCards?: LiveCardSettings;
  fontSize?: number; // Font size percentage (80-150), default 100
  fontSizeInitialized?: boolean; // Flag to track if font size has been initialized on first install
  clipboardDelay?: number | null; // Additional delay before clipboard polling (ms)
  clipboardDelayMigrated?: boolean; // Internal flag to avoid repeating clipboard delay resets
  clipboardDelayMigratedV2?: boolean; // Flag for 2025-10 migration to new hotkey system defaults
  clipboardDelayMigratedV3?: boolean; // Flag for resetting all clipboard delays to Auto (2025-10-11)
  // Legacy merchant history settings (deprecated - use version-specific ones below)
  merchantHistoryLeague?: string; // Preferred league for merchant history fetches
  merchantHistoryLeagueSource?: 'auto' | 'manual'; // Whether league was auto-detected or manually chosen
  // Version-specific merchant history settings
  merchantHistoryLeaguePoe1?: string; // PoE1-specific league for merchant history
  merchantHistoryLeagueSourcePoe1?: 'auto' | 'manual'; // PoE1 league source
  merchantHistoryLeaguePoe2?: string; // PoE2-specific league for merchant history
  merchantHistoryLeagueSourcePoe2?: 'auto' | 'manual'; // PoE2 league source
  merchantHistoryAutoFetch?: boolean; // Enable/disable automatic history fetching (default: true)
  merchantHistoryRefreshInterval?: number; // Auto-fetch interval in minutes (default: 30, min: 15)
  historyAutoCleanupDone?: boolean; // Flag to track if auto-cleanup has been performed on first start
  // Rate limit persistence
  rateLimitRules?: string; // Last known rate limit rules (e.g., "5:60:60,10:600:120")
  rateLimitState?: string; // Last known rate limit state (e.g., "0:60:55,3:600:510")
  rateLimitUntil?: number; // Absolute deadline, including Retry-After and IP limits
  rateLimitTimestamp?: number; // Timestamp when rate limit info was saved (ms since epoch)
  // Client.txt path settings for zone auto-detection - separate for POE1 and POE2
  clientTxtPathPoe1?: string; // POE1 Client.txt path
  clientTxtPathPoe2?: string; // POE2 Client.txt path
  clientTxtAutoDetectedPoe1?: boolean; // Whether POE1 path was auto-detected
  clientTxtAutoDetectedPoe2?: boolean; // Whether POE2 path was auto-detected
  clientTxtLastCheckedPoe1?: number; // Timestamp of last POE1 auto-detection
  clientTxtLastCheckedPoe2?: number; // Timestamp of last POE2 auto-detection
  clientTxtDetectionAttemptedPoe1?: boolean; // Flag for POE1 auto-detection attempt
  clientTxtDetectionAttemptedPoe2?: boolean; // Flag for POE2 auto-detection attempt
  clientTxtNotificationShownPoe1?: boolean; // Flag for POE1 "not found" notification
  clientTxtNotificationShownPoe2?: boolean; // Flag for POE2 "not found" notification
  showTreeNodeDetailsOnHover?: boolean; // Show node name and stats on hover in passive tree window (default: false)
  levelingOverlayMigrated?: boolean; // Flag to track if leveling overlay has been enabled for existing users (v0.4+ migration)
  // My Mods feature toggle
  myModsEnabled?: boolean; // Enable/disable My Mods feature (default: false)
  // Legacy settings (kept for migration)
  clientTxtPath?: string;
  clientTxtAutoDetected?: boolean;
  clientTxtLastChecked?: number;
  clientTxtDetectionAttempted?: boolean;
  clientTxtNotificationShown?: boolean;
}

export class SettingsService {
  private settings: UserSettings = {};
  private configPath: string;
  private readOnly = false;
  private writeFailed = false;
  private readonly observers = new Set<(warning: string) => void>();

  get warning(): string {
    if (this.readOnly) return 'Saved settings could not be read safely. Changes will last only until restart. Check the settings folder and restart XileHUD.';
    if (this.writeFailed) return 'Changes are in memory only. Check disk space and folder permissions, then save again before closing XileHUD.';
    return '';
  }

  watchPersistence(observer: (warning: string) => void): () => void {
    this.observers.add(observer);
    observer(this.warning);
    return () => this.observers.delete(observer);
  }

  constructor(configDir: string) {
    this.configPath = path.join(configDir, 'settings.json');
    this.load();
  }

  private load(): void {
    let raw: string;
    try {
      raw = fs.readFileSync(this.configPath, 'utf8');
    } catch (error: any) {
      if (error.code === 'ENOENT') return;
      // Startup immediately writes migrations. Never overwrite a profile we couldn't read.
      this.readOnly = true;
      console.warn('Settings unavailable. Changes will only last until restart.');
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Expected a settings object.');
      this.settings = parsed;
    } catch {
      const backup = this.configPath + '.' + randomUUID() + '.bak';
      try {
        fs.copyFileSync(this.configPath, backup, fs.constants.COPYFILE_EXCL);
        console.warn('Saved a backup of malformed settings before using defaults.');
      } catch {
        this.readOnly = true;
        console.warn('Could not back up settings. Changes will only last until restart.');
      }
    }
  }

  private save(): void {
    if (this.readOnly) return;
    const previous = this.writeFailed;
    try {
      writeJsonAtomic(this.configPath, this.settings);
      this.writeFailed = false;
    } catch (error) {
      this.writeFailed = true;
      console.error('Failed to save settings:', error);
    }
    if (previous !== this.writeFailed) {
      for (const observer of this.observers) observer(this.warning);
    }
  }

  // Commit related fields together. Undefined clears a saved preference.
  setMany(values: Partial<UserSettings>): void {
    Object.assign(this.settings, values);
    for (const key of Object.keys(values) as (keyof UserSettings)[]) {
      if (values[key] === undefined) delete this.settings[key];
    }
    this.save();
  }

  get<K extends keyof UserSettings>(key: K): UserSettings[K] {
    return this.settings[key];
  }

  set<K extends keyof UserSettings>(key: K, value: UserSettings[K]): void {
    this.settings[key] = value;
    this.save();
  }

  update<K extends keyof UserSettings>(key: K, updater: (current: UserSettings[K]) => UserSettings[K]): void {
    this.settings[key] = updater(this.settings[key]);
    this.save();
  }

  clear<K extends keyof UserSettings>(key: K): void {
    delete this.settings[key];
    this.save();
  }
}
