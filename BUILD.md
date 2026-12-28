# XileHUD for Path of Exile 2 1.0 and Path of Exile 3.30

This is the source for the unofficial XileHUD 0.7.35 Windows x64 release, modified 2026-12-28. It builds on [0.7.33](https://github.com/zodiac1233/poe_overlay/releases/tag/v0.7.33) and is based on [XileHUD 0.6.12](https://github.com/XileHUD/poe_overlay/tree/179c514ccda908ae96faa2d611768907d0f744f5). The Windows packaging helpers and dependency locks are included.

Version 0.7.35 adds live Trade searches with in-game cards, Travel to Hideout from Live and Price Check, market prices for Omens and other exchange items, and unique identification by artwork. There was no public 0.7.34. See the [release notes](release-notes/0.7.35.md) for these and the search fixes.

Version 0.7.33 enables fast incremental patching for automatic GitHub updates (with automatic fallback to full Setup when needed) and prices PoE 2 Lineage Support Gems through the currency exchange. See the [release notes](release-notes/0.7.33.md) for details.

Version 0.7.32 adds individual Auto-pick rules for properties and totals, a combined attribute filter, exact tablet use counts and a Vaal badge for corruption enchantments. See the [release notes](release-notes/0.7.32.md) for the currency search and panel changes.

Version 0.7.31 links hybrid defence tiers, previews eligible equipment at 20% quality, and adds optional catalyst estimates. A single elemental resistance now suggests total elemental resistance. The separate explicit and implicit filter excludes rune bonuses. The Price Check header includes a pin to keep the panel open.

Version 0.7.30 adds an independent rarity toggle and displays up to four calculated effects in clickable tier columns. Larger groups retain dropdowns. Single-effect choices apply directly. Select multiple effects to preview and apply their combined value.

Version 0.7.29 calculates property bounds from selected modifier tiers and the current equipment preview. Hold Ctrl in a tier picker to see and apply both bounds together.

Version 0.7.28 starts the same click-through item ring and Ctrl+C capture for Craft and Price Check. When the game is active, XileHUD prepares an empty Price Check window ahead of the next lookup. Price Check can render the item while the keys are being released.

Version 0.7.27 shows matching sales from the selected league's local Merchant History above Trade listings. Price Check remembers whether the section is expanded. Turn on Stay open in Price Check settings to keep the panel visible while interacting with the game. Close it with the X.

Version 0.7.26 suggests item levels for crafting bases. The iLvl tooltip explains the suggested breakpoint. Finished rares keep it unchecked. The Base item preset applies it and restores the previous search when switched off. Price and Craft send Ctrl+C to avoid moving the tooltip. Both [PoE2 0.5](https://www.pathofexile.com/forum/view-thread/3932540) and [PoE1 3.29](https://poedb.tw/us/Version_3.29.0) include advanced modifier details by default.

The equipment suggestion uses the highest reachable top tier for the base and its influences. Cluster jewel bands start from [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade/blob/038ff623408d164779df060ea067bf66323ef439/renderer/src/web/price-check/filters/create-item-filters.ts#L362-L415) and account for the [passive pool](https://github.com/PathOfBuildingCommunity/PathOfBuilding/blob/cf0ab206182edaa900295504079614d497258a1f/src/Data/ModJewelCluster.lua). We keep level 84+ separate because it unlocks 35% increased effect. These are editable search defaults, and the optimal level depends on the intended craft.

Version 0.7.25 searches special affixes by their underlying explicit stat. Click the base name in Price Check to restrict results to that base. Gold underlined text means exact matching is on. Click again to search the whole class.

Version 0.7.24 shows a silent, click-through confirmation for four seconds when the updated app is ready. It displays the installed version without taking focus.

Version 0.7.23 returns a hidden or minimized overlay to the tray after an update.

Version 0.7.22 ends the currency panel below the exchange rate and removes seller controls for stacks in both games.

Version 0.7.21 quotes PoE2 currencies across exchange categories, separates exchange quotes from manual seller lookups, makes listing states easier to distinguish and searches fractured rolls by their ordinary explicit stat.

Version 0.7.20 removes the automatic delay between currencies in a single Price Check search when Trade reports available capacity. Each page still respects server cooldowns and the fallback for missing rate information.

Version 0.7.19 fixes gem levels in multi-stage PoB builds, guide shortcuts, PoE2 waystone filters, game-specific feature settings, modifier navigation and floating button placement. Merchant History skips duplicate snapshots when the latest backup matches the live file.

This private build includes the separate Whittling predictions for Sinistral and Dextral Erasure and the missing level warning.

## Price Check preview

Press Ctrl+D while hovering an item, or use Price Check from the tray. Ctrl+Q still opens Craft. Change either shortcut in Settings under Controls. See the Price Check section of README.md for rune defaults, quality, automatic searches and currency comparisons. Press Enter to look up listings or use Open on Trade to hand the selected filters off to a browser. Price Check is only created while in use and is destroyed on close. It does not include personal sales.

The precomputed catalogs and their MIT notice are in `resources/price`. No catalog download is needed to build. To reproduce the compact catalogs, place each tagged upstream stats.ndjson and items.ndjson together in directories called poe1 and poe2. Use the URLs in `resources/price/NOTICE.txt`. Run `node build/priceCatalog.cjs poe1/stats.ndjson poe2/stats.ndjson`. The generator checks the input file digests.

## Build the unsigned installer

Use Node.js 20 with npm in a clean, extracted directory. The original cross-build used Node.js 20.19.2, npm 9.2.0, Electron 28.3.0 and electron-builder 23.6.0. Run the following commands at the project root.

```sh
npm ci
npm ci --prefix tools/windows
npm run typecheck
npm run build
node --test tests/*.test.cjs
node tools/windows/build.cjs
```

The installer appears in `dist_electron` and the application folder in `dist_electron/win-unpacked`. The build uses the upstream one-click per-user NSIS settings. It uses electron-builder's uninstaller reader on Linux, keeps the Electron launcher at 0.7.15 for this patch series and includes the license notices. The native hotkey binaries are extracted from the ASAR. The packaging command disables publishing.

## Paired patch and full Setup

For an optional local patch, replace the last command above with the following two commands in a shell with Go 1.24.4 installed. Use the NSIS 3.0.4.1 folder from electron-builder. The base must contain exactly the unpacked application files from the previous test build. The helper checks the runtime, resources and file list before it creates the patch.

```sh
export ELECTRON_BUILDER_NSIS_DIR="$HOME/.cache/electron-builder/nsis/nsis-3.0.4.1"
node tools/windows/build.cjs /path/to/0.7.33/win-unpacked
```

The local helper writes both installers to `dist_electron`. Keep them together for automatic fallback when the previous files fail verification. See `build/patch/README.md` for transaction details and tests. GitHub Actions runs `build/releaseWindows.cjs` to download and verify the previous published Setup, build the fast patch worker and standalone patch when the diff is app-only, embed the worker inside Setup for automatic and manual updates, or fall back to full Setup alone when runtime or layout changes require it.

## Packaged resources

The packaging hook compacts the game JSON, groups identical images and keeps the original 64 archives stable. The 348 new paths for PoE1 are listed in `tools/windows/art-batches.json`. New images share one more archive. Files with identical content reuse existing icons. The optional `XILEHUD_ART_BATCHES` setting points to this JSON file. Append each new group of paths as a separate array to preserve older archives for differential updates. The regular repository build works from the checked-in art alone. This release also includes preprocessed copies in `tools/windows/artwork`. The build helper sets `XILEHUD_OPTIMIZED_ART` to that directory. The hash of the original file is the lookup key. All release images are included for an offline rebuild after dependency installation.

The inventory in `tools/windows/artwork-sources.json` lists original paths and SHA-256 values. For 923 previously lossy WebPs, the compressed copies are full-resolution AVIF encodes from matching PNGs at [PoE Wiki](https://www.poewiki.net/) or [PoE2 Wiki](https://www.poe2wiki.net/). The manifest records URLs, PNG hashes, color quality and alpha quality. We zeroed the RGB channels of completely transparent pixels before encoding with `avifenc -s 2 -j 1 -q Q --qalpha A -y 444 --ignore-exif --ignore-xmp --ignore-icc`. The new encodes had to beat the prior image size and match or improve the measured image quality against the source on a dark background. Another 164 original PNGs use lossless `cwebp -z 9 -exact`. Three WebP pairs share an existing smaller file with the same full-resolution RGBA pixels. Other distinct originals are preserved.

The installer writes the artwork archives directly. It packs PoE1 gem details by the first letter of the slug. Individual JSON files still override these groups. Development builds continue to use the original files.

## Releases from this fork

The [Windows release workflow](https://github.com/zodiac1233/poe_overlay/actions/workflows/release.yml) builds on Windows with Node.js 22 and Go 1.24 and prepares a draft. When compatible with the previous published release, it embeds the fast patch worker in Setup (used by both manual Setup and automatic GitHub updates) and attaches the matching standalone patch and Go license alongside the installer, block map and `latest.yml`. Follow the [release steps](README.md#windows-releases) to publish a stable release. Update checks and manual downloads use [zodiac1233/poe_overlay](https://github.com/zodiac1233/poe_overlay/releases).

## Included changes from 0.6.18

Ctrl+Q reads the item as soon as the game finishes copying it. The native input handler can release its keys while the overlay reads the clipboard. Only expanded modifier rows build their tier tables. Neither item copy nor the game log lookup starts PowerShell. The updater's signature check is unchanged.

On Windows, closing the overlay with X can return focus to the game that was active when the overlay opened. Switching to another window cancels this return for that opening. If the game was never unfocused, closing the overlay leaves it active. A minimized game stays minimized.

Equipment filters now use item classes. Daggerfoot Shoes appear under Boots. Free text still finds them when searching for "dagger". The item lists also distinguish elemental Fire from firing projectiles. Repeated PoE1 entries with identical effects and artwork appear only in their main category.

Merchant History keeps Standard and Hardcore separate between games, even when their names are identical. Item categories, currency aliases, grouping, filters, totals, selection and popout results stay in sync. Numbers in item searches keep their signs. Put a phrase in double quotes to match those words together.

Select a currency in Merchant History. Turn on the sum icon to see the cumulative value of all filtered sales in that currency. Turn it off to see only sales paid in that currency. The header shows the total in Divine Orbs (D) in both modes. You can drag the overlay by that total.

Historical conversion uses each sale's own exchange rate. CSV export recognizes ISO dates and Unix timestamps in seconds or milliseconds. Item details use in-game names for modifiers, including Bonded effects. The overlay keeps public exchange data in merchant-prices-v1.json in the local configuration folder, separate from trade history. It never sends sale details, account information or session data to the price services.

- PoE2 uses [PoE2 Scout](https://poe2scout.com/) rates for the sale's UTC hour. The open hour can use the previous completed hour as a provisional estimate.
- PoE1 saves the latest hourly rates from [poe.watch](https://docs.poe.watch/). When an exact hour is unavailable the overlay can use a daily average from the same UTC date. The service publishes only a rolling week of daily averages.
- A leading approximation sign marks estimates. Missing prices are counted separately and excluded. The overlay never substitutes today's price for an old sale. Converted totals are estimates of sale proceeds, not profit.

Merchant History now shows the names and effects you see in the game, including Bonded effects on runes. The history popout and search use the same labels. Sort by Chaos, Regal or Annul in either direction. The duplicate cleanup preview counts only matching sales with an item ID and sale time.

Modifier descriptions keep their leading numbers. The overlay translates internal names across both games, separates run-together effects on cards and uses clearer setup and import messages. The guide also updates notes when you switch builds and resolves more class, gem and gear names.

For PoE1, the Covens and Hardcore Covens trade options replace Allflame. Older trade files remain separate. This release updates bases, uniques, gems, crafting, modifiers and leveling rewards. Threads share a panel with legacy Scarabs. The 3.29 and 3.30 passive trees and comparison panels use [GGG passive data](https://github.com/grindinggear/skilltree-export), [Atlas data](https://github.com/grindinggear/atlastree-export) and [Path of Building](https://github.com/PathOfBuildingCommunity/PathOfBuilding). The PoE2 1.0 tree is based on [Path of Building for PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/3d6df1a6600976d50131baa5698e606f31e51db5/src/TreeData/1_0/tree.lua). The trees cover static nodes. Item-generated subtrees are outside the overlay's current data format.

PoE1 content references include [GGG's patch notes](https://www.pathofexile.com/forum/view-thread/4013680), [PoEDB](https://poedb.tw/us/), [RePoE](https://repoe-fork.github.io/poe1.html) and GGG's trade and equipment data. The new PoE1 image inventory in tools/windows/poe1-artwork.json lists the source URL, local name and SHA-256 for each addition. New encodes are lossless, with existing artwork reused for matching icons.

Closing hides the overlay window. Windows and Chromium window animations are disabled on hotkey and tray restores. A double-click on the tray icon opens the overlay without opening the menu. Right-click to open the menu immediately. Item lookups during startup keep your selected item on screen. Closing the overlay cancels a pending lookup so a late result cannot reopen it.

## Window behavior

The main view opens when ready. Opening it from the tray keeps the current view. The main overlay and guide request that Windows skip show and hide transitions. Pressing a pinned header on Windows raises it without a drag. Windows focus handling uses Koffi in the main process. The library and its license ship with the installer.

Closing guide Settings restores the previous pinned window. A deliberate click on a different window takes priority. A successful item lookup leaves keyboard focus in the game. Show/Hide keeps the guide timer and zone tracking active. Use the guide's X to close it and stop tracking. Ultra Minimal mode keeps the controls clickable at the selected zoom and passes clicks below the header through to the game. In guide-only mode, the app stays available from the tray until you choose Quit.

The optional local patch helper keeps the launcher at file version 0.7.15.0. Check the installed app version in Settings.

## Patch 1.0

Merchant History supports Conquerors of Wraeclast and its Hardcore variant. Earlier league histories remain separate. The login button follows history responses, ignores stale replies from before sign-in and no longer checks the public trade page. The item database and the six-act campaign guide are local. Only Merchant History needs the original website sign-in.

Use the Quest Passives checklist to record rewards as you claim them. Zone changes advance the guide. A zone change cannot confirm an item pickup or a completed dialogue. The three Act 6 rescues can be done in any order. Check the last step after speaking to Doryani in the Ziggurat Refuge.

## References

The route uses [PoE2DB's quest and bonus tables](https://poe2db.tw/us/Quest), [Act 5](https://poe2db.tw/us/Act_5), [Act 6](https://poe2db.tw/us/Act_6), [1.0 patch notes](https://poe2db.tw/us/Version_1.0.0) and [Exile-UI v1.67.1](https://github.com/Lailloken/Exile-UI/releases/tag/v1.67.1) for area IDs and route cross-checks. See `LICENSE`, `data/poe2/LICENSE-PoB.txt` and `tools/windows/NOTICE.txt` for licensing and credits.

## 0.7.35 test notes

- To test fast GitHub updates, keep 0.7.33 installed with **Auto Update** enabled. After 0.7.35 is published as the latest stable release, use **Settings > Updates > Check Now**, wait for **Install Update Now**, and confirm the update completes via the fast patch path without a full reinstall. Also test silent update on quit.
- Start a Live search for a common item in each game. Click **Travel** and **×** on an in-game card while the game is in front. Travel answers are logged with cookies and token signatures removed only if a `live-check` folder already exists in `%APPDATA%\XileHUD`. XileHUD never creates that folder.

- Running Setup interactively authorizes closing this user's XileHUD. If XileHUD stays open after a normal close request, Setup can force it to exit. Automatic installs still ask before closing a running app. Silent installs cancel if the app remains open. A failed close can still show Retry or Cancel.
- Try quick item-link captures and switching from Craft to Price Check while waiting for a copy. A late copy from before the second copy key goes down should be ignored.
- Check mixed currency listings, automatic and manual searches, caster and attack weapons, plain unique item copies, hybrid affix rules and projected socket effects. Income charts keep undated amounts in the opening balance. CSV uses display names and protects spreadsheet text cells.
- Try switching rapidly between catalogs. In the guide, check the Act 7 and Act 9 detours in PoE1, and the early Den route in PoE2 after confirming the reward.
- Offline checks use bundled catalogs and mocked trade responses. Each PoE1 attack or spell block filter accepts either of its two matching Trade IDs. Other ambiguous matches remain excluded. The original rounding policy remains in place for fractional projections. Sceptre quality scaling remains unchanged pending confirmation in game.
