# LiteMD

<p align="center">
  <img src="assets/litemd-256.png" alt="LiteMD" width="96" height="96">
</p>

一个**极其轻量、完全离线、零第三方前端依赖**的 Markdown 阅读与编辑工具，同时提供：
- **单文件离线网页版（`md-reader.html`，~126 KB）**：零安装，双击浏览器即可使用。
- **Windows 原生单文件客户端（`LiteMD.exe`，~7 MB）**：纯 Go + 系统自带 Edge WebView2 运行时，日常冷启动窗口拉起仅需 **~30–90 ms**，无命令行黑框，彻底摆脱浏览器沙箱限制。

## 核心特性

- **完整离线 GFM 渲染**：标题大纲（TOC 滚动联动）、表格对齐、嵌套列表、任务清单、脚注、GitHub 提示框（`> [!NOTE]` 等）、内联 `<svg>` 块与 XSS 过滤。
- **零依赖代码语法高亮**：离线支持 JS/TS、Python、Go、Rust、Java、C/C++、SQL、Shell、JSON、YAML、HTML/CSS、Diff，带一键复制。
- **离线 LaTeX 数学公式**：内置递归下降解析器，直接渲染为浏览器原生 MathML（无需 KaTeX 字体包）。
- **离线 Mermaid 纯 SVG 图表**：支持 `flowchart`/`graph`、`sequenceDiagram`、`stateDiagram`、`pie`、`mindmap`、`classDiagram`/`erDiagram`，支持源码切换与导出 SVG。
- **图片与 SVG 全屏缩放查看**：点击文档中的图片或 SVG 即可滚轮无级缩放（20%–800%）、拖动平移与双击切换。
- **阅读 / 双栏 / 编辑三模式**：可拖拽分隔条、滚动同步、Tab 缩进，亮色 / 暗色 / 护眼三种主题，字号与阅读宽度记忆，纯净打印导出 PDF（`Ctrl+P`）。
- **桌面客户端专属能力（`LiteMD.exe`）**：
  - **高分屏锐利显示**：内置 Per-Monitor DPI Awareness v2 清单。
  - **外部修改真正自动刷新**：每 800 ms 原生检测磁盘变更并无感重载（支持 `.gemini`、`AppData` 等任意目录），同时保持滚动位置。
  - **完整会话与窗口记忆**：自动记住窗口大小/最大化状态、最近 5 个打开历史、当前文档、阅读/双栏/编辑模式、自动刷新开关与滚动位置。
  - **一步快捷打开**：支持 `Ctrl+V` 直接粘贴路径 / `file:///` / Markdown 链接或资源管理器复制的文件秒开，也支持拖拽文件或命令行传参打开；`Ctrl+S` 原地覆盖保存。
  - **右键快捷复制**：左上角文件名、「最近」历史与文件树条目均支持右键复制文件名 / 文件路径。

## 下载使用

前往本仓库的 **Actions** 构建产物或 **Releases** 页面下载：
- `LiteMD.exe`：Windows 10/11 直接双击运行（复用系统自带 WebView2 运行时）。
- `md-reader.html`：任意平台直接用现代浏览器打开。

## 本地构建

环境要求：Python 3 + Go 1.27+（Windows 下编译 `.exe` 无需 CGO / GCC）。

```powershell
# 1. 打包单文件离线 HTML
python build.py

# 2. 生成 Windows 图标与 PerMonitorV2 高分屏清单资源
go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -ico assets/litemd.ico -manifest assets/litemd.manifest -o rsrc_windows_amd64.syso

# 3. 运行单元测试
go test -v ./...

# 4. 编译 Windows 单文件原生客户端（无黑框）
$env:CGO_ENABLED="0"
go build -trimpath -ldflags="-H=windowsgui -s -w" -o LiteMD.exe .
```

## 云端编译与发版（GitHub Actions）

已配置 [`.github/workflows/build.yml`](.github/workflows/build.yml)：
- 每次推送到 `main` 分支或在 Actions 页面手动点击 **Run workflow**，都会在 `windows-latest` 上自动编译并更新 **`latest` Release**，直接附上最新的 `LiteMD.exe`、`md-reader.html` 与 `SHA256SUMS.txt` 供一键下载。
- 推送 `v*` 标签（例如 `git tag v1.0.0 && git push origin v1.0.0`）时，自动创建独立版本号的正式 **GitHub Release** 并自动生成更新日志。

## License

[MIT](LICENSE)
