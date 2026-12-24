//go:build windows

package main

import (
	"bytes"
	"cmp"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	json "encoding/json/v2"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

//go:embed md-reader.html
var embeddedHTML []byte

const (
	maxRecentItems = 5
	maxScanFiles   = 2000
	maxSaveBytes   = 32 << 20
)

var (
	mdExts   = []string{".md", ".markdown", ".mdown", ".mkd", ".txt"}
	skipDirs = []string{".git", "node_modules", "__pycache__", ".venv"}
)

type recentItem struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Path      string `json:"path"`
	Content   string `json:"content,omitempty"`
	IsDisk    bool   `json:"isDisk,omitzero"`
	Size      int    `json:"size"`
	OpenedAt  int64  `json:"openedAt"`
	ScrollTop int    `json:"scrollTop"`
}

type sessionState struct {
	ActivePath    string `json:"activePath,omitempty"`
	ActiveName    string `json:"activeName,omitempty"`
	ActiveIsDisk  bool   `json:"activeIsDisk,omitzero"`
	ActiveContent string `json:"activeContent,omitempty"`
	Mode          string `json:"mode,omitempty"`
	Watching      *bool  `json:"watching,omitempty"`
	ScrollTop     int    `json:"scrollTop,omitzero"`
}

type backend struct {
	ln          net.Listener
	srv         *http.Server
	token       string
	htmlBody    []byte
	recentPath  string
	sessionPath string
	ownerHWND   atomic.Uintptr
	recentMu    sync.Mutex
	sessionMu   sync.Mutex
}

func startBackend(dataRoot string) (*backend, error) {
	var tokBytes [16]byte
	_, _ = rand.Read(tokBytes[:])
	token := hex.EncodeToString(tokBytes[:])

	inject := []byte(`<script>window.__LITEMD_NATIVE__={token:"` + token + `"};</script></head>`)
	htmlBody := bytes.Replace(embeddedHTML, []byte("</head>"), inject, 1)

	ln, err := net.Listen("tcp", "127.0.0.1:18429")
	if err != nil {
		ln, err = net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, err
		}
	}

	b := &backend{
		ln:          ln,
		token:       token,
		htmlBody:    htmlBody,
		recentPath:  filepath.Join(dataRoot, "recent.json"),
		sessionPath: filepath.Join(dataRoot, "session.json"),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", b.handleIndex)
	mux.HandleFunc("GET /api/open", b.withAuth(b.handleOpen))
	mux.HandleFunc("GET /api/stat", b.withAuth(b.handleStat))
	mux.HandleFunc("GET /api/asset", b.withAuth(b.handleAsset))
	mux.HandleFunc("POST /api/save", b.withAuth(b.handleSave))
	mux.HandleFunc("GET /api/recent", b.withAuth(b.handleRecentGet))
	mux.HandleFunc("POST /api/recent", b.withAuth(b.handleRecentPost))
	mux.HandleFunc("GET /api/session", b.withAuth(b.handleSessionGet))
	mux.HandleFunc("POST /api/session", b.withAuth(b.handleSessionPost))
	mux.HandleFunc("GET /api/pick-file", b.withAuth(b.handlePickFile))
	mux.HandleFunc("GET /api/pick-dir", b.withAuth(b.handlePickDir))
	mux.HandleFunc("GET /api/clipboard-file", b.withAuth(b.handleClipboardFile))

	b.srv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() { _ = b.srv.Serve(ln) }()
	return b, nil
}

func (b *backend) BaseURL() string {
	return "http://" + b.ln.Addr().String() + "/"
}

func (b *backend) SetOwnerHWND(hwnd uintptr) {
	b.ownerHWND.Store(hwnd)
}

func (b *backend) Close() {
	_ = b.srv.Close()
}

func (b *backend) withAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		got := cmp.Or(r.Header.Get("X-LiteMD-Token"), r.URL.Query().Get("token"))
		if subtle.ConstantTimeCompare([]byte(got), []byte(b.token)) != 1 {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
			return
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	data, err := json.Marshal(v)
	if err != nil {
		http.Error(w, `{"error":"encode failed"}`, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_, _ = w.Write(data)
}

func resolveLocalPath(raw, base string) (string, error) {
	s := strings.Trim(strings.TrimSpace(raw), `"'`)
	if rest, ok := strings.CutPrefix(strings.ToLower(s), "file://"); ok {
		orig := s[len(s)-len(rest):]
		if unesc, err := url.PathUnescape(orig); err == nil {
			orig = unesc
		}
		if len(orig) >= 3 && orig[0] == '/' && orig[2] == ':' {
			orig = orig[1:]
		}
		s = filepath.FromSlash(orig)
	}
	if !filepath.IsAbs(s) && base != "" {
		s = filepath.Join(filepath.Dir(base), s)
	}
	return filepath.Abs(s)
}

func (b *backend) handleIndex(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(b.htmlBody)
}

func (b *backend) handleOpen(w http.ResponseWriter, r *http.Request) {
	p, err := resolveLocalPath(r.URL.Query().Get("path"), r.URL.Query().Get("base"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	st, err := os.Stat(p)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "路径不存在: " + p})
		return
	}
	if st.IsDir() {
		files := scanMarkdownDir(p)
		writeJSON(w, http.StatusOK, map[string]any{"kind": "dir", "path": p, "files": files})
		return
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	b.upsertRecent(recentItem{
		ID:       p,
		Name:     filepath.Base(p),
		Path:     p,
		IsDisk:   true,
		Size:     len(raw),
		OpenedAt: time.Now().UnixMilli(),
	}, true)
	writeJSON(w, http.StatusOK, map[string]any{
		"kind":    "file",
		"path":    p,
		"name":    filepath.Base(p),
		"content": string(raw),
		"mtime":   st.ModTime().UnixMilli(),
		"size":    st.Size(),
	})
}

func scanMarkdownDir(root string) []map[string]string {
	out := make([]map[string]string, 0, 32)
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != root && slices.Contains(skipDirs, d.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if slices.Contains(mdExts, strings.ToLower(filepath.Ext(d.Name()))) {
			if rel, relErr := filepath.Rel(root, p); relErr == nil {
				out = append(out, map[string]string{
					"name":     d.Name(),
					"path":     filepath.ToSlash(rel),
					"fullPath": p,
				})
				if len(out) >= maxScanFiles {
					return fs.SkipAll
				}
			}
		}
		return nil
	})
	slices.SortFunc(out, func(a, b map[string]string) int { return cmp.Compare(a["path"], b["path"]) })
	return out
}

func (b *backend) handleStat(w http.ResponseWriter, r *http.Request) {
	p, err := resolveLocalPath(r.URL.Query().Get("path"), "")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	st, err := os.Stat(p)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"mtime": st.ModTime().UnixMilli(), "size": st.Size()})
}

func (b *backend) handleAsset(w http.ResponseWriter, r *http.Request) {
	p, err := resolveLocalPath(r.URL.Query().Get("rel"), r.URL.Query().Get("base"))
	if err != nil {
		http.Error(w, "bad path", http.StatusBadRequest)
		return
	}
	data, err := os.ReadFile(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ctype := cmp.Or(mime.TypeByExtension(filepath.Ext(p)), http.DetectContentType(data))
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

func (b *backend) handleSave(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxSaveBytes))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	p, err := resolveLocalPath(req.Path, "")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := os.WriteFile(p, []byte(req.Content), 0o644); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	st, err := os.Stat(p)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "mtime": st.ModTime().UnixMilli(), "size": st.Size()})
}

func (b *backend) readRecentLocked() []recentItem {
	raw, err := os.ReadFile(b.recentPath)
	if err != nil {
		return []recentItem{}
	}
	var items []recentItem
	if err := json.Unmarshal(raw, &items); err != nil {
		return []recentItem{}
	}
	return items[:min(len(items), maxRecentItems)]
}

func (b *backend) writeRecentLocked(items []recentItem) {
	if len(items) > maxRecentItems {
		items = items[:maxRecentItems]
	}
	if data, err := json.Marshal(items); err == nil {
		_ = os.WriteFile(b.recentPath, data, 0o644)
	}
}

func (b *backend) handleRecentGet(w http.ResponseWriter, _ *http.Request) {
	b.recentMu.Lock()
	items := b.readRecentLocked()
	b.recentMu.Unlock()
	writeJSON(w, http.StatusOK, items)
}

func (b *backend) upsertRecent(item recentItem, preserveScroll bool) []recentItem {
	b.recentMu.Lock()
	defer b.recentMu.Unlock()

	items := b.readRecentLocked()
	if preserveScroll {
		for _, old := range items {
			if old.ID == item.ID || old.Path == item.Path {
				item.ScrollTop = old.ScrollTop
				break
			}
		}
	}
	items = slices.DeleteFunc(items, func(it recentItem) bool { return it.ID == item.ID || it.Path == item.Path })
	items = append([]recentItem{item}, items...)
	items = items[:min(len(items), maxRecentItems)]
	b.writeRecentLocked(items)
	return items
}

func (b *backend) handleRecentPost(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	var req struct {
		Action    string `json:"action"`
		ID        string `json:"id"`
		Path      string `json:"path"`
		Name      string `json:"name"`
		Content   string `json:"content"`
		IsDisk    bool   `json:"isDisk"`
		Size      int    `json:"size"`
		ScrollTop int    `json:"scrollTop"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	key := cmp.Or(req.ID, req.Path)
	if req.Action == "add" && key != "" {
		items := b.upsertRecent(recentItem{
			ID:        key,
			Name:      cmp.Or(req.Name, filepath.Base(key)),
			Path:      cmp.Or(req.Path, key),
			Content:   req.Content,
			IsDisk:    req.IsDisk,
			Size:      req.Size,
			OpenedAt:  time.Now().UnixMilli(),
			ScrollTop: req.ScrollTop,
		}, false)
		writeJSON(w, http.StatusOK, items)
		return
	}

	b.recentMu.Lock()
	defer b.recentMu.Unlock()

	items := b.readRecentLocked()
	switch req.Action {
	case "clear":
		items = []recentItem{}
	case "remove":
		items = slices.DeleteFunc(items, func(it recentItem) bool { return it.ID == key || it.Path == key })
	case "scroll":
		for i := range items {
			if items[i].ID == key || items[i].Path == key {
				items[i].ScrollTop = req.ScrollTop
			}
		}
	}
	b.writeRecentLocked(items)
	writeJSON(w, http.StatusOK, items)
}

func (b *backend) handlePickFile(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"path": pickFileDialog(b.ownerHWND.Load())})
}

func (b *backend) handlePickDir(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"path": pickDirDialog(b.ownerHWND.Load())})
}

func (b *backend) handleClipboardFile(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"path": clipboardFirstFilePath()})
}

func (b *backend) handleSessionGet(w http.ResponseWriter, _ *http.Request) {
	b.sessionMu.Lock()
	raw, err := os.ReadFile(b.sessionPath)
	b.sessionMu.Unlock()
	if err != nil {
		writeJSON(w, http.StatusOK, sessionState{})
		return
	}
	var st sessionState
	if err := json.Unmarshal(raw, &st); err != nil {
		writeJSON(w, http.StatusOK, sessionState{})
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (b *backend) handleSessionPost(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	var req struct {
		ScrollOnly    bool   `json:"scrollOnly"`
		ActivePath    string `json:"activePath,omitempty"`
		ActiveName    string `json:"activeName,omitempty"`
		ActiveIsDisk  bool   `json:"activeIsDisk,omitzero"`
		ActiveContent string `json:"activeContent,omitempty"`
		Mode          string `json:"mode,omitempty"`
		Watching      *bool  `json:"watching,omitempty"`
		ScrollTop     int    `json:"scrollTop,omitzero"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	b.sessionMu.Lock()
	defer b.sessionMu.Unlock()

	var st sessionState
	if req.ScrollOnly {
		if raw, err := os.ReadFile(b.sessionPath); err == nil {
			_ = json.Unmarshal(raw, &st)
		}
		if st.ActivePath == "" {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		st.ScrollTop = req.ScrollTop
	} else {
		st = sessionState{
			ActivePath:    req.ActivePath,
			ActiveName:    req.ActiveName,
			ActiveIsDisk:  req.ActiveIsDisk,
			ActiveContent: req.ActiveContent,
			Mode:          req.Mode,
			Watching:      req.Watching,
			ScrollTop:     req.ScrollTop,
		}
	}
	data, err := json.Marshal(st)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if err := os.WriteFile(b.sessionPath, data, 0o644); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
