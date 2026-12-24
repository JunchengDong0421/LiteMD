(function () {
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  const KW_SETS = {
    js: "async await break case catch class const continue debugger default delete do else enum export extends finally for from function if import in instanceof interface let new of package private protected public return static super switch this throw try type typeof var void while with yield true false null undefined",
    py: "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self",
    go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil iota",
    rs: "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while true false Some None Ok Err",
    c: "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace template typename virtual override final public private protected new delete nullptr true false using include define",
    java: "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null record var",
    sh: "if then else elif fi for in do done while until case esac function select return exit export local readonly unset trap shift echo printf cd pwd ls rm cp mv mkdir cat grep sed awk sudo",
    sql: "SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE ALTER DROP TABLE INDEX VIEW JOIN LEFT RIGHT INNER OUTER FULL ON GROUP BY ORDER ASC DESC HAVING LIMIT OFFSET AS AND OR NOT IN IS NULL LIKE BETWEEN UNION ALL DISTINCT CASE WHEN THEN ELSE END PRIMARY KEY FOREIGN REFERENCES DEFAULT UNIQUE",
    css: "important media keyframes import supports from to"
  };

  const LANG_MAP = {
    js: "js", javascript: "js", ts: "js", typescript: "js", jsx: "js", tsx: "js",
    py: "py", python: "py",
    go: "go", golang: "go",
    rs: "rs", rust: "rs",
    c: "c", h: "c", cpp: "c", cxx: "c", cc: "c", hpp: "c", cs: "c", csharp: "c",
    java: "java", kt: "java", kotlin: "java",
    sh: "sh", bash: "sh", zsh: "sh", shell: "sh", ps1: "sh", powershell: "sh",
    sql: "sql", mysql: "sql", postgres: "sql", postgresql: "sql",
    html: "xml", xml: "xml", svg: "xml", vue: "xml", svelte: "xml",
    css: "css", scss: "css", less: "css",
    json: "json", jsonc: "json",
    yaml: "yaml", yml: "yaml", toml: "yaml",
    diff: "diff", patch: "diff"
  };

  function highlightXml(code) {
    return esc(code).replace(/(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?)([\w:-]+)([\s\S]*?)(\/?&gt;)/g, (m, com, open, tag, attrs, close) => {
      if (com) return '<span class="tok-com">' + com + "</span>";
      const a = attrs.replace(/([\w:-]+)(\s*=\s*)("[^"]*"|'[^']*')/g, '<span class="tok-attr">$1</span>$2<span class="tok-str">$3</span>');
      return open + '<span class="tok-tag">' + tag + "</span>" + a + close;
    });
  }

  function highlightDiff(code) {
    return code.split("\n").map((line) => {
      const e = esc(line);
      if (line.startsWith("+") && !line.startsWith("+++")) return '<span class="tok-tag">' + e + "</span>";
      if (line.startsWith("-") && !line.startsWith("---")) return '<span class="tok-kw">' + e + "</span>";
      if (line.startsWith("@@")) return '<span class="tok-fn">' + e + "</span>";
      return e;
    }).join("\n");
  }

  function highlightYaml(code) {
    return code.split("\n").map((line) => {
      const e = esc(line);
      if (/^\s*#/.test(line)) return '<span class="tok-com">' + e + "</span>";
      return e
        .replace(/^(\s*-?\s*)([\w.-]+)(\s*:)/, '$1<span class="tok-attr">$2</span>$3')
        .replace(/(:\s*)("(?:\\.|[^"])*"|'(?:\\.|[^'])*')/, '$1<span class="tok-str">$2</span>')
        .replace(/(:\s*)(true|false|null|~|\d+(?:\.\d+)?)(\s*(?:#.*)?)$/, '$1<span class="tok-num">$2</span>$3')
        .replace(/(#.*)$/, '<span class="tok-com">$1</span>');
    }).join("\n");
  }

  function highlightJson(code) {
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    let out = "", last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      if (m[1]) {
        out += '<span class="' + (m[2] ? "tok-attr" : "tok-str") + '">' + esc(m[1]) + "</span>" + (m[2] || "");
      } else if (m[3]) {
        out += '<span class="tok-kw">' + m[3] + "</span>";
      } else {
        out += '<span class="tok-num">' + m[0] + "</span>";
      }
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  function highlightCode(code, family) {
    const kws = new Set((KW_SETS[family] || KW_SETS.js).split(" "));
    const isSql = family === "sql";
    const hashCom = family === "py" || family === "sh";
    const dashCom = isSql;
    const re = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|#[^\n]*|--[^\n]*|\b0x[\da-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_]\w*\b/g;
    let out = "", last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      const t = m[0];
      const nextCh = code[re.lastIndex] || "";
      if (t.startsWith("/*") || t.startsWith("//") || (hashCom && t.startsWith("#")) || (dashCom && t.startsWith("--"))) {
        out += '<span class="tok-com">' + esc(t) + "</span>";
      } else if (t.startsWith('"') || t.startsWith("'") || t.startsWith("`")) {
        out += '<span class="tok-str">' + esc(t) + "</span>";
      } else if (/^\d/.test(t)) {
        out += '<span class="tok-num">' + esc(t) + "</span>";
      } else if (t.startsWith("#") || t.startsWith("--")) {
        out += esc(t);
      } else if (kws.has(isSql ? t.toUpperCase() : t)) {
        out += '<span class="tok-kw">' + esc(t) + "</span>";
      } else if (nextCh === "(") {
        out += '<span class="tok-fn">' + esc(t) + "</span>";
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(t) && t.length > 1) {
        out += '<span class="tok-type">' + esc(t) + "</span>";
      } else {
        out += esc(t);
      }
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  function highlight(code, lang) {
    const fam = LANG_MAP[(lang || "").toLowerCase()];
    if (!fam) return esc(code);
    if (fam === "xml") return highlightXml(code);
    if (fam === "diff") return highlightDiff(code);
    if (fam === "yaml") return highlightYaml(code);
    if (fam === "json") return highlightJson(code);
    return highlightCode(code, fam);
  }

  window.LiteHighlight = { highlight };
})();
