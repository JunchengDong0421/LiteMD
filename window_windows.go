//go:build windows

package main

import (
	json "encoding/json/v2"
	"os"
	"syscall"
	"unsafe"
)

var (
	user32                          = syscall.NewLazyDLL("user32.dll")
	procSetProcessDpiAwarenessCtx   = user32.NewProc("SetProcessDpiAwarenessContext")
	procSetProcessDPIAware          = user32.NewProc("SetProcessDPIAware")
	procGetWindowPlacement          = user32.NewProc("GetWindowPlacement")
	procSetWindowPlacement          = user32.NewProc("SetWindowPlacement")
	procIsZoomed                    = user32.NewProc("IsZoomed")
	procShowWindow                  = user32.NewProc("ShowWindow")
	procMonitorFromRect             = user32.NewProc("MonitorFromRect")
	procSetWindowLongPtrW           = user32.NewProc("SetWindowLongPtrW")
	procCallWindowProcW             = user32.NewProc("CallWindowProcW")
	procLoadImageW                  = user32.NewProc("LoadImageW")
	procSendMessageW                = user32.NewProc("SendMessageW")
	procGetSystemMetrics            = user32.NewProc("GetSystemMetrics")
	procGetDpiForSystem             = user32.NewProc("GetDpiForSystem")

	shcore                       = syscall.NewLazyDLL("shcore.dll")
	procSetProcessDpiAwareness   = shcore.NewProc("SetProcessDpiAwareness")

	kernel32             = syscall.NewLazyDLL("kernel32.dll")
	procGetModuleHandleW = kernel32.NewProc("GetModuleHandleW")

	procExtractIconExW = shell32.NewProc("ExtractIconExW")
)

const (
	swShowNormal           = 1
	swShowMaximized        = 3
	wpfRestoreToMaximized  = 0x0002
	monitorDefaultToNull   = 0
	wmSize                 = 0x0005
	wmClose                = 0x0010
	wmEndSession           = 0x0016
	wmSetIcon              = 0x0080
	wmExitSizeMove         = 0x0232
	sizeRestored           = 0
	sizeMaximized          = 2
	imageIcon              = 1
	lrDefaultColor         = 0x0000
	smCxIcon               = 11
	smCyIcon               = 12
	smCxSmIcon             = 49
	smCySmIcon             = 50
)

type winPoint struct{ X, Y int32 }

type winRect struct{ Left, Top, Right, Bottom int32 }

type windowPlacement struct {
	Length           uint32
	Flags            uint32
	ShowCmd          uint32
	PtMinPosition    winPoint
	PtMaxPosition    winPoint
	RcNormalPosition winRect
}

type windowState struct {
	Maximized bool  `json:"maximized"`
	Left      int32 `json:"left"`
	Top       int32 `json:"top"`
	Right     int32 `json:"right"`
	Bottom    int32 `json:"bottom"`
}

func enablePerMonitorDPI() {
	// DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (DPI_AWARENESS_CONTEXT)-4
	if procSetProcessDpiAwarenessCtx.Find() == nil {
		if r, _, _ := procSetProcessDpiAwarenessCtx.Call(^uintptr(3)); r != 0 {
			return
		}
	}
	if procSetProcessDpiAwareness.Find() == nil {
		// PROCESS_PER_MONITOR_DPI_AWARE = 2
		if r, _, _ := procSetProcessDpiAwareness.Call(2); r == 0 {
			return
		}
	}
	if procSetProcessDPIAware.Find() == nil {
		_, _, _ = procSetProcessDPIAware.Call()
	}
}

func dpiScaled(px uint) uint {
	if procGetDpiForSystem.Find() == nil {
		if dpi, _, _ := procGetDpiForSystem.Call(); dpi >= 96 && dpi <= 480 {
			return px * uint(dpi) / 96
		}
	}
	return px
}

func findEmbeddedIconID() uint {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	for id := uintptr(1); id <= 32; id++ {
		h, _, _ := procLoadImageW.Call(hInst, id, imageIcon, 32, 32, lrDefaultColor)
		if h != 0 {
			return uint(id)
		}
	}
	return 0
}

func applyWindowIcon(hwnd uintptr) {
	if hwnd == 0 {
		return
	}
	hInst, _, _ := procGetModuleHandleW.Call(0)
	bigW, _, _ := procGetSystemMetrics.Call(smCxIcon)
	bigH, _, _ := procGetSystemMetrics.Call(smCyIcon)
	smW, _, _ := procGetSystemMetrics.Call(smCxSmIcon)
	smH, _, _ := procGetSystemMetrics.Call(smCySmIcon)

	if id := findEmbeddedIconID(); id != 0 {
		hBig, _, _ := procLoadImageW.Call(hInst, uintptr(id), imageIcon, bigW, bigH, lrDefaultColor)
		hSmall, _, _ := procLoadImageW.Call(hInst, uintptr(id), imageIcon, smW, smH, lrDefaultColor)
		if hBig != 0 {
			_, _, _ = procSendMessageW.Call(hwnd, wmSetIcon, 1, hBig)
		}
		if hSmall != 0 {
			_, _, _ = procSendMessageW.Call(hwnd, wmSetIcon, 0, hSmall)
		}
		if hBig != 0 {
			return
		}
	}
	if exe, err := os.Executable(); err == nil {
		exePtr, _ := syscall.UTF16PtrFromString(exe)
		var hBig, hSmall uintptr
		n, _, _ := procExtractIconExW.Call(uintptr(unsafe.Pointer(exePtr)), 0, uintptr(unsafe.Pointer(&hBig)), uintptr(unsafe.Pointer(&hSmall)), 1)
		if n > 0 {
			if hBig != 0 {
				_, _, _ = procSendMessageW.Call(hwnd, wmSetIcon, 1, hBig)
			}
			if hSmall != 0 {
				_, _, _ = procSendMessageW.Call(hwnd, wmSetIcon, 0, hSmall)
			}
		}
	}
}

func loadWindowState(path string) (windowState, bool) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return windowState{}, false
	}
	var st windowState
	if err := json.Unmarshal(raw, &st); err != nil {
		return windowState{}, false
	}
	if st.Right-st.Left < 400 || st.Bottom-st.Top < 300 {
		return windowState{}, false
	}
	return st, true
}

func saveWindowState(hwnd uintptr, path string) {
	if hwnd == 0 || path == "" {
		return
	}
	var wp windowPlacement
	wp.Length = uint32(unsafe.Sizeof(wp))
	if r, _, _ := procGetWindowPlacement.Call(hwnd, uintptr(unsafe.Pointer(&wp))); r == 0 {
		return
	}
	zoomed, _, _ := procIsZoomed.Call(hwnd)
	isMax := zoomed != 0 || wp.ShowCmd == swShowMaximized || (wp.Flags&wpfRestoreToMaximized) != 0
	st := windowState{
		Maximized: isMax,
		Left:      wp.RcNormalPosition.Left,
		Top:       wp.RcNormalPosition.Top,
		Right:     wp.RcNormalPosition.Right,
		Bottom:    wp.RcNormalPosition.Bottom,
	}
	if st.Right-st.Left < 400 || st.Bottom-st.Top < 300 {
		return
	}
	if data, err := json.Marshal(st); err == nil {
		_ = os.WriteFile(path, data, 0o644)
	}
}

func restoreWindowState(hwnd uintptr, path string) {
	if hwnd == 0 {
		return
	}
	st, ok := loadWindowState(path)
	if !ok {
		return
	}
	rc := winRect{Left: st.Left, Top: st.Top, Right: st.Right, Bottom: st.Bottom}
	if m, _, _ := procMonitorFromRect.Call(uintptr(unsafe.Pointer(&rc)), monitorDefaultToNull); m == 0 {
		if st.Maximized {
			_, _, _ = procShowWindow.Call(hwnd, swShowMaximized)
		}
		return
	}
	var wp windowPlacement
	wp.Length = uint32(unsafe.Sizeof(wp))
	_, _, _ = procGetWindowPlacement.Call(hwnd, uintptr(unsafe.Pointer(&wp)))
	wp.RcNormalPosition = rc
	if st.Maximized {
		wp.ShowCmd = swShowMaximized
	} else {
		wp.ShowCmd = swShowNormal
	}
	_, _, _ = procSetWindowPlacement.Call(hwnd, uintptr(unsafe.Pointer(&wp)))
	if st.Maximized {
		_, _, _ = procShowWindow.Call(hwnd, swShowMaximized)
	}
}

var (
	origWndProc   uintptr
	winStateFile  string
	hookInstalled bool
)

func hookWindowState(hwnd uintptr, path string) {
	if hwnd == 0 || hookInstalled {
		return
	}
	winStateFile = path
	cb := syscall.NewCallback(func(h uintptr, msg uint32, wParam, lParam uintptr) uintptr {
		switch msg {
		case wmClose, wmEndSession, wmExitSizeMove:
			saveWindowState(h, winStateFile)
		case wmSize:
			if wParam == sizeMaximized || wParam == sizeRestored {
				saveWindowState(h, winStateFile)
			}
		}
		r, _, _ := procCallWindowProcW.Call(origWndProc, h, uintptr(msg), wParam, lParam)
		return r
	})
	// GWLP_WNDPROC = -4
	gwlWndProc := ^uintptr(3)
	origWndProc, _, _ = procSetWindowLongPtrW.Call(hwnd, gwlWndProc, cb)
	hookInstalled = origWndProc != 0
}
