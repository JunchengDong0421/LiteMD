//go:build windows

package main

import (
	"cmp"
	"net/url"
	"os"
	"path/filepath"
	"runtime"

	"github.com/jchv/go-webview2"
)

func appDataDir() string {
	base := cmp.Or(os.Getenv("LOCALAPPDATA"), os.TempDir())
	dir := filepath.Join(base, "LiteMD")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func main() {
	runtime.LockOSThread()
	enablePerMonitorDPI()

	dataRoot := appDataDir()
	srv, err := startBackend(dataRoot)
	if err != nil {
		return
	}
	defer srv.Close()

	wvData := filepath.Join(dataRoot, "WebView2")
	_ = os.MkdirAll(wvData, 0o755)

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  wvData,
		WindowOptions: webview2.WindowOptions{
			Title:  "LiteMD",
			Width:  dpiScaled(1240),
			Height: dpiScaled(820),
			IconId: findEmbeddedIconID(),
			Center: true,
		},
	})
	if w == nil {
		return
	}
	defer w.Destroy()

	hwnd := uintptr(w.Window())
	srv.SetOwnerHWND(hwnd)
	applyWindowIcon(hwnd)

	winStatePath := filepath.Join(dataRoot, "window.json")
	restoreWindowState(hwnd, winStatePath)
	hookWindowState(hwnd, winStatePath)

	targetURL := srv.BaseURL()
	if len(os.Args) > 1 && os.Args[1] != "" {
		if abs, err := filepath.Abs(os.Args[1]); err == nil {
			targetURL += "?file=" + url.QueryEscape(abs)
		}
	}
	w.Navigate(targetURL)
	w.Run()
}
