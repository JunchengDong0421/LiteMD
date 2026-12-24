(function () {
  function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function safeUrl(url) {
    const u = String(url || "").trim();
    if (/^(javascript|vbscript|data:text\/html):/i.test(u.replace(/\s+/g, ""))) return "#";
    return u;
  }

  function slugify(text, used) {
    let base = text.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\w\u4e00-\u9fff\s-]/g, "").trim().replace(/\s+/g, "-") || "section";
    let slug = base, n = 1;
    while (used.has(slug)) slug = base + "-" + (++n);
    used.add(slug);
    return slug;
  }

  function sanitizeHtmlLine(html) {
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }

  function parseInline(text, ctx) {
    const tokens = [];
    const hold = (html) => { const idx = tokens.length; tokens.push(html); return "\x00T" + idx + "\x00"; };

    // Inline code spans (must run before escape & math processing)
    let s = text.replace(/(`+)([\s\S]*?)\1/g, (_, _ticks, code) => hold("<code>" + escHtml(code.trim()) + "</code>"));

    // Escaped literal dollar signs (prevent \$100 ... \$200 from triggering inline math)
    s = s.replace(/\\\$/g, () => hold("$"));

    // Inline math: \(...\) and $...$ (must run before general escapes so \{, \\, \, stay intact)
    s = s.replace(/\\\((.+?)\\\)/g, (_, tex) => {
      const m = window.LiteMath ? window.LiteMath.render(tex, false) : escHtml(tex);
      return hold('<span class="math-inline">' + m + "</span>");
    });
    s = s.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (full, tex) => {
      if (/^\d+(?:\.\d+)?$/.test(tex)) return full;
      const m = window.LiteMath ? window.LiteMath.render(tex, false) : escHtml(tex);
      return hold('<span class="math-inline">' + m + "</span>");
    });

    // Escaped characters
    s = s.replace(/\\([\\`*_{}\[\]()#+\-.!~|$<>])/g, (_, ch) => hold(escHtml(ch)));

    // Images ![alt](url "title")
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url, title) => {
      let src = safeUrl(url);
      if (ctx.resolveAsset) src = ctx.resolveAsset(src);
      const t = title ? ' title="' + escHtml(title) + '"' : "";
      return hold('<img src="' + escHtml(src) + '" alt="' + escHtml(alt) + '"' + t + ' loading="lazy">');
    });

    // Links [label](url "title")
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
      const href = safeUrl(url);
      const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener"' : "";
      const t = title ? ' title="' + escHtml(title) + '"' : "";
      return hold('<a href="' + escHtml(href) + '"' + ext + t + ">" + parseInline(label, ctx) + "</a>");
    });

    // Footnote refs [^id]
    s = s.replace(/\[\^([^\]]+)\]/g, (_, id) => {
      const eid = escHtml(id);
      return hold('<sup class="fn-ref"><a href="#fn-' + eid + '" id="fnref-' + eid + '">[' + eid + "]</a></sup>");
    });

    // Autolinks <https://...>
    s = s.replace(/<(https?:\/\/[^\s<>]+)>/g, (_, url) =>
      hold('<a href="' + escHtml(url) + '" target="_blank" rel="noopener">' + escHtml(url) + "</a>")
    );

    // Preserve safe inline HTML tags (kbd, sub, sup, br, u, mark, span, a, img, details, summary)
    s = s.replace(/<(\/?(?:kbd|sub|sup|br|u|mark|small|del|ins|details|summary|hr)(?:\s+[^>]*)?)\s*>/gi, (m) => hold(sanitizeHtmlLine(m)));

    s = escHtml(s);
    s = s.replace(/\*\*\*([\s\S]+?)\*\*\*/g, "<strong><em>$1</em></strong>");
    s = s.replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([\s\S]+?)__/g, "<strong>$1</strong>");
    s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, "<em>$1</em>");
    s = s.replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/~~([\s\S]+?)~~/g, "<del>$1</del>");
    s = s.replace(/==([\s\S]+?)==/g, "<mark>$1</mark>");
    s = s.replace(/  \n/g, "<br>");

    return s.replace(/\x00T(\d+)\x00/g, (_, idx) => tokens[Number(idx)]);
  }

  function splitTableRow(line) {
    let t = line.trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|")) t = t.slice(0, -1);
    const cells = [];
    let cur = "";
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (ch === "\\" && t[i + 1] === "|") { cur += "|"; i++; continue; }
      if (ch === "|") { cells.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableSep(line) {
    const t = line.trim();
    return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(t) || /^\|\s*:?-{3,}:?\s*\|$/.test(t);
  }

  function renderCodeBlock(lang, code) {
    const low = (lang || "").trim().toLowerCase();
    if (low === "mermaid" && window.LiteMermaid) {
      return window.LiteMermaid.renderBox(code);
    }
    if ((low === "math" || low === "latex" || low === "tex") && window.LiteMath) {
      return '<div class="math-block">' + window.LiteMath.render(code, true) + "</div>";
    }
    const highlighted = window.LiteHighlight ? window.LiteHighlight.highlight(code, low) : escHtml(code);
    const label = escHtml(low || "text");
    return (
      '<div class="code-block">' +
      '<div class="code-header"><span>' + label + '</span><button class="code-copy" type="button">复制</button></div>' +
      '<pre><code class="lang-' + label + '">' + highlighted + "</code></pre></div>"
    );
  }

  function parseBlocks(lines, ctx) {
    const out = [];
    let i = 0;
    const n = lines.length;

    while (i < n) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // Fenced code blocks
      const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)/);
      if (fenceMatch) {
        const marker = fenceMatch[1], lang = fenceMatch[2] || "";
        const buf = [];
        i++;
        while (i < n && !new RegExp("^ {0,3}" + marker[0] + "{" + marker.length + ",}\\s*$").test(lines[i])) {
          buf.push(lines[i++]);
        }
        if (i < n) i++;
        out.push(renderCodeBlock(lang, buf.join("\n")));
        continue;
      }

      // Display math block: $$...$$ or \[...\]
      const trimmed = line.trim();
      if (trimmed.startsWith("$$")) {
        let tex = "";
        if (trimmed.length > 2 && trimmed.endsWith("$$")) {
          tex = trimmed.slice(2, -2).trim();
          i++;
        } else {
          const buf = [trimmed.slice(2)];
          i++;
          while (i < n && !lines[i].trim().endsWith("$$")) buf.push(lines[i++]);
          if (i < n) { buf.push(lines[i].trim().slice(0, -2)); i++; }
          tex = buf.join("\n").trim();
        }
        const m = window.LiteMath ? window.LiteMath.render(tex, true) : escHtml(tex);
        out.push('<div class="math-block">' + m + "</div>");
        continue;
      }
      if (trimmed === "\\[") {
        const buf = [];
        i++;
        while (i < n && lines[i].trim() !== "\\]") buf.push(lines[i++]);
        if (i < n) i++;
        const m = window.LiteMath ? window.LiteMath.render(buf.join("\n").trim(), true) : escHtml(buf.join("\n"));
        out.push('<div class="math-block">' + m + "</div>");
        continue;
      }

      // ATX Headings
      const hMatch = line.match(/^ {0,3}(#{1,6})(?:\s+|$)(.*?)(?:\s+#+\s*)?$/);
      if (hMatch) {
        const level = hMatch[1].length;
        const rawText = hMatch[2].trim();
        const id = slugify(rawText, ctx.slugs);
        ctx.headings.push({ level, text: rawText.replace(/[*_`~]/g, ""), id });
        out.push("<h" + level + ' id="' + id + '">' + parseInline(rawText, ctx) + "</h" + level + ">");
        i++;
        continue;
      }

      // Horizontal rule
      if (/^ {0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
        out.push("<hr>");
        i++;
        continue;
      }

      // Blockquote & GitHub Callout
      if (/^ {0,3}>/.test(line)) {
        const qLines = [];
        while (i < n && (/^ {0,3}>/.test(lines[i]) || (lines[i].trim() && qLines.length && !/^ {0,3}(#{1,6}\s|```|~~~|[-*+]\s|\d+\.\s)/.test(lines[i])))) {
          qLines.push(lines[i].replace(/^ {0,3}>\s?/, ""));
          i++;
        }
        const alertMatch = qLines[0] && qLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
        if (alertMatch) {
          const kind = alertMatch[1].toLowerCase();
          const labels = { note: "说明", tip: "提示", important: "重要", warning: "警告", caution: "注意" };
          out.push('<div class="callout callout-' + kind + '"><div class="callout-title">' + labels[kind] + "</div>" + parseBlocks(qLines.slice(1), ctx) + "</div>");
        } else {
          out.push("<blockquote>" + parseBlocks(qLines, ctx) + "</blockquote>");
        }
        continue;
      }

      // GFM Table
      if (i + 1 < n && line.includes("|") && isTableSep(lines[i + 1])) {
        const headers = splitTableRow(line);
        const aligns = splitTableRow(lines[i + 1]).map((c) => {
          const l = c.startsWith(":"), r = c.endsWith(":");
          return l && r ? "center" : r ? "right" : l ? "left" : "";
        });
        i += 2;
        const rows = [];
        while (i < n && lines[i].trim() && lines[i].includes("|")) {
          rows.push(splitTableRow(lines[i++]));
        }
        let html = '<div class="table-wrap"><table><thead><tr>';
        headers.forEach((h, idx) => {
          const a = aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : "";
          html += "<th" + a + ">" + parseInline(h, ctx) + "</th>";
        });
        html += "</tr></thead><tbody>";
        rows.forEach((r) => {
          html += "<tr>";
          for (let c = 0; c < headers.length; c++) {
            const a = aligns[c] ? ' style="text-align:' + aligns[c] + '"' : "";
            html += "<td" + a + ">" + parseInline(r[c] || "", ctx) + "</td>";
          }
          html += "</tr>";
        });
        html += "</tbody></table></div>";
        out.push(html);
        continue;
      }

      // Lists (unordered / ordered / nested / task list)
      const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (listMatch) {
        const res = parseList(lines, i, ctx);
        out.push(res.html);
        i = res.next;
        continue;
      }

      // Safe block HTML (<svg>, <details>, <div>, <table>, <p>, <hr>, etc.)
      if (/^ {0,3}<svg\b/i.test(line)) {
        const htmlBuf = [sanitizeHtmlLine(line)];
        if (!/<\/svg>/i.test(line)) {
          i++;
          while (i < n) {
            htmlBuf.push(sanitizeHtmlLine(lines[i]));
            if (/<\/svg>/i.test(lines[i++])) break;
          }
        } else {
          i++;
        }
        out.push('<div class="svg-block">' + htmlBuf.join("\n") + "</div>");
        continue;
      }
      if (/^ {0,3}<(details|summary|div|section|figure|figcaption|center|table|p|hr|br|img)\b/i.test(line)) {
        const htmlBuf = [sanitizeHtmlLine(line)];
        i++;
        while (i < n && lines[i].trim() !== "") htmlBuf.push(sanitizeHtmlLine(lines[i++]));
        out.push(htmlBuf.join("\n"));
        continue;
      }

      // Paragraph (check setext heading)
      const pLines = [line];
      i++;
      if (i < n && /^ {0,3}(=+|-+)\s*$/.test(lines[i]) && !pLines[0].includes("|")) {
        const level = lines[i].trim().startsWith("=") ? 1 : 2;
        const rawText = pLines[0].trim();
        const id = slugify(rawText, ctx.slugs);
        ctx.headings.push({ level, text: rawText.replace(/[*_`~]/g, ""), id });
        out.push("<h" + level + ' id="' + id + '">' + parseInline(rawText, ctx) + "</h" + level + ">");
        i++;
        continue;
      }
      while (
        i < n && lines[i].trim() &&
        !/^ {0,3}(#{1,6}\s|```|~~~|>|\$\$|\\\[|[-*+]\s|\d+\.\s|(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$)/.test(lines[i]) &&
        !(i + 1 < n && lines[i].includes("|") && isTableSep(lines[i + 1]))
      ) {
        pLines.push(lines[i++]);
      }
      out.push("<p>" + parseInline(pLines.join("\n"), ctx) + "</p>");
    }
    return out.join("\n");
  }

  function parseList(lines, start, ctx) {
    const first = lines[start].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    const baseIndent = first[1].length;
    const ordered = /\d+\./.test(first[2]);
    const tag = ordered ? "ol" : "ul";
    const startNum = ordered ? parseInt(first[2], 10) : 1;
    let html = "<" + tag + (ordered && startNum !== 1 ? ' start="' + startNum + '"' : "") + ">";
    let i = start;

    while (i < lines.length) {
      const m = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (!m || m[1].length < baseIndent) break;
      if (m[1].length > baseIndent) {
        const sub = parseList(lines, i, ctx);
        html = html.replace(/<\/li>$/, "") + sub.html + "</li>";
        i = sub.next;
        continue;
      }
      if (/\d+\./.test(m[2]) !== ordered) break;
      let content = m[3];
      i++;
      const cont = [];
      while (i < lines.length) {
        if (!lines[i].trim()) { i++; break; }
        const nm = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+/);
        if (nm && nm[1].length <= baseIndent) break;
        if (nm && nm[1].length > baseIndent) break;
        cont.push(lines[i].trim());
        i++;
      }
      if (cont.length) content += " " + cont.join(" ");
      const task = content.match(/^\[( |x|X)\]\s+(.*)$/);
      if (task) {
        const checked = task[1].toLowerCase() === "x" ? " checked" : "";
        html += '<li class="task-item"><input type="checkbox" disabled' + checked + ">" + parseInline(task[2], ctx) + "</li>";
      } else {
        html += "<li>" + parseInline(content, ctx) + "</li>";
      }
    }
    html += "</" + tag + ">";
    return { html, next: i };
  }

  function parse(src, opts) {
    const text = String(src || "").replace(/\r\n?/g, "\n");
    let lines = text.split("\n");
    // Strip YAML frontmatter
    if (lines[0] && lines[0].trim() === "---") {
      const end = lines.indexOf("---", 1);
      if (end > 0 && end < 40) lines = lines.slice(end + 1);
    }
    // Extract footnote definitions
    const footnotes = [];
    const bodyLines = [];
    for (let i = 0; i < lines.length; i++) {
      const fn = lines[i].match(/^\[\^([^\]]+)\]:\s*(.*)$/);
      if (fn) footnotes.push({ id: fn[1], text: fn[2] });
      else bodyLines.push(lines[i]);
    }
    const ctx = { headings: [], slugs: new Set(), resolveAsset: opts && opts.resolveAsset };
    let html = parseBlocks(bodyLines, ctx);
    if (footnotes.length) {
      html += '<section class="footnotes"><ol>';
      footnotes.forEach((f) => {
        const eid = escHtml(f.id);
        html += '<li id="fn-' + eid + '">' + parseInline(f.text, ctx) + ' <a href="#fnref-' + eid + '">↩</a></li>';
      });
      html += "</ol></section>";
    }
    return { html, headings: ctx.headings };
  }

  window.LiteMarkdown = { parse, escHtml };
})();
