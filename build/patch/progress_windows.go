package main

import (
	"fmt"
	"os"
	"runtime"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var targetVersion string
var user32 = windows.NewLazySystemDLL("user32.dll")
var gdi32 = windows.NewLazySystemDLL("gdi32.dll")

type status struct {
	stage    string
	position int
}
type feedback struct {
	start   time.Time
	current atomic.Pointer[status]
	done    chan struct{}
	closed  chan struct{}
	log     *os.File
}

func beginFeedback() *feedback {
	f := &feedback{start: time.Now(), done: make(chan struct{}), closed: make(chan struct{})}
	f.current.Store(&status{"Starting the update", 1})
	ready := make(chan struct{})
	go f.window(ready)
	<-ready // Paint before inflating the payload or reading the installation.
	f.log, _ = os.CreateTemp("", "XileHUD-patch-"+targetVersion+"-*.log")
	f.record(f.current.Load().stage)
	return f
}

func (f *feedback) record(stage string) {
	if f.log != nil {
		fmt.Fprintf(f.log, "%d ms  %s\r\n", time.Since(f.start).Milliseconds(), stage)
	}
}

func (f *feedback) report(stage string, position int) {
	if f == nil {
		return
	}
	previous := f.current.Load()
	if previous.stage != stage {
		f.record(stage)
	}
	if previous.stage != stage || previous.position != position {
		f.current.Store(&status{stage, position})
	}
}

func (f *feedback) finish() {
	if f == nil {
		return
	}
	select {
	case <-f.done:
		return
	default:
	}
	close(f.done)
	<-f.closed
	if f.log != nil {
		f.log.Close()
	}
}

// The UI is confined to one Win32 message thread. The worker only publishes
// immutable snapshots. No window message can cancel a partially applied patch.
type windowClass struct {
	style                         uint32
	proc                          uintptr
	classExtra, winExtra          int32
	instance, icon, cursor, brush uintptr
	menu, name                    *uint16
}
type windowMessage struct {
	hwnd           uintptr
	id             uint32
	wparam, lparam uintptr
	time           uint32
	x, y           int32
	private        uint32
}
type rect struct{ x1, y1, x2, y2 int32 }

func wide(s string) *uint16 { p, _ := windows.UTF16PtrFromString(s); return p }
func (f *feedback) window(ready chan struct{}) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	defer close(f.closed)
	const width, height = 368, 144
	const wmPaint = 0x0f
	const wmTimer = 0x113
	const wmClose = 0x10
	const wmNcHitTest = 0x84
	const wmEraseBackground = 0x14
	const wsPopup = 0x80000000
	const wsExAppWindow = 0x40000
	const wsExTopmost = 0x8

	// Use Windows' default DPI virtualization for the fixed logical dimensions.
	var area rect
	user32.NewProc("SystemParametersInfoW").Call(48, 0, uintptr(unsafe.Pointer(&area)), 0) // SPI_GETWORKAREA
	x, y := (area.x1+area.x2-width)/2, (area.y1+area.y2-height)/2
	var instance windows.Handle
	windows.GetModuleHandleEx(windows.GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, nil, &instance)
	cursor, _, _ := user32.NewProc("LoadCursorW").Call(0, 32512)
	var last status
	lastSecond := -1
	proc := windows.NewCallback(func(hwnd uintptr, id uint32, w, l uintptr) uintptr {
		switch id {
		case wmClose, wmEraseBackground:
			return 1
		case wmNcHitTest:
			return 2 // HTCAPTION lets the user drag the panel.
		case wmTimer:
			select {
			case <-f.done:
				user32.NewProc("PostQuitMessage").Call(0)
				return 0
			default:
			}
			if *f.current.Load() != last || int(time.Since(f.start).Seconds()) != lastSecond {
				user32.NewProc("InvalidateRect").Call(hwnd, 0, 0)
			}
			return 0
		case wmPaint:
			last = *f.current.Load()
			lastSecond = int(time.Since(f.start).Seconds())
			// PAINTSTRUCT on x64, with space for its reserved bytes.
			var paint [10]uintptr
			dc, _, _ := user32.NewProc("BeginPaint").Call(hwnd, uintptr(unsafe.Pointer(&paint)))
			drawPanel(dc, last, lastSecond)
			user32.NewProc("EndPaint").Call(hwnd, uintptr(unsafe.Pointer(&paint)))
			return 0
		}
		result, _, _ := user32.NewProc("DefWindowProcW").Call(hwnd, uintptr(id), w, l)
		return result
	})
	name := wide("XileHUD.PatchProgress")
	wc := windowClass{instance: uintptr(instance), proc: proc, cursor: cursor, name: name}
	atom, _, _ := user32.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&wc)))
	if atom == 0 {
		close(ready)
		return
	}
	defer user32.NewProc("UnregisterClassW").Call(uintptr(unsafe.Pointer(name)), uintptr(instance))
	title := wide("XileHUD Update " + targetVersion)
	hwnd, _, _ := user32.NewProc("CreateWindowExW").Call(wsExAppWindow|wsExTopmost, uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(title)), wsPopup, uintptr(x), uintptr(y), width, height, 0, 0, uintptr(instance), 0)
	if hwnd == 0 {
		close(ready)
		return
	}
	defer user32.NewProc("DestroyWindow").Call(hwnd)
	timer, _, _ := user32.NewProc("SetTimer").Call(hwnd, 1, 60, 0)
	if timer == 0 {
		close(ready)
		return
	}
	user32.NewProc("ShowWindow").Call(hwnd, 5)
	user32.NewProc("UpdateWindow").Call(hwnd)
	close(ready)
	var msg windowMessage
	get, dispatch := user32.NewProc("GetMessageW"), user32.NewProc("DispatchMessageW")
	for {
		ok, _, _ := get.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ok) <= 0 {
			return
		}
		dispatch.Call(uintptr(unsafe.Pointer(&msg)))
	}
}

func drawPanel(dc uintptr, s status, seconds int) {
	// Paint offscreen to keep slow disk reads and frequent progress changes smooth.
	mem, _, _ := gdi32.NewProc("CreateCompatibleDC").Call(dc)
	bitmap, _, _ := gdi32.NewProc("CreateCompatibleBitmap").Call(dc, 368, 144)
	selectObj, del := gdi32.NewProc("SelectObject"), gdi32.NewProc("DeleteObject")
	original, _, _ := selectObj.Call(mem, bitmap)
	fill := func(r rect, color uintptr) {
		brush, _, _ := gdi32.NewProc("CreateSolidBrush").Call(color)
		user32.NewProc("FillRect").Call(mem, uintptr(unsafe.Pointer(&r)), brush)
		del.Call(brush)
	}
	label := func(text string, y, size int32, weight, color, align uintptr) {
		face := wide("Segoe UI")
		font, _, _ := gdi32.NewProc("CreateFontW").Call(uintptr(-size), 0, 0, 0, weight, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(face)))
		old, _, _ := selectObj.Call(mem, font)
		gdi32.NewProc("SetTextColor").Call(mem, color)
		r := rect{24, y, 344, y + 34}
		user32.NewProc("DrawTextW").Call(mem, uintptr(unsafe.Pointer(wide(text))), ^uintptr(0), uintptr(unsafe.Pointer(&r)), 0x20|align)
		selectObj.Call(mem, old)
		del.Call(font)
	}
	// GDI colors are BGR.
	fill(rect{0, 0, 368, 144}, 0x473e3c)
	fill(rect{1, 1, 367, 143}, 0x161212)
	gdi32.NewProc("SetBkMode").Call(mem, 1)
	label("XileHUD", 17, 23, 650, 0xffa9bc, 0)
	label("UPDATE  "+targetVersion, 24, 12, 600, 0xc6b9b7, 2)
	label(s.stage, 62, 15, 500, 0xf3eeee, 0)
	label(fmt.Sprintf("%ds", seconds), 63, 14, 400, 0xbfb4b2, 2)
	fill(rect{24, 96, 344, 101}, 0x403735)
	fill(rect{24, 96, 24 + int32(320*s.position/100), 101}, 0xff90b1)
	label("XileHUD will reopen automatically", 111, 12, 400, 0xc6b9b7, 0)
	gdi32.NewProc("BitBlt").Call(dc, 0, 0, 368, 144, mem, 0, 0, 0x00CC0020)
	selectObj.Call(mem, original)
	del.Call(bitmap)
	gdi32.NewProc("DeleteDC").Call(mem)
}
