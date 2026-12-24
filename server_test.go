//go:build windows

package main

import (
	"bytes"
	json "encoding/json/v2"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBackendEndpoints(t *testing.T) {
	dataDir := t.TempDir()
	b, err := startBackend(dataDir)
	if err != nil {
		t.Fatalf("startBackend: %v", err)
	}
	defer b.Close()

	base := b.BaseURL()

	// 1. Index serves embedded HTML with native token
	resp, err := http.Get(base)
	if err != nil {
		t.Fatalf("GET /: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET / status = %d, want 200", resp.StatusCode)
	}

	// 2. Unauthorized API request rejected with 403
	resp, err = http.Get(base + "api/recent")
	if err != nil {
		t.Fatalf("GET /api/recent unauth: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("unauth status = %d, want 403", resp.StatusCode)
	}

	doReq := func(method, path string, body []byte) *http.Response {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), method, base+path, bytes.NewReader(body))
		if err != nil {
			t.Fatalf("NewRequest: %v", err)
		}
		req.Header.Set("X-LiteMD-Token", b.token)
		if len(body) > 0 {
			req.Header.Set("Content-Type", "application/json")
		}
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("Do %s %s: %v", method, path, err)
		}
		return r
	}

	// 3. Create temp file inside a dot-folder (like .gemini) and test open, external edit stat, save, and recent
	dotDir := filepath.Join(t.TempDir(), ".gemini", "brain")
	if err := os.MkdirAll(dotDir, 0o755); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}
	mdPath := filepath.Join(dotDir, "测试计划.md")
	if err := os.WriteFile(mdPath, []byte("# v1"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	r := doReq(http.MethodGet, "api/open?path="+url.QueryEscape(mdPath), nil)
	var opened map[string]any
	if err := json.UnmarshalRead(r.Body, &opened); err != nil {
		t.Fatalf("decode open: %v", err)
	}
	r.Body.Close()
	if opened["content"] != "# v1" {
		t.Fatalf("content = %v, want # v1", opened["content"])
	}

	// External modification detected by /api/stat and re-read by /api/open
	if err := os.WriteFile(mdPath, []byte("# v2 updated externally"), 0o644); err != nil {
		t.Fatalf("WriteFile v2: %v", err)
	}
	r = doReq(http.MethodGet, "api/stat?path="+url.QueryEscape(mdPath), nil)
	var st map[string]any
	if err := json.UnmarshalRead(r.Body, &st); err != nil {
		t.Fatalf("decode stat: %v", err)
	}
	r.Body.Close()
	if int(st["size"].(float64)) != len("# v2 updated externally") {
		t.Fatalf("stat size = %v, want %d", st["size"], len("# v2 updated externally"))
	}

	// Save via POST /api/save
	savePayload, _ := json.Marshal(map[string]string{"path": mdPath, "content": "# v3 saved"})
	r = doReq(http.MethodPost, "api/save", savePayload)
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("save status = %d", r.StatusCode)
	}
	diskBytes, _ := os.ReadFile(mdPath)
	if string(diskBytes) != "# v3 saved" {
		t.Fatalf("disk content = %q, want # v3 saved", string(diskBytes))
	}

	// Recent persistence (capped at 5)
	for _, name := range []string{"a.md", "b.md", "c.md", "d.md", "e.md", "f.md"} {
		payload, _ := json.Marshal(map[string]any{"action": "add", "path": filepath.Join(dotDir, name), "name": name, "size": 10})
		rr := doReq(http.MethodPost, "api/recent", payload)
		rr.Body.Close()
	}
	r = doReq(http.MethodGet, "api/recent", nil)
	var rec []recentItem
	if err := json.UnmarshalRead(r.Body, &rec); err != nil {
		t.Fatalf("decode recent: %v", err)
	}
	r.Body.Close()
	if len(rec) != 5 || rec[0].Name != "f.md" {
		t.Fatalf("recent = %+v, want len 5 starting with f.md", rec)
	}

	// Directory scan
	r = doReq(http.MethodGet, "api/open?path="+url.QueryEscape(dotDir), nil)
	var dirResp map[string]any
	if err := json.UnmarshalRead(r.Body, &dirResp); err != nil {
		t.Fatalf("decode dir: %v", err)
	}
	r.Body.Close()
	if dirResp["kind"] != "dir" {
		t.Fatalf("dir kind = %v, want dir", dirResp["kind"])
	}

	// file:/// URI resolution
	fileURI := "file:///" + strings.ReplaceAll(mdPath, `\`, "/")
	resolved, err := resolveLocalPath(fileURI, "")
	if err != nil || !strings.EqualFold(resolved, mdPath) {
		t.Fatalf("resolveLocalPath(%q) = %q, %v; want %q", fileURI, resolved, err, mdPath)
	}

	// Session state persistence (active file, mode, watching, scrollTop)
	watchFalse := false
	sessPayload, _ := json.Marshal(sessionState{
		ActivePath:   mdPath,
		ActiveName:   "测试计划.md",
		ActiveIsDisk: true,
		Mode:         "split",
		Watching:     &watchFalse,
		ScrollTop:    240,
	})
	r = doReq(http.MethodPost, "api/session", sessPayload)
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/session status = %d", r.StatusCode)
	}
	r = doReq(http.MethodGet, "api/session", nil)
	var gotSess sessionState
	if err := json.UnmarshalRead(r.Body, &gotSess); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	r.Body.Close()
	if gotSess.ActivePath != mdPath || gotSess.Mode != "split" || gotSess.Watching == nil || *gotSess.Watching || gotSess.ScrollTop != 240 {
		t.Fatalf("session = %+v, want split/watching=false/scroll=240", gotSess)
	}

	// Large (>100KB) non-disk dragged file session + scrollOnly update
	bigContent := strings.Repeat("中文架构文档测试内容\n", 4000)
	bigPayload, _ := json.Marshal(sessionState{
		ActivePath:    "BIG_V5.md",
		ActiveName:    "BIG_V5.md",
		ActiveContent: bigContent,
		Mode:          "read",
		Watching:      &watchFalse,
		ScrollTop:     100,
	})
	r = doReq(http.MethodPost, "api/session", bigPayload)
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("large session status = %d", r.StatusCode)
	}
	scrollPayload, _ := json.Marshal(map[string]any{"scrollOnly": true, "scrollTop": 999})
	r = doReq(http.MethodPost, "api/session", scrollPayload)
	r.Body.Close()
	r = doReq(http.MethodGet, "api/session", nil)
	var gotBig sessionState
	if err := json.UnmarshalRead(r.Body, &gotBig); err != nil {
		t.Fatalf("decode big session: %v", err)
	}
	r.Body.Close()
	if gotBig.ActiveName != "BIG_V5.md" || len(gotBig.ActiveContent) != len(bigContent) || gotBig.ScrollTop != 999 {
		t.Fatalf("big session mismatch: name=%s contentLen=%d scroll=%d", gotBig.ActiveName, len(gotBig.ActiveContent), gotBig.ScrollTop)
	}
}
