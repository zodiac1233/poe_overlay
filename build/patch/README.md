# XileHUD Windows app patches

Run the app patch on a matching per-user x64 installation. Keep the same release's full Setup beside it for fresh installs and recovery. A source version mismatch is reported without applying a patch. Run full Setup directly for an upgrade from an older release. Paired Setup embeds the fast patch worker for manual installs, automatic Install Now updates, and silent installs on quit, falling back to full NSIS automatically when the installed version or files do not match. Use the full installer's `/FULL` switch to bypass patching for repairs.

## Packaging

Use the same Electron executable and its file version throughout a compatible release series. Increment the version inside app.asar and in Setup on every release. Build a full installer alone when changing the runtime, native libraries, installation layout, shortcuts, file associations, uninstaller requirements or installer identity. Use the previous verified win-unpacked directory as the base, without the uninstaller created at install time.

The paired build uses Node.js 20, Go 1.24.4 and the pinned dependency in go.mod. From the project root, prepare the final branded Windows x64 directory in dist_electron/win-unpacked. Set ELECTRON_BUILDER_NSIS_DIR to electron-builder's unpacked NSIS 3.0.4.1 directory. On Linux the unsigned cross-build also needs tools/windows/nsis-linux.cjs from the release source archive.

```sh
node build/patch/paired.cjs /path/to/previous/win-unpacked
```

The script adds the standard elevation helper, runs the patch tests against a copy of the old release, builds the internal worker, wraps the new release with NSIS, verifies the update metadata and builds the standalone patch with the final Setup SHA-256. Distribute only XileHUD-Patch-...exe and XileHUD-Setup-...exe. XileHUD-fast-...exe is private to Setup. Rebuild the standalone patch if Setup is subsequently signed or otherwise changed. Include the Go license with binary distributions.

## Restart behavior

The standalone patch checks the installed process windows before shutdown. A hidden or minimized overlay and guide return to the tray without a splash or a wait for a visible window. For paired Setup the internal worker returns 3 for this successful background case, 0 for a normal restart, 2 for full Setup fallback and 1 for failure. The public installer's success code stays 0. Full Setup checks the same window titles before closing a running app. Install Now passes the current state to Setup in the child environment (`XILEHUD_UPDATE_TRAY`), which paired Setup preserves even if the app exits before the worker inspects processes. On `--updated` and `/S` launches, the worker waits for an already-exiting app without forcing a running instance closed, hands back to Setup's confirmation or silent-cancel policy if the app stays open, suppresses dialogs in silent mode, and updates `electron-updater`'s cached `installer.exe` so subsequent updates remain differential.

The restart arguments apply to one launch. After initialization XileHUD briefly shows its new version in a silent, click-through panel above the lower right corner of the primary work area. The panel closes after four seconds and leaves focus alone. A silent install on quit does not relaunch the app. On Windows, check both modes with the overlay visible and hidden, then open XileHUD from the tray.

## Recovery and testing

The patch verifies every packaged file before it asks the app to close. It stages changed files and backups on the same volume, marks the transaction pending, replaces the app archive last, and updates the Windows Apps entry. A failure restores the previous content. Rerun the same patch after an interrupted transaction. The user's settings and history stay outside the transaction. The previous uninstaller stays installed. A later automatic update may need a full download if its cached installer and block map disagree.

0.7.15 treats close as hide. Only this legacy version gets a forced exit if it ignores the close request for 1.3 seconds. Starting with 0.7.16, the running app recognizes --xilehud-quit-for-patch. The worker stops if that request fails.

Run `go test ./...` in build/patch for the transaction tests. The packaging command also tests the actual payload and compares the resulting files with the target. Test the registry, tray exit, restart and fallback on Windows. The cross-build cannot exercise those Windows APIs.

## Standalone progress window

The standalone Windows patch paints a small draggable window before it reads the embedded payload. Its progress bar measures completed steps, with the file check advancing by file count. Elapsed seconds continue to update while the patch waits for disk access or application shutdown. When the new process starts, the window stays visible until that process shows its first window or ten seconds pass. This covers the gap before the application's splash screen. Full Setup uses its own progress display.

The standalone patch writes a local timing log in the Windows temporary directory named `XileHUD-patch-<target version>-<random suffix>.log`. Each line contains elapsed milliseconds and a stage name. The timer begins inside the patch process. Windows checks that run before process startup are outside that measurement.
