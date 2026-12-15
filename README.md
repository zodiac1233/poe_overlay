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

_Images coming soon_

### Merchant History
One of the core motivations for this project. In-game, the vendor history is capped at the last 100 items and doesn't show the items themselves. XileHUD provides a local, searchable, and filterable history of your merchant interactions, allowing you to save and analyze more than just the last 100 transactions. Over recent versions, more filter options and quality-of-life features have been continuously added.

![Merchant History](./screenshots/PoE2/Merchant%20History/Merchant.gif)

### Merchant History Insights
Merchant history filters power more than just the table: currency totals, trade counts, and the earnings graph now rebuild from the filtered dataset, keeping every stat perfectly aligned with the data slice you're studying.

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
Most features are fully local and can be used offline. An internet connection and account authentication are only required for the Merchant History to fetch your data from the PoE servers.

---

## 🚀 Quick Start

Close XileHUD from the system tray, then run `XileHUD-Setup-x.y.z.exe` from [this fork's releases](https://github.com/zodiac1233/poe_overlay/releases). GitHub's source archives contain code only.

**Switching from an earlier build**
Install the fork once by hand. Earlier installations check the original project for releases. Version 0.6.19 and later check `zodiac1233/poe_overlay` and use the existing XileHUD settings and history folders. In **Settings → About**, look for the community fork name.

**Select Game Version**  
On first launch, choose whether you want to use the PoE1 or PoE2 version. You can always change your selection in Settings later. The overlay only loads features for the selected version to maximize performance, but you can easily switch between both on the fly.

**Primary Hotkey (Ctrl+Q)**  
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

No telemetry or tracking is implemented. Account authentication is only required if you wish to use the Merchant History feature to fetch your data from your Path of Exile account. All other features work offline.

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

## 🔧 Building From Source

```bash
# Install dependencies
npm install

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
