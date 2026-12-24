from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
OUT = ROOT / "md-reader.html"

JS_ORDER = [
    "highlight.js",
    "math.js",
    "mermaid.js",
    "markdown.js",
    "app.js",
]

def minify_css(css: str) -> str:
    css = re.sub(r"/\*[\s\S]*?\*/", "", css)
    css = re.sub(r"\s*([{:;,}])\s*", r"\1", css)
    css = re.sub(r"\s+", " ", css)
    return css.strip()

def build() -> None:
    html = (SRC / "index.html").read_text(encoding="utf-8")
    css = (SRC / "styles.css").read_text(encoding="utf-8")
    js_parts = []
    for name in JS_ORDER:
        content = (SRC / name).read_text(encoding="utf-8")
        js_parts.append(f"// --- {name} ---\n{content}")
    combined_js = "\n".join(js_parts)
    # Escape closing script tags safely if any appear inside string literals
    combined_js = combined_js.replace("</script>", "<\\/script>")
    out = html.replace("/*__INLINE_CSS__*/", minify_css(css))
    out = out.replace("/*__INLINE_JS__*/", combined_js)
    OUT.write_text(out, encoding="utf-8", newline="\n")
    size_kb = OUT.stat().st_size / 1024
    print(f"Built {OUT} ({size_kb:.1f} KB)")

if __name__ == "__main__":
    build()
