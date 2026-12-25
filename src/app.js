(function () {
  const $ = (id) => document.getElementById(id);

  const WELCOME_MD = [
    "# 欢迎使用 LiteMD",
    "",
    "> [!TIP]",
    "> 这是一个**完全离线、零依赖、单文件**的轻量 Markdown 阅读与编辑工具。直接将 `.md` 文件或整个文件夹拖入窗口即可开始使用。",
    "",
    "## 核心特性",
    "",
    "- [x] **离线 GFM 渲染**：标题、表格、任务列表、脚注[^1]、提示框与嵌套列表",
    "- [x] **代码语法高亮**：支持 JS/TS、Python、Go、Rust、Java、C/C++、SQL、Shell、JSON、YAML、HTML/CSS、Diff",
    "- [x] **离线 LaTeX 公式**：基于浏览器原生 MathML，零字体包依赖",
    "- [x] **离线 Mermaid 图表**：纯 SVG 渲染流程图、时序图、状态图、饼图与思维导图",
    "- [x] **文件自动刷新**：开启顶部「自动刷新」后，外部编辑器保存文件即自动重载",
    "- [x] **双栏编辑与直存**：支持阅读 / 双栏 / 编辑模式切换，支持 `Ctrl+S` 直接写回本地文件",
    "",
    "## 代码高亮示例",
    "",
    "```python",
    "def fibonacci(n: int) -> list[int]:",
    "    \"\"\"Generate Fibonacci sequence.\"\"\"",
    "    a, b, res = 0, 1, []",
    "    for _ in range(n):",
    "        res.append(a)",
    "        a, b = b, a + b",
    "    return res",
    "```",
    "",
    "## LaTeX 数学公式示例",
    "",
    "行内公式示例：欧拉恒等式 $e^{i\\pi} + 1 = 0$，二次方程求根公式 $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$。",
    "",
    "$$",
    "\\sum_{k=1}^{n} k^2 = \\frac{n(n+1)(2n+1)}{6}, \\quad A = \\begin{pmatrix} a_{11} & a_{12} \\\\ a_{21} & a_{22} \\end{pmatrix}",
    "$$",
    "",
    "## Mermaid 流程图与时序图",
    "",
    "```mermaid",
    "flowchart LR",
    "  A([拖入 .md 文件]) --> B{编辑或阅读?}",
    "  B -->|阅读| C[大纲导航 + 自动刷新]",
    "  B -->|编辑| D[双栏实时预览] --> E((Ctrl+S 保存))",
    "```",
    "",
    "```mermaid",
    "sequenceDiagram",
    "  participant U as 外部编辑器",
    "  participant F as 本地文件",
    "  participant R as LiteMD",
    "  U->>F: 保存修改",
    "  R-->>F: 定时检测 lastModified",
    "  F-->>R: 返回新内容并保持滚动位置",
    "```",
    "",
    "## 快捷键速查",
    "",
    "| 快捷键 | 功能 |",
    "| :--- | :--- |",
    "| `Ctrl + O` | 打开本地 Markdown 文件 |",
    "| `Ctrl + S` | 保存修改（写回原文件或下载） |",
    "| `Ctrl + B` | 展开 / 收起侧边栏 |",
    "| `Ctrl + 1 / 2 / 3` | 切换 阅读 / 双栏 / 编辑 模式 |",
    "| `Ctrl + P` | 打印或导出为 PDF |",
    "",
    "[^1]: 离线渲染不向外部发送任何网络请求，保障本地文档隐私安全。"
  ].join("\n");

  const THEMES = ["light", "dark", "sepia"];
  const WIDTHS = ["760px", "960px", "1180px", "100%"];

  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); } catch (_) {} }
  };

  const NATIVE = window.__LITEMD_NATIVE__ || null;

  async function nativeFetch(url, opts) {
    const headers = Object.assign({ "X-LiteMD-Token": NATIVE ? NATIVE.token : "" }, (opts && opts.headers) || {});
    return fetch(url, Object.assign({}, opts || {}, { headers }));
  }

  const state = {
    text: WELCOME_MD,
    fileName: "欢迎使用.md",
    filePath: "",
    nativePath: "",
    fileHandle: null,
    fileObj: null,
    lastModified: 0,
    lastSize: 0,
    dirty: false,
    watching: false,
    watchTimer: null,
    watchAlerted: false,
    mode: "read",
    theme: storage.get("litemd_theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    fontSize: Number(storage.get("litemd_font")) || 16,
    widthIdx: Number(storage.get("litemd_width")) || 1,
    files: new Map(),      // relPath -> { name, path, handle?, file?, fullPath? }
    assetUrls: new Map(),  // relPath -> blobUrl
    nativeRecent: [],
    headings: []
  };

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
  }

  function applyPrefs() {
    document.documentElement.setAttribute("data-theme", state.theme);
    document.documentElement.style.setProperty("--doc-font-size", state.fontSize + "px");
    document.documentElement.style.setProperty("--doc-width", WIDTHS[state.widthIdx] || "960px");
    storage.set("litemd_theme", state.theme);
    storage.set("litemd_font", state.fontSize);
    storage.set("litemd_width", state.widthIdx);
  }

  function resolveRelPath(basePath, rel) {
    if (!rel || /^(https?:|data:|blob:|#|mailto:)/i.test(rel)) return rel;
    const clean = rel.split("?")[0].split("#")[0];
    const parts = (basePath ? basePath.split("/").slice(0, -1) : []).concat(clean.split("/"));
    const stack = [];
    for (const p of parts) {
      if (!p || p === ".") continue;
      if (p === "..") stack.pop();
      else stack.push(p);
    }
    return stack.join("/");
  }

  function renderDoc(preserveScroll) {
    const pane = $("previewPane");
    const savedTop = pane.scrollTop;
    const { html, headings } = window.LiteMarkdown.parse(state.text, {
      resolveAsset: (src) => {
        if (NATIVE && state.nativePath && src && !/^(https?:|data:|blob:|#|mailto:)/i.test(src)) {
          return "/api/asset?base=" + encodeURIComponent(state.nativePath) + "&rel=" + encodeURIComponent(src) + "&token=" + encodeURIComponent(NATIVE.token);
        }
        const key = resolveRelPath(state.filePath, src);
        return state.assetUrls.get(key) || state.assetUrls.get(key.toLowerCase()) || src;
      }
    });
    state.headings = headings;
    $("preview").innerHTML = html;
    if (preserveScroll) pane.scrollTop = savedTop;
    renderToc();
    updateStats();
    bindPreviewActions();
    updateHeader();
  }

  function updateHeader() {
    $("docTitle").textContent = state.fileName;
    $("docTitle").title = state.nativePath || state.filePath || state.fileName;
    document.title = (state.dirty ? "● " : "") + state.fileName + " - LiteMD";
    $("dirtyDot").classList.toggle("hidden", !state.dirty);
    $("btnSave").classList.toggle("hidden", state.mode === "read" && !state.dirty);
    $("statusFile").textContent = state.filePath || state.fileName;
  }

  function copyText(text, label) {
    const val = String(text || "");
    if (!val) return;
    const done = () => showToast("已复制" + (label || "内容"));
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val).then(done).catch(() => copyFallback(val, done));
    } else {
      copyFallback(val, done);
    }
  }

  function hideCtxMenu() {
    $("ctxMenu").classList.add("hidden");
  }

  function showCtxMenu(x, y, items) {
    const menu = $("ctxMenu");
    menu.innerHTML = "";
    items.forEach((it) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ctx-item";
      btn.textContent = it.label;
      btn.addEventListener("click", () => { hideCtxMenu(); it.onClick(); });
      menu.appendChild(btn);
    });
    menu.classList.remove("hidden");
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - rect.width - 8)) + "px";
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - rect.height - 8)) + "px";
  }

  function updateStats() {
    const chars = state.text.replace(/\s+/g, "").length;
    const lines = state.text ? state.text.split(/\r?\n/).length : 0;
    const mins = Math.max(1, Math.ceil(chars / 420));
    $("statusStats").textContent = chars + " 字 · " + lines + " 行 · 预计 " + mins + " 分钟";
  }

  function renderToc() {
    const list = $("tocList"), empty = $("tocEmpty");
    list.innerHTML = "";
    empty.classList.toggle("hidden", state.headings.length > 0);
    if (!state.headings.length) return;
    const minLv = Math.min(...state.headings.map((h) => h.level));
    state.headings.forEach((h) => {
      const a = document.createElement("a");
      a.className = "toc-item";
      a.href = "#" + h.id;
      a.textContent = h.text;
      a.style.paddingLeft = (8 + (h.level - minLv) * 14) + "px";
      a.dataset.target = h.id;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const el = document.getElementById(h.id);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      list.appendChild(a);
    });
  }

  function copyFallback(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (_) {}
    ta.remove();
  }

  function bindPreviewActions() {
    $("preview").querySelectorAll(".code-copy").forEach((btn) => {
      if (btn.classList.contains("mermaid-zoom")) {
        btn.addEventListener("click", () => {
          const svg = btn.closest(".mermaid-box").querySelector(".mermaid-svg-wrap svg");
          if (svg) openMediaViewer(svg);
        });
      } else if (btn.classList.contains("mermaid-toggle")) {
        btn.addEventListener("click", () => {
          const box = btn.closest(".mermaid-box");
          const wrap = box.querySelector(".mermaid-svg-wrap");
          const src = box.querySelector(".mermaid-src");
          const showSrc = src.classList.toggle("hidden") === false;
          if (wrap) wrap.classList.toggle("hidden", showSrc);
          btn.textContent = showSrc ? "图表" : "源码";
        });
      } else if (btn.classList.contains("mermaid-dl")) {
        btn.addEventListener("click", () => {
          const svg = btn.closest(".mermaid-box").querySelector("svg");
          if (!svg) return;
          const blob = new Blob([svg.outerHTML], { type: "image/svg+xml;charset=utf-8" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "diagram.svg";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        });
      } else {
        btn.addEventListener("click", () => {
          const code = btn.closest(".code-block").querySelector("code").textContent;
          const done = () => { btn.textContent = "已复制"; setTimeout(() => (btn.textContent = "复制"), 1200); };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(code).then(done).catch(() => copyFallback(code, done));
          } else {
            copyFallback(code, done);
          }
        });
      }
    });

    // Click image or inline SVG to open zoom lightbox
    $("preview").querySelectorAll("img").forEach((img) => {
      img.addEventListener("click", (e) => {
        if (img.closest("a[href]") && img.width < 120 && img.height < 48) return;
        e.preventDefault();
        openMediaViewer(img);
      });
    });
    $("preview").querySelectorAll("svg").forEach((svg) => {
      svg.addEventListener("click", (e) => {
        e.preventDefault();
        openMediaViewer(svg);
      });
    });

    // Relative .md links inside an opened folder & file:/// links
    $("preview").querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (!href || /^(https?:|#|mailto:)/i.test(href)) return;
      if (/^file:\/\//i.test(href)) {
        a.addEventListener("click", (e) => { e.preventDefault(); openTargetInput(href, true); });
        return;
      }
      if (/\.(md|markdown|mdown|mkd|txt)$/i.test(href.split("#")[0])) {
        a.addEventListener("click", (e) => {
          const target = resolveRelPath(state.filePath, href);
          const entry = state.files.get(target);
          if (entry) { e.preventDefault(); openTreeEntry(entry); return; }
          if (NATIVE && state.nativePath) {
            e.preventDefault();
            openNativeTarget(href.split("#")[0], state.nativePath);
          }
        });
      }
    });
  }

  function isMdName(name) {
    return /\.(md|markdown|mdown|mkd|txt)$/i.test(name);
  }

  function isAssetName(name) {
    return /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(name);
  }

  function clearAssets() {
    state.assetUrls.forEach((url) => URL.revokeObjectURL(url));
    state.assetUrls.clear();
  }

  const RECENT_KEY = "litemd_recent_v1";
  const RECENT_MAX = 5;
  const RECENT_MAX_CHARS = 500000;

  function loadRecent() {
    try {
      const raw = storage.get(RECENT_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(0, RECENT_MAX) : [];
    } catch (_) { return []; }
  }

  function saveRecent(list) {
    const arr = list.slice(0, RECENT_MAX);
    while (arr.length) {
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(arr));
        return;
      } catch (_) {
        arr.pop();
      }
    }
    try { localStorage.removeItem(RECENT_KEY); } catch (_) {}
  }

  function formatTimeAgo(ts) {
    const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diff < 60) return "刚刚";
    if (diff < 3600) return Math.floor(diff / 60) + " 分钟前";
    if (diff < 86400) return Math.floor(diff / 3600) + " 小时前";
    const d = new Date(ts);
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function saveCurrentRecentScroll() {
    const key = NATIVE ? (state.nativePath || state.filePath) : state.filePath;
    if (!key) return;
    if (NATIVE) {
      nativeFetch("/api/recent", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scroll", id: key, path: key, scrollTop: Math.round($("previewPane").scrollTop) })
      }).catch(() => {});
      return;
    }
    const list = loadRecent();
    const item = list.find((it) => it.id === state.filePath);
    if (item) {
      item.scrollTop = $("previewPane").scrollTop;
      saveRecent(list);
    }
  }

  async function syncNativeRecent() {
    if (!NATIVE) return;
    try {
      const res = await nativeFetch("/api/recent");
      if (res.ok) {
        const arr = await res.json();
        if (Array.isArray(arr)) { state.nativeRecent = arr; renderRecent(); }
      }
    } catch (_) {}
  }

  function recordRecent(name, path, text, scrollTop) {
    const id = (NATIVE && state.nativePath) || path || name;
    if (!id) return;
    if (NATIVE) {
      const isDisk = Boolean(state.nativePath);
      const payload = {
        action: "add",
        id,
        path: id,
        name,
        isDisk,
        size: text.length,
        scrollTop: Math.round(scrollTop || 0)
      };
      if (!isDisk && text.length <= RECENT_MAX_CHARS) payload.content = text;
      nativeFetch("/api/recent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then((r) => r.ok ? r.json() : null).then((arr) => {
        if (Array.isArray(arr)) { state.nativeRecent = arr; renderRecent(); }
      }).catch(() => {});
      return;
    }
    const list = loadRecent().filter((it) => it.id !== id);
    list.unshift({
      id,
      name,
      path: id,
      content: text.length <= RECENT_MAX_CHARS ? text : "",
      size: text.length,
      openedAt: Date.now(),
      scrollTop: scrollTop || 0
    });
    saveRecent(list.slice(0, RECENT_MAX));
    renderRecent();
  }

  function isRealDiskPath(it) {
    return Boolean(it && (it.isDisk || /^[a-zA-Z]:[\\/]|^\\\\/.test(it.path || "")));
  }

  function renderRecent() {
    const box = $("recentList"), empty = $("recentEmpty"), clearBtn = $("btnClearRecent");
    const list = NATIVE ? state.nativeRecent : loadRecent();
    box.innerHTML = "";
    empty.classList.toggle("hidden", list.length > 0);
    clearBtn.classList.toggle("hidden", list.length === 0);
    list.forEach((it) => {
      const id = it.id || it.path;
      const activeKey = NATIVE ? (state.nativePath || state.filePath) : state.filePath;
      const row = document.createElement("div");
      row.className = "recent-item" + (id === activeKey ? " active" : "") + (NATIVE && it.missing ? " missing" : "");
      row.title = it.path;
      const info = document.createElement("div");
      info.className = "recent-info";
      const nm = document.createElement("div");
      nm.className = "recent-name";
      nm.textContent = it.name;
      const meta = document.createElement("div");
      meta.className = "recent-meta";
      const kb = ((it.size || 0) / 1024).toFixed(1) + " KB";
      const tag = (NATIVE && it.missing) ? " · 文件已失效" : ((NATIVE && isRealDiskPath(it)) ? " · 实时文件" : (it.content ? " · 缓存快照" : " · 未缓存"));
      meta.textContent = formatTimeAgo(it.openedAt) + " · " + kb + tag;
      info.appendChild(nm);
      info.appendChild(meta);
      const del = document.createElement("button");
      del.className = "recent-del";
      del.type = "button";
      del.textContent = "×";
      del.title = "移除此记录";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        if (NATIVE) {
          nativeFetch("/api/recent", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "remove", path: it.path })
          }).then((r) => r.ok ? r.json() : null).then((arr) => {
            if (Array.isArray(arr)) { state.nativeRecent = arr; renderRecent(); }
          }).catch(() => {});
          return;
        }
        saveRecent(loadRecent().filter((x) => x.id !== id));
        renderRecent();
      });
      row.addEventListener("click", () => openRecentItem(it));
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const fullPath = it.path || it.name;
        const menuItems = [
          { label: "复制文件名", onClick: () => copyText(it.name, "文件名") },
          { label: "复制文件路径", onClick: () => copyText(fullPath, "文件路径") }
        ];
        showCtxMenu(e.clientX, e.clientY, menuItems);
      });
      row.appendChild(info);
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  function showStaleBanner(msg) {
    $("staleMsg").textContent = msg;
    $("staleBanner").classList.remove("hidden");
  }

  function hideStaleBanner() {
    $("staleBanner").classList.add("hidden");
  }

  async function openNativeTarget(targetPath, basePath, restoreScroll) {
    if (!NATIVE || !targetPath) return;
    try {
      const q = "path=" + encodeURIComponent(targetPath) + (basePath ? "&base=" + encodeURIComponent(basePath) : "");
      const res = await nativeFetch("/api/open?" + q);
      const data = await res.json();
      if (!res.ok || data.error) { showToast("打开失败: " + (data.error || res.status)); return; }
      if (data.kind === "dir") {
        clearAssets();
        state.files.clear();
        (data.files || []).forEach((f) => state.files.set(f.path, f));
        switchTab("files");
        renderFileTree();
        const first = Array.from(state.files.values()).sort((a, b) => a.path.localeCompare(b.path))[0];
        if (first) await openNativeTarget(first.fullPath);
        showToast("已加载文件夹（" + state.files.size + " 篇）");
        return;
      }
      await loadText(data.content, data.name, data.path, null, { lastModified: data.mtime, size: data.size }, { nativePath: data.path, restoreScroll: restoreScroll || 0 });
      if (data.renamed) {
        syncNativeRecent();
        showToast("已自动追踪至新文件名 " + data.name);
      } else {
        showToast("已打开 " + data.name);
      }
    } catch (err) {
      showToast("读取本地文件失败: " + err.message);
    }
  }

  async function openRecentItem(item) {
    if (/^https?:\/\//i.test(item.path)) {
      await openTargetInput(item.path, false);
      return;
    }
    if (NATIVE && isRealDiskPath(item)) {
      await openNativeTarget(item.path, "", item.scrollTop || 0);
      return;
    }
    const treeEntry = state.files.get(item.path);
    if (treeEntry) { await openTreeEntry(treeEntry); return; }
    if (item.content) {
      await loadText(item.content, item.name, item.path, null, null, { restoreScroll: item.scrollTop || 0 });
      showToast("已恢复本地缓存快照（若外部已修改，请重新打开或拖入文件）");
      return;
    }
    showToast("该文件过大未缓存全文，请重新选择打开");
    pickFile();
  }

  async function loadText(text, name, path, handle, fileObj, opts) {
    saveCurrentRecentScroll();
    hideStaleBanner();
    state.text = text;
    state.fileName = name;
    state.filePath = path || name;
    state.nativePath = (opts && opts.nativePath) || "";
    state.fileHandle = handle || null;
    state.fileObj = fileObj || null;
    state.watchAlerted = false;
    state.lastModified = fileObj ? fileObj.lastModified : 0;
    state.lastSize = fileObj ? fileObj.size : text.length;
    state.dirty = false;
    $("editor").value = text;
    renderDoc(false);
    const targetScroll = (opts && opts.restoreScroll) || 0;
    $("previewPane").scrollTop = targetScroll;
    renderFileTree();
    if (!(opts && opts.skipRecent)) recordRecent(name, path || name, text, targetScroll);
    saveSession();
  }

  async function openTreeEntry(entry) {
    if (NATIVE && entry.fullPath) { await openNativeTarget(entry.fullPath); return; }
    if (!entry.file) return;
    try {
      const text = await entry.file.text();
      await loadText(text, entry.name, entry.path, null, entry.file);
    } catch (_) {
      showStaleBanner("「" + entry.name + "」已在外部被修改，浏览器禁止重读旧文件快照，请重新打开文件或文件夹。");
      showToast("文件已在外部修改，请重新选择或拖入刷新");
    }
  }

  function renderFileTree() {
    const container = $("fileTree"), empty = $("fileEmpty");
    const q = $("fileFilter").value.trim().toLowerCase();
    const entries = Array.from(state.files.values())
      .filter((f) => !q || f.path.toLowerCase().includes(q))
      .sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));

    container.innerHTML = "";
    empty.classList.toggle("hidden", state.files.size > 0);
    if (!entries.length) return;

    const root = { dirs: new Map(), files: [] };
    entries.forEach((f) => {
      const parts = f.path.split("/");
      let node = root;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { dirs: new Map(), files: [] });
        node = node.dirs.get(parts[i]);
      }
      node.files.push(f);
    });

    function buildDom(node, parent) {
      Array.from(node.dirs.keys()).sort((a, b) => a.localeCompare(b, "zh-CN")).forEach((dName) => {
        const dirEl = document.createElement("div");
        dirEl.className = "tree-dir";
        dirEl.textContent = "▾ " + dName;
        const kids = document.createElement("div");
        kids.className = "tree-children";
        dirEl.addEventListener("click", () => {
          const collapsed = kids.classList.toggle("collapsed");
          dirEl.textContent = (collapsed ? "▸ " : "▾ ") + dName;
        });
        parent.appendChild(dirEl);
        parent.appendChild(kids);
        buildDom(node.dirs.get(dName), kids);
      });
      node.files.forEach((f) => {
        const btn = document.createElement("button");
        btn.className = "tree-file" + (f.path === state.filePath ? " active" : "");
        btn.textContent = f.name;
        btn.title = f.path;
        btn.addEventListener("click", () => openTreeEntry(f));
        btn.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const fullPath = f.fullPath || f.path || f.name;
          showCtxMenu(e.clientX, e.clientY, [
            { label: "复制文件名", onClick: () => copyText(f.name, "文件名") },
            { label: "复制文件路径", onClick: () => copyText(fullPath, "文件路径") }
          ]);
        });
        parent.appendChild(btn);
      });
    }
    buildDom(root, container);
  }

  function switchTab(tab) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $("panelToc").classList.toggle("active", tab === "toc");
    $("panelFiles").classList.toggle("active", tab === "files");
    $("panelRecent").classList.toggle("active", tab === "recent");
    if (tab === "recent") {
      if (NATIVE) syncNativeRecent();
      else renderRecent();
    }
  }

  function setMode(mode) {
    state.mode = mode;
    const app = $("app");
    app.classList.remove("mode-read", "mode-split", "mode-edit");
    app.classList.add("mode-" + mode);
    document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    updateHeader();
    saveSession();
  }

  function parseTargetInput(raw) {
    let s = String(raw || "").trim();
    if (!s) return null;
    const mdLink = s.match(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
    if (mdLink) s = mdLink[1].trim();
    s = s.replace(/^["'<]+|["'>]+$/g, "").trim();
    s = s.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/#.*$/, "");
    if (/^https?:\/\//i.test(s)) {
      const gh = s.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
      return { kind: "http", url: gh ? ("https://raw.githubusercontent.com/" + gh[1] + "/" + gh[2] + "/" + gh[3]) : s };
    }
    if (/^file:\/\//i.test(s)) {
      let p = s.replace(/^file:\/\//i, "");
      try { p = decodeURIComponent(p); } catch (_) {}
      if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1).replace(/\//g, "\\");
      else if (/^localhost\//i.test(p)) p = p.replace(/^localhost\//i, "").replace(/\//g, "\\");
      else if (!p.startsWith("/")) p = "\\\\" + p.replace(/\//g, "\\");
      return { kind: "local", path: p };
    }
    return { kind: "local", path: s };
  }

  async function openTargetInput(raw, allowPickerFallback) {
    const parsed = parseTargetInput(raw);
    if (!parsed) return;
    if (parsed.kind === "http") {
      try {
        showToast("正在加载链接...");
        const res = await fetch(parsed.url);
        if (!res.ok) throw new Error("HTTP " + res.status);
        const text = await res.text();
        const name = decodeURIComponent(parsed.url.split("/").pop().split("?")[0] || "remote.md");
        await loadText(text, name, parsed.url, null, null);
        showToast("已加载 " + name);
      } catch (err) {
        showToast("无法加载该 URL（可能受 CORS 或网络限制）: " + err.message);
      }
      return;
    }
    if (NATIVE) {
      await openNativeTarget(parsed.path);
      return;
    }
    const done = () => {};
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(parsed.path).catch(() => copyFallback(parsed.path, done));
    } else {
      copyFallback(parsed.path, done);
    }
    const looksLikeDir = /[\\/]$/.test(parsed.path) || !/\.[A-Za-z0-9]{1,8}$/.test(parsed.path);
    showToast("已复制规范路径，请在弹出的选择框中按 Ctrl+V 回车即可打开");
    if (allowPickerFallback) {
      (looksLikeDir ? $("dirInput") : $("fileInput")).click();
    }
  }

  async function checkNativeFileChange(allowContentReload) {
    if (!NATIVE || !state.nativePath) return;
    try {
      const r = await nativeFetch("/api/stat?path=" + encodeURIComponent(state.nativePath));
      const st = await r.json();
      if (r.ok) {
        if (st.renamed && st.path) {
          state.nativePath = st.path;
          state.filePath = st.path;
          state.fileName = st.name;
          state.watchAlerted = false;
          hideStaleBanner();
          updateHeader();
          syncNativeRecent();
          saveSession();
          showToast("检测到文件已重命名为 " + st.name);
        }
        if (allowContentReload && !state.dirty && (st.mtime !== state.lastModified || st.size !== state.lastSize)) {
          const r2 = await nativeFetch("/api/open?path=" + encodeURIComponent(state.nativePath));
          const d = await r2.json();
          if (r2.ok && d.kind === "file") {
            state.lastModified = d.mtime;
            state.lastSize = d.size;
            if (d.content !== state.text) {
              state.text = d.content;
              $("editor").value = d.content;
              renderDoc(true);
              recordRecent(state.fileName, state.filePath, d.content, $("previewPane").scrollTop);
              showToast("文件已自动刷新");
            }
          }
        }
      } else if (r.status === 404 && st && st.missing && !state.watchAlerted) {
        state.watchAlerted = true;
        showStaleBanner("「" + state.fileName + "」已被删除或跨盘移动（原路径已失效），仍可继续阅读或按 Ctrl+S 另存。");
        syncNativeRecent();
      }
    } catch (_) {}
  }

  function toggleWatch(force) {
    state.watching = typeof force === "boolean" ? force : !state.watching;
    clearInterval(state.watchTimer);
    state.watchTimer = null;
    $("btnWatch").textContent = "自动刷新: " + (state.watching ? "开" : "关");
    $("btnWatch").classList.toggle("active", state.watching);
    $("statusWatch").classList.toggle("hidden", !state.watching);
    saveSession();
    if (state.watching) {
      state.watchAlerted = false;
      if (!NATIVE && !state.fileHandle && state.fileObj) {
        showToast("已开启变更检测（纯单文件受浏览器沙箱限制，外部修改后会提示一键重载）");
      }
      state.watchTimer = setInterval(async () => {
        if (NATIVE && state.nativePath) {
          await checkNativeFileChange(true);
          return;
        }
        if (state.dirty) return;
        if (state.fileHandle) {
          try {
            const file = await state.fileHandle.getFile();
            if (file.lastModified !== state.lastModified || file.size !== state.lastSize) {
              const text = await file.text();
              state.lastModified = file.lastModified;
              state.lastSize = file.size;
              if (text !== state.text) {
                state.text = text;
                $("editor").value = text;
                renderDoc(true);
                recordRecent(state.fileName, state.filePath, text, $("previewPane").scrollTop);
                showToast("文件已自动刷新");
              }
            }
          } catch (_) {}
        } else if (state.fileObj && !state.watchAlerted) {
          try {
            const text = await state.fileObj.text();
            if (text !== state.text) {
              state.text = text;
              $("editor").value = text;
              renderDoc(true);
              recordRecent(state.fileName, state.filePath, text, $("previewPane").scrollTop);
              showToast("文件已自动刷新");
            }
          } catch (_) {
            state.watchAlerted = true;
            showStaleBanner("检测到「" + state.fileName + "」已在外部修改，纯浏览器页面无法直接重读，请点击重新打开或直接拖入。");
            showToast("检测到外部修改，请重新选择或拖入刷新");
          }
        }
      }, NATIVE ? 800 : 1500);
    }
  }

  async function saveCurrent() {
    if (NATIVE && state.nativePath) {
      try {
        const res = await nativeFetch("/api/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: state.nativePath, content: state.text })
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || res.status);
        if (data.renamed && data.path) {
          state.nativePath = data.path;
          state.filePath = data.path;
          state.fileName = data.name;
          syncNativeRecent();
          saveSession();
        }
        state.lastModified = data.mtime;
        state.lastSize = data.size;
        state.dirty = false;
        updateHeader();
        showToast((data.renamed ? "已保存到重命名后的 " : "已保存到 ") + state.fileName);
        return;
      } catch (err) {
        showToast("保存失败: " + err.message);
        return;
      }
    }
    if (state.fileHandle && state.fileHandle.createWritable) {
      try {
        const writable = await state.fileHandle.createWritable();
        await writable.write(state.text);
        await writable.close();
        const f = await state.fileHandle.getFile();
        state.lastModified = f.lastModified;
        state.lastSize = f.size;
        state.dirty = false;
        updateHeader();
        showToast("已保存到 " + state.fileName);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    const blob = new Blob([state.text], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = state.fileName || "document.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    state.dirty = false;
    if (state.filePath) recordRecent(state.fileName, state.filePath, state.text, $("previewPane").scrollTop);
    updateHeader();
    showToast("已下载 " + a.download);
  }

  // Native Win32 dialogs when running in LiteMD.exe; standard <input> in browser
  async function pickFile() {
    if (NATIVE) {
      try {
        const res = await nativeFetch("/api/pick-file");
        const data = await res.json();
        if (res.ok && data.path) await openNativeTarget(data.path);
      } catch (_) {}
      return;
    }
    $("fileInput").click();
  }
  async function pickDirectory() {
    if (NATIVE) {
      try {
        const res = await nativeFetch("/api/pick-dir");
        const data = await res.json();
        if (res.ok && data.path) await openNativeTarget(data.path);
      } catch (_) {}
      return;
    }
    $("dirInput").click();
  }

  async function readEntryTree(entry, prefix, outFiles) {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      const rel = prefix ? prefix + "/" + f.name : f.name;
      if (isMdName(f.name)) outFiles.set(rel, { name: f.name, path: rel, file: f });
      else if (isAssetName(f.name)) {
        const url = URL.createObjectURL(f);
        state.assetUrls.set(rel, url);
        state.assetUrls.set(rel.toLowerCase(), url);
      }
    } else if (entry.isDirectory) {
      if (entry.name === "node_modules" || entry.name === ".git") return;
      const reader = entry.createReader();
      const entries = await new Promise((res) => {
        const all = [];
        const pump = () => reader.readEntries((batch) => { if (!batch.length) res(all); else { all.push(...batch); pump(); } }, () => res(all));
        pump();
      });
      const nextPrefix = prefix ? prefix + "/" + entry.name : entry.name;
      for (const child of entries) await readEntryTree(child, nextPrefix, outFiles);
    }
  }

  function bindEvents() {
    $("btnSidebar").addEventListener("click", () => $("app").classList.toggle("sidebar-collapsed"));
    $("docTitle").addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const fullPath = state.nativePath || state.filePath || state.fileName;
      const items = [{ label: "复制文件名", onClick: () => copyText(state.fileName, "文件名") }];
      if (fullPath && fullPath !== state.fileName) {
        items.push({ label: "复制文件路径", onClick: () => copyText(fullPath, "文件路径") });
      }
      showCtxMenu(e.clientX, e.clientY, items);
    });
    window.addEventListener("click", (e) => { if (!e.target.closest("#ctxMenu")) hideCtxMenu(); });
    window.addEventListener("blur", hideCtxMenu);
    window.addEventListener("focus", () => { if (NATIVE && state.nativePath) checkNativeFileChange(state.watching); });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") hideCtxMenu(); });
    document.querySelectorAll(".seg-btn").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    document.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    $("btnOpenFile").addEventListener("click", pickFile);
    $("btnOpenDir").addEventListener("click", pickDirectory);
    $("btnSave").addEventListener("click", saveCurrent);
    $("btnWatch").addEventListener("click", () => toggleWatch());
    $("btnFontDown").addEventListener("click", () => { state.fontSize = Math.max(12, state.fontSize - 1); applyPrefs(); });
    $("btnFontUp").addEventListener("click", () => { state.fontSize = Math.min(24, state.fontSize + 1); applyPrefs(); });
    $("btnWidth").addEventListener("click", () => { state.widthIdx = (state.widthIdx + 1) % WIDTHS.length; applyPrefs(); showToast("阅读宽度: " + WIDTHS[state.widthIdx]); });
    $("btnTheme").addEventListener("click", () => {
      state.theme = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
      applyPrefs();
      showToast("主题: " + ({ light: "亮色", dark: "暗色", sepia: "护眼" }[state.theme]));
    });
    $("btnPrint").addEventListener("click", () => window.print());
    $("btnStaleReload").addEventListener("click", () => { hideStaleBanner(); pickFile(); });
    $("btnStaleClose").addEventListener("click", hideStaleBanner);
    $("btnClearRecent").addEventListener("click", () => {
      if (NATIVE) {
        nativeFetch("/api/recent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "clear" })
        }).then(() => { state.nativeRecent = []; renderRecent(); showToast("已清空最近打开历史"); }).catch(() => {});
        return;
      }
      saveRecent([]); renderRecent(); showToast("已清空最近打开历史");
    });
    $("fileFilter").addEventListener("input", renderFileTree);

    $("fileInput").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (f) await loadText(await f.text(), f.name, f.name, null, f);
      e.target.value = "";
    });

    $("dirInput").addEventListener("change", async (e) => {
      const list = Array.from(e.target.files || []);
      if (!list.length) return;
      clearAssets();
      state.files.clear();
      list.forEach((f) => {
        const rel = (f.webkitRelativePath || f.name).replace(/^[^/]+\//, "");
        if (isMdName(f.name)) state.files.set(rel, { name: f.name, path: rel, file: f });
        else if (isAssetName(f.name)) {
          const url = URL.createObjectURL(f);
          state.assetUrls.set(rel, url);
          state.assetUrls.set(rel.toLowerCase(), url);
        }
      });
      switchTab("files");
      renderFileTree();
      const first = Array.from(state.files.values()).sort((a, b) => a.path.localeCompare(b.path))[0];
      if (first) await openTreeEntry(first);
      showToast("已加载 " + state.files.size + " 个 Markdown 文件");
      e.target.value = "";
    });

    // Live editor + Tab indent + scroll sync
    let editTimer = null;
    $("editor").addEventListener("input", (e) => {
      state.text = e.target.value;
      state.dirty = true;
      updateHeader();
      clearTimeout(editTimer);
      editTimer = setTimeout(() => renderDoc(true), 120);
    });
    $("editor").addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const ta = e.target, s = ta.selectionStart, end = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = s + 2;
        ta.dispatchEvent(new Event("input"));
      }
    });
    let syncing = false;
    $("editor").addEventListener("scroll", () => {
      if (syncing || state.mode !== "split") return;
      syncing = true;
      const ta = $("editor"), pv = $("previewPane");
      const ratio = ta.scrollTop / Math.max(1, ta.scrollHeight - ta.clientHeight);
      pv.scrollTop = ratio * (pv.scrollHeight - pv.clientHeight);
      setTimeout(() => (syncing = false), 30);
    });

    // Splitter drag
    $("splitter").addEventListener("mousedown", (e) => {
      e.preventDefault();
      const main = $("editorPane").parentElement;
      const onMove = (ev) => {
        const rect = main.getBoundingClientRect();
        const pct = Math.min(80, Math.max(20, ((ev.clientX - rect.left) / rect.width) * 100));
        $("editorPane").style.flex = "0 0 " + pct + "%";
        $("previewPane").style.flex = "1 1 auto";
      };
      const onUp = () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    // TOC scroll spy
    $("previewPane").addEventListener("scroll", () => {
      if (!state.headings.length) return;
      const top = $("previewPane").getBoundingClientRect().top + 48;
      let activeId = state.headings[0].id;
      for (const h of state.headings) {
        const el = document.getElementById(h.id);
        if (el && el.getBoundingClientRect().top <= top) activeId = h.id;
      }
      $("tocList").querySelectorAll(".toc-item").forEach((a) => a.classList.toggle("active", a.dataset.target === activeId));
    });

    // Drag & drop files or folders (uses webkitGetAsEntry / files to avoid Chromium .gemini block)
    let dragDepth = 0;
    window.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; $("dropOverlay").classList.remove("hidden"); });
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("dropOverlay").classList.add("hidden"); } });
    window.addEventListener("drop", async (e) => {
      e.preventDefault();
      dragDepth = 0;
      $("dropOverlay").classList.add("hidden");
      const items = Array.from(e.dataTransfer.items || []);
      const entry = items.length && items[0].webkitGetAsEntry ? items[0].webkitGetAsEntry() : null;
      if (entry && entry.isDirectory) {
        clearAssets();
        state.files.clear();
        await readEntryTree(entry, "", state.files);
        switchTab("files");
        renderFileTree();
        const first = Array.from(state.files.values()).sort((a, b) => a.path.localeCompare(b.path))[0];
        if (first) await openTreeEntry(first);
        showToast("已加载文件夹（" + state.files.size + " 篇）");
        return;
      }
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) { await loadText(await f.text(), f.name, f.name, null, f); showToast("已打开 " + f.name); return; }
      const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
      if (text) openTargetInput(text.split(/\r?\n/)[0], true);
    });

    // Global Ctrl+V: open copied Explorer file or pasted path / file:/// / https:// link
    window.addEventListener("paste", async (e) => {
      const tag = (document.activeElement && document.activeElement.tagName || "").toLowerCase();
      if (tag === "textarea" || tag === "input") return;
      const files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        if (NATIVE) {
          try {
            const r = await nativeFetch("/api/clipboard-file");
            const d = await r.json();
            if (r.ok && d.path) { await openNativeTarget(d.path); return; }
          } catch (_) {}
        }
        const f = files[0];
        await loadText(await f.text(), f.name, f.name, null, f);
        showToast("已粘贴打开 " + f.name);
        return;
      }
      const raw = (e.clipboardData && e.clipboardData.getData("text") || "").trim();
      if (!raw) return;
      if (/^(?:file:\/\/|https?:\/\/|[a-zA-Z]:[\\/]|\\\\|\[[^\]]*\]\((?:file|https?):\/\/)/i.test(raw.replace(/^["'<]+/, ""))) {
        e.preventDefault();
        openTargetInput(raw, true);
      }
    });

    // Global keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      if (mediaState.open) {
        if (e.key === "Escape") { e.preventDefault(); closeMediaViewer(); }
        else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomMedia(mediaState.scale * 1.2); }
        else if (e.key === "-") { e.preventDefault(); zoomMedia(mediaState.scale / 1.2); }
        else if (e.key === "0") { e.preventDefault(); resetMedia(1); }
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "o") { e.preventDefault(); pickFile(); }
      else if (k === "s") { e.preventDefault(); saveCurrent(); }
      else if (k === "b") { e.preventDefault(); $("app").classList.toggle("sidebar-collapsed"); }
      else if (k === "1") { e.preventDefault(); setMode("read"); }
      else if (k === "2") { e.preventDefault(); setMode("split"); }
      else if (k === "3") { e.preventDefault(); setMode("edit"); }
    });

    // Media lightbox controls (buttons, wheel zoom, drag pan, double-click zoom)
    $("btnMediaClose").addEventListener("click", closeMediaViewer);
    $("btnZoomIn").addEventListener("click", () => zoomMedia(mediaState.scale * 1.25));
    $("btnZoomOut").addEventListener("click", () => zoomMedia(mediaState.scale / 1.25));
    $("btnZoomReset").addEventListener("click", () => resetMedia(1));
    $("btnZoomFit").addEventListener("click", () => fitMedia(2.5));

    const stage = $("mediaStage");
    stage.addEventListener("wheel", (e) => {
      if (!mediaState.open) return;
      e.preventDefault();
      zoomMedia(mediaState.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    }, { passive: false });

    stage.addEventListener("dblclick", () => {
      if (!mediaState.open) return;
      if (Math.abs(mediaState.scale - 1) < 0.08) resetMedia(2);
      else fitMedia(1.5);
    });

    stage.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY, origX = mediaState.tx, origY = mediaState.ty;
      let moved = false;
      stage.classList.add("dragging");
      const onMove = (ev) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
        mediaState.tx = origX + dx;
        mediaState.ty = origY + dy;
        applyMediaTransform();
      };
      const onUp = (ev) => {
        stage.classList.remove("dragging");
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (!moved && ev.target === stage) closeMediaViewer();
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
  }

  const mediaState = { open: false, scale: 1, tx: 0, ty: 0, baseW: 0, baseH: 0 };

  function applyMediaTransform() {
    $("mediaContent").style.transform = "translate(" + mediaState.tx + "px," + mediaState.ty + "px) scale(" + mediaState.scale + ")";
    $("btnZoomReset").textContent = Math.round(mediaState.scale * 100) + "%";
  }

  function zoomMedia(nextScale) {
    mediaState.scale = Math.min(8, Math.max(0.2, nextScale));
    applyMediaTransform();
  }

  function resetMedia(scale) {
    mediaState.scale = scale;
    mediaState.tx = 0;
    mediaState.ty = 0;
    applyMediaTransform();
  }

  function fitMedia(maxScale) {
    const rect = $("mediaStage").getBoundingClientRect();
    const w = mediaState.baseW || 600, h = mediaState.baseH || 400;
    const s = Math.min((rect.width - 64) / w, (rect.height - 64) / h, maxScale || 1.5);
    resetMedia(Math.max(0.25, s));
  }

  function openMediaViewer(node) {
    const content = $("mediaContent");
    content.innerHTML = "";
    const tag = node.tagName.toLowerCase();
    if (tag === "img") {
      const img = document.createElement("img");
      img.src = node.currentSrc || node.src;
      img.alt = node.alt || "";
      mediaState.baseW = node.naturalWidth || node.getBoundingClientRect().width || 600;
      mediaState.baseH = node.naturalHeight || node.getBoundingClientRect().height || 400;
      img.onload = () => {
        mediaState.baseW = img.naturalWidth || mediaState.baseW;
        mediaState.baseH = img.naturalHeight || mediaState.baseH;
        fitMedia(1);
      };
      $("mediaTitle").textContent = (node.alt || "图片预览") + "（滚轮缩放 · 拖动平移 · 双击切换）";
      content.appendChild(img);
    } else {
      const clone = node.cloneNode(true);
      const rect = node.getBoundingClientRect();
      const vb = (node.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
      const w = (vb.length === 4 && vb[2] > 0) ? vb[2] : (parseFloat(node.getAttribute("width")) || rect.width || 600);
      const h = (vb.length === 4 && vb[3] > 0) ? vb[3] : (parseFloat(node.getAttribute("height")) || rect.height || 400);
      if (vb.length !== 4 || !(vb[2] > 0)) clone.setAttribute("viewBox", "0 0 " + w + " " + h);
      clone.setAttribute("width", String(Math.round(w)));
      clone.setAttribute("height", String(Math.round(h)));
      mediaState.baseW = w + 28;
      mediaState.baseH = h + 28;
      $("mediaTitle").textContent = "SVG 矢量图预览（滚轮缩放 · 拖动平移 · 双击切换）";
      content.appendChild(clone);
    }
    mediaState.open = true;
    $("mediaViewer").classList.remove("hidden");
    fitMedia(tag === "img" ? 1 : 1.5);
  }

  function closeMediaViewer() {
    mediaState.open = false;
    $("mediaViewer").classList.add("hidden");
    $("mediaContent").innerHTML = "";
  }

  const SESSION_KEY = "litemd_session_v1";
  let restoringSession = false;

  function saveSession(isUnload) {
    if (restoringSession) return;
    if (isUnload && NATIVE) {
      nativeFetch("/api/session", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scrollOnly: true, scrollTop: Math.round($("previewPane").scrollTop) })
      }).catch(() => {});
      return;
    }
    const activePath = state.nativePath || state.filePath || "";
    const isDisk = Boolean(state.nativePath);
    const payload = {
      activePath,
      activeName: activePath ? state.fileName : "",
      activeIsDisk: isDisk,
      activeContent: (!isDisk && activePath && state.text.length <= RECENT_MAX_CHARS) ? state.text : "",
      mode: state.mode,
      watching: state.watching,
      scrollTop: Math.round($("previewPane").scrollTop)
    };
    if (NATIVE) {
      nativeFetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).catch(() => {});
    } else {
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(payload)); } catch (_) {}
    }
  }

  async function restoreSession() {
    restoringSession = true;
    try {
      let st = null;
      if (NATIVE) {
        try {
          const r = await nativeFetch("/api/session");
          if (r.ok) st = await r.json();
        } catch (_) {}
      } else {
        try { const raw = storage.get(SESSION_KEY); if (raw) st = JSON.parse(raw); } catch (_) {}
      }
      if (st && (st.mode === "read" || st.mode === "split" || st.mode === "edit")) {
        setMode(st.mode);
      }
      if (st && typeof st.watching === "boolean") {
        toggleWatch(st.watching);
      } else if (NATIVE) {
        toggleWatch(true);
      }
      const initFile = NATIVE ? new URLSearchParams(location.search).get("file") : null;
      if (initFile) {
        restoringSession = false;
        await openTargetInput(initFile, false);
        return;
      }
      if (st && st.activePath) {
        if (/^https?:\/\//i.test(st.activePath)) {
          await openTargetInput(st.activePath, false);
        } else if (NATIVE && (st.activeIsDisk || /^[a-zA-Z]:[\\/]|^\\\\/.test(st.activePath))) {
          await openNativeTarget(st.activePath, "", st.scrollTop || 0);
        } else if (st.activeContent) {
          await loadText(st.activeContent, st.activeName || st.activePath, st.activePath, null, null, { restoreScroll: st.scrollTop || 0, skipRecent: true });
        }
      }
    } finally {
      restoringSession = false;
    }
  }

  applyPrefs();
  bindEvents();
  window.addEventListener("beforeunload", () => { saveCurrentRecentScroll(); saveSession(true); });
  $("editor").value = state.text;
  renderDoc(false);
  if (NATIVE) {
    window.__litemdOpenNative = openNativeTarget;
    syncNativeRecent();
  } else {
    renderRecent();
  }
  restoreSession();
})();
