<div align="center">

<h1>XileHUD · Community fork</h1>

Item lookup, Merchant History and leveling guides for Path of Exile 1 and 2.<br/>
Maintained by <a href="https://github.com/zodiac1233/poe_overlay">zodiac1233</a> on <code>main</code>, based on <a href="https://github.com/XileHUD/poe_overlay">the original XileHUD</a>.<br/>
<a href="https://github.com/zodiac1233/poe_overlay/releases">Windows x64 releases</a> · <a href="https://github.com/zodiac1233/poe_overlay/commits/main/">Changes on main</a>

<br />

<a href="https://discord.gg/ePVpA95ReW">💬 Original project Discord</a> • <a href="https://www.reddit.com/r/PathOfExile2/comments/1o1ed0n/i_was_frustrated_with_the_limited_merch_history/">Reddit Discussion</a>

<br />

<a href="https://www.youtube.com/watch?v=S_K_4U-rByU" target="_blank" rel="noopener noreferrer" title="Watch the latest XileHUD feature showcase on YouTube">
	<img src="./screenshots/YT04.png" alt="XileHUD Feature Showcase (YouTube)" width="720" />
</a><br/>
<sub><a href="https://www.youtube.com/watch?v=S_K_4U-rByU" target="_blank" rel="noopener noreferrer"><em>Latest video: Leveling Overlay + PoB Integration</em></a></sub>

<br />

<sub><a href="https://youtu.be/m6PkfTIK-1E" target="_blank" rel="noopener noreferrer"><em>Previous video: Full PoE1 & PoE2 Support Overview</em></a></sub>

<br />


</div>

---

## What is XileHUD?

Hover over an item in either game and press `Ctrl+Q` to see its modifiers. Use the same overlay to look up equipment, track sales and follow a leveling guide.

This repository combines the PoE2 1.0 and PoE1 3.30 work on `main`. Pull requests to the original project are tracked separately. The screenshots and showcase videos below come from the original project.

---

## ✨ Features

### Leveling Overlay
The leveling guide covers PoE1 Acts 1-10 and PoE2 Acts 1-6. It reads zone changes from `Client.txt` to advance the route. In PoE2, use **Quest Passives** to track rewards you have collected. The three dreams in Act 6 can be completed in any order.

Click the detected zone below the act to open **Integration**. Turn on **Auto-detect Zone Changes**, then choose **Auto Detect** or browse to the game's `logs\Client.txt`. If you started the guide partway through an act, use **Sync guide** and confirm the number of earlier steps to mark complete.

Look for the amber book above the steps. For example, Hunting Grounds shows **+2 passives** and explains where to find the Crowbell. These reminders stay visible with hints off and in compact views. With tracking off, the label says **Guide** and follows your selected step.

When the English game log reports a passive point gain, a green message shows the amount once. You can use a saved book anywhere, so check **Collected** beside the reward you actually used in Normal or Minimal view. Uncheck it to undo. This records the reward for that guide run, including any linked town hand-in. It leaves route progress and the separate Quest Passives checklist alone. Ultra-Minimal stays click-through and hides confirmed reminders.

**Key Features:**
- Complete act-by-act guides for PoE1 and PoE2
- Auto-detection of zone changes with progress tracking
- Full Path of Building integration: import builds and view recommended gems, passive tree progression, gear sets, and notes
- Floating windows for gems and passive tree with interactive zoom/pan controls
- Multiple view modes: Normal, Minimal (compact header), and Ultra-Minimal (click-through overlay)
- Speedrun timer with run history database, comparisons (best/previous/average), and detailed statistics
- Customizable hotkeys for navigation, passive tree toggle, and gems window toggle
- Leveling-only mode for minimal resource usage

> **ℹ️ First-Time Setup**  
> On first start, open the overlay with `Ctrl+Q` and navigate to **Tools → Leveling Overlay**. If you prefer to use only the leveling overlay, open the main settings and click the **Feature Selector** to uncheck everything except the leveling overlay. This will let you use only the leveling overlay, which opens with `Ctrl+Q` on start.

When starting another character, use **New run** in the first area or **Leveling settings → Advanced → Start new run**. Each game keeps one previous set of steps and completed act times. Choose **Switch to previous run** to swap the two. Your build and run history stay in place.

### Merchant History
One of the core motivations for this project. In-game, the vendor history is capped at the last 100 items and doesn't show the items themselves. XileHUD provides a local, searchable, and filterable history of your merchant interactions, allowing you to save and analyze more than just the last 100 transactions. Over recent versions, more filter options and quality-of-life features have been continuously added.

![Merchant History](./screenshots/PoE2/Merchant%20History/Merchant.gif)

### Merchant History Insights
Merchant history filters power more than just the table: currency totals, trade counts, and the earnings graph now rebuild from the filtered dataset, keeping every stat perfectly aligned with the data slice you're studying.

### Price Check preview

Hover over an item and press **Ctrl+D** for Price or **Ctrl+Q** for Craft. You can change these independently in **Settings > Controls**. If Ctrl+D was already your Craft shortcut, Price defaults to **Ctrl+Alt+D**. To use a copied English item, open **Price Check** from the tray and paste with **Ctrl+V**. Both games include advanced modifier details with **Ctrl+C**. Price and Craft use that shortcut without opening the Alt tooltip.

If the Price hotkey misses an item, the game keeps focus. Hover the item and try again. Price Check leaves space for the inventory when you check an item on the right, or the stash when you check one on the left. Both hotkeys immediately mark the item with the same white ring. Clicking dismisses the ring. Price Check prepares an empty panel while the game is in front, then waits for the copy keys to come up before taking keyboard focus.

Price Check follows the game window on its current display. Open **Settings** in Price Check to see the display resolution, scaling and overlay size. Opening from the game also shows its visible play area. In windowed mode, compare the overlay size with the game area. Opening from the tray uses the display under the pointer.

Listings appear below the filters and scroll separately. Short windows use a side-by-side layout when space permits.

Modifiers use one line by default. Hover for the full roll and affix name, or enable **Show modifier details on a second line** in Price Check settings. **More** beside Properties reveals quality up to 20% and DPS components without a corresponding local damage modifier. **More** beside Modifiers reveals local rolls already reflected in defence, damage, attack speed and critical chance totals. Checked filters stay visible when collapsed. Hover a tier beside a calculated stat to see its contributing roll. On Elemental DPS and Total elemental resistance, red marks fire, blue marks cold and yellow marks lightning. Individual modifiers keep their tier colors. Runes still affect totals and appear in the socket controls.

- Choose the league in **Settings**. Under the item name, click the base or rarity to lock it independently. Gold underlined text means the filter is on. Click again to search the whole class or include Normal, Magic and Rare items. When a crafting breakpoint is known, the iLvl fields suggest a minimum or a cluster jewel range. For finished rares, check the box or use **Base item** to apply it. Right-click either field to fill it with the copied item level, or right-click **iLvl** to fill the minimum. **Include corrupted** starts checked. Currency icons show every applicable state on a listing. Corrupted items are red, fractured gold, Bloodforged pink and desecrated green. The same icons appear after the affected modifiers when Trade identifies them.
- **Base item** selects the copied base and rarity. On rares it picks fractured and Bloodforged modifiers. Fractured rolls search for the stat and its value on any matching explicit roll. On magic items it picks tier 1 and 2 modifiers. Suggested tolerance is capped at 2% when you switch on the preset. You can switch to the whole item class or turn the preset off to restore your previous filters.
- **More** also shows open prefixes and suffixes for supported equipment. Hybrid modifiers count once. A question mark means the copy does not identify enough affixes to count reliably. You can still enter a range.
- **Auto-pick** suggests up to three filters by default. Use its cog to set your own rules per game and item category. Select pure and hybrid effects independently. P3+ includes P1, P2 and P3. **Any** allows unknown tiers when the effect can be identified. Start with the suggested 10% tolerance or change it. Discrete values like skill levels stay fixed.
- For non-unique gear that requires level 64 or lower, tick **Max required level** to compare gear a character of that level can equip. It starts at the item's requirement and is independent of **Item level**. Scroll over the maximum to change it.
- Click a filter in the summary to edit it. Scroll over a bound or use the arrow keys to change it. Hold **Shift** for ten steps. Right-click a bound to choose a tier minimum or maximum, or clear it. Choose one tier in each applicable column to add pure and hybrid values together. Hold **Ctrl** before or during selection to see and fill both bounds. Right-click a calculated property such as Physical DPS to choose the tiers behind it. Click the desired tier in each column, or click Current to keep the copied roll. Click a selection again to omit it. A single effect applies immediately. Five or more effects use compact dropdowns. The estimate uses the copied base stats and your quality and rune preview. Only the calculated property is added to the search. Unmatched modifiers are marked as skipped.
- In PoE2, click the **socket icons** next to the socket count to preview augments. Hover an icon for the name. A multiplier shows repeated runes, and an outlined socket marks effects that could come from different augments. Choose augments one slot at a time, or set defaults in Price Check settings for martial weapons, armour, and wands and staves. Defaults fill empty and available additional slots. A note shows any extra sockets assumed. Corrupted items keep their existing socket count. The socket count filter appears only on corrupted gear or gear with more than the usual number of sockets. Unknown or socket-bound effects are preserved.
- Both games offer a **20% quality** preview on eligible items. Arrows show changes to item properties. The reset arrow restores the original equipment. Previewing an item never changes it in game.
- Select an item in the Currency list or use Price Check on a currency stack to see each unit in Exalted, Chaos and Divine Orbs. Scroll over Quantity to compare stack totals. PoE2 exchange prices include categories such as Abyss and Runes. Missing exchange rates display as N/A. Currency stacks open a compact exchange panel and skip seller searches.
- Hover over **Search** to see Trade limits for searches and listing fetches. Counts update as requests age out of each window. They are estimates between server responses. Hovering sends no requests and never shortens a server cooldown.
- Press **Enter** for up to ten offers per search. Hover a listing to compare properties, requirements and modifiers. For a comparison taller than the screen, scroll over the listing to read the rest. An **IMP** badge marks implicit modifiers. Thin lines separate implicits, prefixes and suffixes when present. Click to expand the details, or choose **Open on Trade** to inspect the full search. When a saved sale matches your filters, **Your sales** appears above the listings. Open it for completed prices and sale dates, newest first. Price Check remembers your choice per game. It reads only the selected league's saved Merchant History and skips items missing details needed to check a filter. Sale prices stay in their original currency and do not count toward public results.
- **All currencies** is the default. It runs one unrestricted Trade search. Toggle **Ex**, **C** and **Div** independently to target specific currencies. The linked pair shares a search when both are selected (Exalted and Divine in PoE2, Chaos and Divine in PoE1). Clear the last toggle to return to **All currencies**. Price Check remembers your choice per game.
- When your selection would need multiple searches, Price Check starts with equivalent prices across all currencies. If the full set fits on one page, it filters that page locally. Otherwise it looks for missing currencies. When Trade reports at least 20 matches and all 10 offers cost less than 0.1 of a missing currency, **Search anyway** lets you fetch that currency on demand. This shortcut requires recent hourly rates for your league.
- Price Check reuses cached pages and sorts combined listings by Exalted value in PoE 2 and Chaos value in PoE 1, using rates from Merchant History. Missing conversions sort last. Change the menu to compare in another currency or Trade order. **Open on Trade** uses the selected currency or supported pair. For multiple searches it opens one unrestricted search.
- In Price Check **Settings**, choose **Search on open and paste**, **Search after edits**, or both. The edit delay ranges from 400 ms to 5 seconds. Both are off by default. Each game has its own preferences.
- By default, **Esc**, a click outside the panel, switching apps or pressing Price again closes the panel. Click the pin beside Settings to toggle **Stay open**. A gold pin means Price Check stays visible until you click **X**. You can interact with the game around it and check another item with your Price hotkey. The pin and the **Stay open** checkbox in Settings share the same saved preference.

Each search sends the selected filters and league to Trade. Guest mode is the default. Once you sign in, the sign-in row disappears and you can switch between guest and signed-in searches in Price Check Settings. Identical results are reused for up to a minute. The edit delay applies once per change. When Trade reports enough capacity, the next currency search starts as soon as the previous page arrives. Near the limit, the app delays starting a new automatic search. It never applies that delay between currencies in the same search. Missing rate information triggers a short pause. After a rate-limit error, wait for the cooldown and press Search or change a filter. Availability depends on the trade website, and its search format can change.

The [catalog notice](resources/price/NOTICE.txt) lists the English translations and trade IDs adapted from Awakened PoE Trade and Exiled Exchange 2. Run `npm run test:price` for the offline rules and `npm run test:price:panel` from a desktop to exercise the built Electron panel with simulated listings.

### Live searches

Open the **Live** tab and paste a Trade search link, or choose **Add to Live** in Price Check. Start up to four searches at once. New listings appear in the tab, and as cards over the game when they offer Travel to Hideout. Click **Travel** to go to the seller. Nothing travels unless you click. Choose the corner and how long cards stay in the Live tab, or turn them off.

Live searches need you to be signed in to the Trade site. PoE 2 uses its own site with a separate sign-in. To Travel from Price Check listings, turn on your XileHUD login for Trade searches in Price Check settings.

### Detailed Modifier Overview
Get an in-depth look at item modifiers with advanced filters, weighting, and more. Instantly understand the power of an item. Every possible filter option has been added, allowing you to see every modifier that can spawn on a specific item. 

Supports influences, new league crafting mechanics, and essentially everything imaginable with finely-tuned filter options.

**PoE1:**

![PoE1 Modifiers](./screenshots/PoE1/Modifiers/Modifiers.gif)

**PoE2:**

Press **Ctrl+Q** over an item and hover over **Whittling**. The helper groups prefixes above suffixes and shows the lowest eligible modifier level for each option.

- **Whittling alone** highlights the target in orange. If several modifiers tie, each is highlighted.
- **Whittling + Sinistral Erasure** considers only prefixes. **Whittling + Dextral Erasure** considers only suffixes. A different target gets a softer blue highlight.

Fractured modifiers stay dimmed. If the helper can't identify a modifier's level, it marks it **iLvl unknown** and withholds any prediction that depends on it. You can still see the target on the other side when its levels are known.

![PoE2 Modifiers](./screenshots/PoE2/Modifiers/Modifiers.gif)

### Crafting Currency Helper
Ever wondered about the different Essences, Omens, or Scarabs available? Instead of manually searching the trade site, simply press Ctrl+Q (or your configured hotkey) on any currency or item to see a detailed, filterable list of what they do.

**PoE1:**

![PoE1 Crafting](./screenshots/PoE1/Crafting/Crafting.gif)

**PoE2:**

![PoE2 Crafting](./screenshots/PoE2/Crafting/Crafting.gif)

### Smart Clipboard
The overlay is intelligent. If you copy a rare Strength-based chestplate, for example, the modifiers page will automatically open with the "STR Chest" category pre-selected. This functionality extends to Omens, Essences, Catalysts, Uniques, Flasks, Relics, Scarabs, and much more, saving you valuable clicks. 

### Character Planner
View all available Gems with detailed Gem pages that show level progression and visual graphs, Atlas Passives, Keystones, Anointments, Tattoos, and Ascendancy passives. Filter everything to your needs to plan your next build or optimize your current one. A comprehensive glossary is also included.

**PoE1:**

![PoE1 Character](./screenshots/PoE1/Character/Character.gif)

### Quest Passives Helper
With the absence of the `/passives` command in PoE2 and the increased number of campaign rewards, this tool is essential. Track and filter all sources of Spirit, passive points, resistances, and attributes. Check them off as you collect them to ensure you never miss a permanent character boost.

**PoE2:**

![PoE2 Character](./screenshots/PoE2/Character/Character.gif)

### Item Database
Browse all base items and Uniques in the game through a clean, organized interface with powerful filtering options. For instance, find the highest evasion base armor with just a few clicks.

### Base Browser → Modifiers Jump
From the Bases browser, you can now jump straight into the relevant modifier list with a single click. Look up a base, tap the new "View modifiers" shortcut, and the overlay pivots directly to the matching category so you can evaluate tiers without searching manually.

**PoE1:**

![PoE1 Items](./screenshots/PoE1/Items/Items.gif)

**PoE2:**

![PoE2 Items](./screenshots/PoE2/Items/Items.gif)

### Map Regex Tool
A simple tool to make juicing maps more straightforward. Select the mods you want or don't want, and copy the generated regex directly into the game.

**PoE1:**

![PoE1 Tools](./screenshots/PoE1/Tools/Tools.gif)

### Unified Settings Screen
All preferences live in a single, keyboard-friendly Settings hub: manage hotkeys, overlay themes, capture behavior, and advanced options without digging through configuration files.

### Feature Selector
Quickly tailor the overlay to the features you actually use. Toggle whole modules on or off, reorder their priority, and keep your HUD lean during leagues when you only care about a handful of systems.

**PoE1:**

![PoE1 Settings](./screenshots/PoE1/Settings/Settings.gif)

### Fuzzy Search Everywhere
Every major data panel now supports fuzzy matching. Type fragments or abbreviations ("ev armor", "anc ra") and the overlay ranks the closest hits instantly, so you never have to remember the exact wording of an item base, quest, or modifier.

### Focused Gaming
The overlay is designed to be unobtrusive and can be quickly toggled with a hotkey, keeping you focused on the game.

### Local Database
The item database, modifier tables and leveling routes work offline. Live price checks and Merchant History refreshes need an internet connection. Refreshing private sales also requires signing in.

For PoE2 gloves, boots and helmets with all three defences, the normal modifier tiers come from the [Path of Building Community base tags and modifier data](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/3d6df1a6600976d50131baa5698e606f31e51db5/src/Data). The special modifier lists cover effects shared by all six other defence combinations for the same slot and may be incomplete. Unknown roll weights are left blank. See the [data license](data/poe2/LICENSE-PoB.txt).

---

## 🚀 Quick Start

Close XileHUD from the system tray, then run `XileHUD-Setup-x.y.z.exe` from [this fork's releases](https://github.com/zodiac1233/poe_overlay/releases). GitHub's source archives contain code only.

**Switching from an earlier build**
Install the fork once by hand. Earlier installations check the original project for releases. Version 0.6.19 and later check `zodiac1233/poe_overlay` and use the existing XileHUD settings and history folders. In **Settings → About**, look for the community fork name.

**Select Game Version**  
On first launch, choose whether you want to use the PoE1 or PoE2 version. You can always change your selection in Settings later. The overlay only loads features for the selected version to maximize performance, but you can easily switch between both on the fly.

**Craft Hotkey (Ctrl+Q)**
In-game (Windowed or Borderless Fullscreen), simply hover your mouse over any item (gear, essence, omen, socketable, scarab, etc.) and press `Ctrl+Q`. The overlay automatically copies the item in the background and shows the correct panel instantly—no manual copy, no extra clicks. 

If the copy doesn't work for you, it's most likely because PoE is running in admin mode. Windows does not allow non-admin applications to execute `Ctrl+C` in admin-privilege programs. Either start PoE without admin rights or start XileHUD in admin mode. 

**On-Screen Button (No Hotkey Mode)**  
Right-click the tray icon to spawn a draggable on-screen button. Place it anywhere, pin it if you like, and left-click it while hovering an item to capture and display that item. Great for relaxed mapping or controller/couch setups.

**Toggling & Capturing**  
- `Ctrl+Q` when overlay is hidden: capture hovered item & show overlay.  
- `Ctrl+Q` again (if not pinned): hide overlay.  
- While pinned: subsequent `Ctrl+Q` (or button clicks) replace the content without hiding.

**System Tray**  
- Left click: show/hide overlay  
- Right click: quit/options (including enabling the capture button)  
- Open **Settings** from here (or `Ctrl+,`) to access the feature selector, hotkey tweaks, and overlay preferences.

**Updates**  
Use **Settings** to check for a release. With automatic updates enabled, XileHUD downloads available updates and installs them when you quit. With automatic updates off, you can open the releases page and download the installer yourself.

---

## 🔒 Privacy

The item catalogs and leveling guide work offline. Zone tracking reads your local game log. Price Check sends your selected filters and league to the trade site. It uses guest access by default. You can use your XileHUD sign-in for complex searches. Fetching your Merchant History requires sign-in. Currency comparisons use local rates and can request fresh data from poe.watch or PoE2 Scout.

---

## Project history

XileHUD began as a personal project by [XileHUD](https://github.com/XileHUD/poe_overlay). The [original README](https://github.com/XileHUD/poe_overlay/blob/179c514ccda908ae96faa2d611768907d0f744f5/README.md) includes the author's background, roadmap and FAQ.

## 🐞 Reporting Issues

Before reporting an issue, check the build and repository in **Settings → About**. For this fork, use the [maintained repository](https://github.com/zodiac1233/poe_overlay). Include the following information.

- The application version.
- Steps to reproduce the issue.
- The item text (if it's an item parsing issue).
- Any relevant error message with account details removed.

---
## 📜 License

Licensed under **GNU GPLv3** (see [`LICENSE`](./LICENSE)).

This project is not affiliated with or endorsed by Grinding Gear Games.

---

## Acknowledgements

- [Grinding Gear Games](http://www.grindinggear.com/) – For creating the incredible [Path of Exile](https://www.pathofexile.com/) and many of the file formats used. Please support them and do not reuse their files without permission.
- [OmegaK2](https://github.com/OmegaK2) – The original developer of PyPoE.
- [brather1ng](https://github.com/brather1ng) – For the updated PyPoE fork.
- Chriskang – For the original VisualGGPK2.
- [POEDB](http://poedb.tw/us/), [POE2.RE](https://poe2.re/) & [PoE Wiki](https://www.poewiki.net/) – Invaluable data and references.
- [Siveran](https://github.com/Siveran/siveran.github.io)
- [UIOHook](https://github.com/kwhat/libuiohook)
- [SnosMe](https://github.com/SnosMe/uiohook-napi)

Leveling-Overlay:

- [EXILE-LEVELING](https://github.com/HeartofPhos/exile-leveling)
- [Lailloken (Exile-UI)](https://github.com/Lailloken/Exile-UI)
- [PoE2DB campaign quests and rewards](https://poe2db.tw/us/Quest)
---

## Windows releases

[Build XileHUD Release](https://github.com/zodiac1233/poe_overlay/actions/workflows/release.yml) runs only when a maintainer starts it on `main`. Ordinary pushes do not build or publish a release.

1. Check that `package.json` and `package-lock.json` have the intended version. For a new version, run `npm version 0.7.8 --no-git-tag-version` with the desired number and commit both files before starting the workflow. Write the player-facing changes in a matching file such as [release-notes/0.7.8.md](release-notes/0.7.8.md). Without a matching file the workflow falls back to GitHub's generated notes.
2. In **Actions**, select **Build XileHUD Release**, then **Run workflow** on `main`. The Windows runner installs locked dependencies, checks types, builds the app, runs the offline and patch tests, and packages an unsigned x64 installer. When compatible with the previous published release, it also embeds the fast patch worker in Setup for automatic and manual updates and produces a matching standalone patch.
3. Open [Releases](https://github.com/zodiac1233/poe_overlay/releases) and review the draft. Check its notes and test the installer before publishing. Keep the installer, its `.exe.blockmap`, `latest.yml`, `SHA256SUMS.txt`, and any generated `XileHUD-Patch-*.exe` + `LICENSE-Go.txt` together. The updater uses the metadata and installer from the same build.
4. When ready, choose **Publish release**. A draft stays unpublished until you do this.

To replace the description of an existing draft, commit the edited notes on `main` and check **Update draft notes only** when starting the workflow. This uses the current package version and leaves the installer, title and target commit alone. It overwrites any edits to the draft text on GitHub. Published releases cannot be selected.

The updater checks published releases. A draft or prerelease will not appear as an update. Publish a stable release and mark it as the latest, then use **Check Now** on an older installation.

The draft uses the exact commit selected for the run and a tag such as `v0.7.8`. An existing tag or draft with that version stops the upload. Review any existing draft before retrying. Only the draft job has repository write permission, granted by GitHub for the run. No personal GitHub credentials are needed.

## 🔧 Building From Source

```bash
# Install dependencies
npm ci

# Build the application
npm run build

# Verify the release source and update behavior
node --test tests/releases.test.cjs

# Start the overlay
npm run start

# Package unsigned installer
npm run dist:unsigned
```

The catalogs for both games are in `data/poe1/` and `data/poe2/`. Leveling resources are also included in `src/data/leveling-data/`.

Environment override (optional): set `XILEHUD_DATA_DIR` to point to an alternate league directory at runtime.

---
