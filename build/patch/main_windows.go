package main

import (
	"errors"
	"fmt"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unsafe"
)

var setupHash string // Linked only into the standalone build, after Setup is final.
func message(text string, flags uintptr) uintptr {
	title, _ := windows.UTF16PtrFromString("XileHUD Update")
	body, _ := windows.UTF16PtrFromString(text)
	n, _, _ := windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), flags)
	return n
}
func launch(path string, args ...string) error {
	cmd := exec.Command(path, args...)
	cmd.Dir = filepath.Dir(path)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// Only touch processes from the verified installation. Keep handles to avoid
// terminating a different process if Windows reuses a PID during shutdown.
func running(exe string) ([]windows.Handle, error) {
	s, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(s)
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	var handles []windows.Handle
	for err = windows.Process32First(s, &entry); err == nil; err = windows.Process32Next(s, &entry) {
		if !strings.EqualFold(windows.UTF16ToString(entry.ExeFile[:]), filepath.Base(exe)) {
			continue
		}
		h, e := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE|windows.PROCESS_TERMINATE, false, entry.ProcessID)
		if e != nil {
			continue
		}
		buf := make([]uint16, 32768)
		size := uint32(len(buf))
		if windows.QueryFullProcessImageName(h, 0, &buf[0], &size) == nil && strings.EqualFold(windows.UTF16ToString(buf[:size]), exe) {
			handles = append(handles, h)
		} else {
			windows.CloseHandle(h)
		}
	}
	if errors.Is(err, windows.ERROR_NO_MORE_FILES) {
		err = nil
	}
	return handles, err
}
func closeHandles(list []windows.Handle) {
	for _, h := range list {
		windows.CloseHandle(h)
	}
}

// Only the overlay and guide determine whether to open the UI on restart.
// A floating shortcut, settings dialog or marker can remain visible in tray mode.
func inTray(list []windows.Handle) bool {
	if len(list) == 0 {
		return false
	}
	ids := make(map[uint32]bool)
	for _, h := range list {
		if pid, err := windows.GetProcessId(h); err == nil {
			ids[pid] = true
		}
	}
	iconic, caption := user32.NewProc("IsIconic"), user32.NewProc("GetWindowTextW")
	visible := false
	cb := windows.NewCallback(func(hwnd, unused uintptr) uintptr {
		window := windows.HWND(hwnd)
		if !windows.IsWindowVisible(window) {
			return 1
		}
		var pid uint32
		windows.GetWindowThreadProcessId(window, &pid)
		if !ids[pid] {
			return 1
		}
		if minimized, _, _ := iconic.Call(hwnd); minimized != 0 {
			return 1
		}
		var title [128]uint16
		caption.Call(hwnd, uintptr(unsafe.Pointer(&title[0])), uintptr(len(title)))
		switch windows.UTF16ToString(title[:]) {
		case "XileHUD Overlay", "PoE1 Leveling Guide", "PoE2 Leveling Guide":
			visible = true
			return 0
		}
		return 1
	})
	return windows.EnumWindows(cb, nil) == nil && !visible && len(ids) > 0
}

func waitClosed(exe string, list []windows.Handle, deadline time.Time) bool {
	for _, h := range list {
		wait := uint32(max(int64(0), time.Until(deadline).Milliseconds()))
		result, e := windows.WaitForSingleObject(h, wait)
		if e != nil || result != windows.WAIT_OBJECT_0 {
			return false
		}
	}
	for {
		remaining, err := running(exe)
		closeHandles(remaining)
		if err != nil {
			return false
		}
		if len(remaining) == 0 {
			return true
		}
		if !time.Now().Before(deadline) {
			return false
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func stopApp(exe string, legacy, updated, silent bool, tray *bool) error {
	list, err := running(exe)
	defer closeHandles(list)
	if err != nil || len(list) == 0 {
		return err
	}
	// Updater launches already told the app to quit, and unattended silent
	// installs must never force-close a running app. Wait for a clean exit;
	// if it stays open, hand back to Setup's confirmation or silent cancel.
	if updated || silent {
		waitFor := 1300 * time.Millisecond
		if updated {
			waitFor = 3 * time.Second
		}
		if waitClosed(exe, list, time.Now().Add(waitFor)) {
			return nil
		}
		return incompatible
	}
	*tray = inTray(list)
	if legacy {
		// 0.7.15 hides the overlay on WM_CLOSE. Give it a chance to exit first.
		ids := make(map[uint32]bool)
		for _, h := range list {
			if pid, e := windows.GetProcessId(h); e == nil {
				ids[pid] = true
			}
		}
		user := windows.NewLazySystemDLL("user32.dll")
		pidOf, post := user.NewProc("GetWindowThreadProcessId"), user.NewProc("PostMessageW")
		cb := windows.NewCallback(func(hwnd, unused uintptr) uintptr {
			var pid uint32
			pidOf.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
			if ids[pid] {
				post.Call(hwnd, 0x10, 0, 0)
			}
			return 1
		})
		user.NewProc("EnumWindows").Call(cb, 0)
	} else {
		// Wait for the short-lived second instance too. Otherwise it can still
		// have the ASAR open when the original process has already exited.
		request := exec.Command(exe, "--xilehud-quit-for-patch")
		request.Dir = filepath.Dir(exe)
		if err = request.Start(); err != nil {
			return err
		}
		defer request.Process.Release()
		if h, e := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(request.Process.Pid)); e == nil {
			defer windows.CloseHandle(h)
			list = append(list, h)
		}
	}
	deadline := time.Now().Add(5 * time.Second)
	if legacy {
		deadline = time.Now().Add(1300 * time.Millisecond)
	}
	for _, h := range list {
		wait := uint32(max(int64(0), time.Until(deadline).Milliseconds()))
		result, e := windows.WaitForSingleObject(h, wait)
		if e != nil {
			return e
		}
		if result == uint32(windows.WAIT_TIMEOUT) && legacy {
			windows.TerminateProcess(h, 0)
		}
	}
	for _, h := range list {
		if result, e := windows.WaitForSingleObject(h, 1500); e != nil || result != windows.WAIT_OBJECT_0 {
			return errors.New("exit XileHUD from the tray and retry")
		}
	}
	remaining, err := running(exe)
	closeHandles(remaining)
	if len(remaining) != 0 {
		return errors.New("XileHUD is still running")
	}
	return err
}

// Keep the progress panel up until Electron shows its splash. Don't wait
// indefinitely for a window on a system configured to start in the tray.
func reopen(app string, ui *feedback, tray bool) error {
	if tray {
		ui.report("Updated. Returning XileHUD to the tray", 100)
		return launch(app, "--updated", "--xilehud-update-tray")
	}
	cmd := exec.Command(app, "--updated")
	cmd.Dir = filepath.Dir(app)
	if err := cmd.Start(); err != nil {
		return err
	}
	defer cmd.Process.Release()
	ui.report("Updated. Opening XileHUD", 100)
	handle, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(cmd.Process.Pid))
	if err != nil {
		ui.record("Started, window check unavailable")
		return nil
	}
	defer windows.CloseHandle(handle)
	visible := false
	probe := windows.NewCallback(func(hwnd uintptr, param uintptr) uintptr {
		if windows.IsWindowVisible(windows.HWND(hwnd)) {
			var pid uint32
			windows.GetWindowThreadProcessId(windows.HWND(hwnd), &pid)
			if pid == uint32(cmd.Process.Pid) {
				visible = true
				return 0
			}
		}
		return 1
	})
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		windows.EnumWindows(probe, nil)
		if visible {
			ui.record("XileHUD window visible")
			return nil
		}
		state, err := windows.WaitForSingleObject(handle, 80)
		if err != nil {
			return err
		}
		if state == windows.WAIT_OBJECT_0 {
			return errors.New("XileHUD exited before showing a window")
		}
	}
	ui.record("Process started, no visible window within 10 seconds")
	return nil
}

func install(p patch, dest string, updated, silent bool, ui *feedback, tray *bool) error {
	key, err := registry.OpenKey(registry.CURRENT_USER, `Software\`+p.GUID, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return incompatible
	}
	defer key.Close()
	dir, _, err := key.GetStringValue("InstallLocation")
	dir = filepath.Clean(dir)
	if err != nil || !filepath.IsAbs(dir) || (dest != "" && !strings.EqualFold(filepath.Clean(dest), dir)) {
		return incompatible
	}
	app := filepath.Join(dir, "XileHUD.exe")
	key2, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Uninstall\`+p.GUID, registry.QUERY_VALUE|registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return incompatible
	}
	defer key2.Close()
	version := func() (string, error) { v, _, e := key2.GetStringValue("DisplayVersion"); return v, e }
	v, err := version()
	if err != nil {
		return err
	}
	if v != p.From && v != p.To {
		if dest != "" {
			return incompatible
		}
		return fmt.Errorf("This patch is for XileHUD %s. Installed version %s was left unchanged.", p.From, v)
	}
	if dest != "" && v == p.To {
		return incompatible
	} // Running Setup again requests repair.
	if _, err = os.Stat(filepath.Join(dir, "Uninstall XileHUD.exe")); err != nil {
		return incompatible
	}
	i := installation{dir, version, func(v string) error {
		if e := key2.SetStringValue("DisplayName", "XileHUD "+v); e != nil {
			return e
		}
		return key2.SetStringValue("DisplayVersion", v)
	}, func() error { return stopApp(app, p.From == "0.7.15", updated, silent, tray) }, ui.report}
	changed, err := p.apply(i)
	if err != nil {
		return err
	}
	if dest == "" {
		if !changed {
			ui.record("Already installed")
			ui.finish()
			message("XileHUD "+p.To+" is already installed.", 0x40)
			return nil
		}
		if err = reopen(app, ui, *tray); err != nil {
			return fmt.Errorf("Installed %s. Start XileHUD manually. %w", p.To, err)
		}
	}
	return nil
}
func run() int {
	var dest string
	var updated, silent bool
	if setupHash == "" {
		var ok bool
		dest, updated, silent, ok = parseSetupArgs(os.Args[1:])
		if !ok {
			return 2
		}
	}
	var ui *feedback
	if setupHash != "" {
		ui = beginFeedback()
		defer ui.finish()
	}

	p, err := unpack(payload)
	if err != nil {
		if dest != "" {
			return 2
		}
		ui.finish()
		message("Invalid update. Run full Setup.", 0x10)
		return 1
	}
	var tray bool
	// Setup already holds electron-builder's installer mutex.
	if dest == "" {
		name, _ := windows.UTF16PtrFromString(p.GUID)
		lock, e := windows.CreateMutex(nil, false, name)
		if e != nil {
			ui.finish()
			message("Another installer is running. Try again when it finishes.", 0x30)
			return 1
		}
		err = install(p, dest, false, false, ui, &tray)
		windows.CloseHandle(lock)
	} else {
		err = install(p, dest, updated, silent, ui, &tray)
	}
	if err == nil {
		// Internal Setup worker only. The public installer still returns zero.
		if dest != "" && tray {
			return 3
		}
		return 0
	}
	if errors.Is(err, incompatible) {
		if dest != "" {
			return 2
		}
		ui.report("Checking full Setup", 60)
		name := "XileHUD-Setup-" + p.To + ".exe"
		self, e := os.Executable()
		setup := filepath.Join(filepath.Dir(self), name)
		if h, readErr := digest(setup); e == nil && readErr == nil && h == setupHash {
			ui.report("Opening full Setup", 95)
			if launch(setup, "/FULL") == nil {
				return 0
			}
		}
		err = fmt.Errorf("%v. Run %s to install or repair XileHUD.", err, name)
	}
	if ui != nil {
		ui.record("Stopped with an error")
		ui.finish()
	}
	if !silent {
		message(err.Error(), 0x10)
	}
	return 1
}
func main() { os.Exit(run()) }
