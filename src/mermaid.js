(function () {
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function measureText(s) {
    let w = 0;
    for (const ch of String(s || "")) w += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 14 : 7.8;
    return w;
  }

  const PALETTE = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#06b6d4", "#84cc16"];

  function parseNodeToken(raw) {
    const t = raw.trim();
    const patterns = [
      [/^([A-Za-z0-9_.-]+)\s*\(\(([\s\S]+?)\)\)$/, "circle"],
      [/^([A-Za-z0-9_.-]+)\s*\(\[([\s\S]+?)\]\)$/, "stadium"],
      [/^([A-Za-z0-9_.-]+)\s*\[\(([\s\S]+?)\)\]$/, "cylinder"],
      [/^([A-Za-z0-9_.-]+)\s*\{\{([\s\S]+?)\}\}$/, "hex"],
      [/^([A-Za-z0-9_.-]+)\s*\{([\s\S]+?)\}$/, "diamond"],
      [/^([A-Za-z0-9_.-]+)\s*\[([\s\S]+?)\]$/, "rect"],
      [/^([A-Za-z0-9_.-]+)\s*\(([\s\S]+?)\)$/, "round"]
    ];
    for (const [re, shape] of patterns) {
      const m = t.match(re);
      if (m) {
        let label = m[2].trim().replace(/^"(.*)"$/, "$1").replace(/<br\s*\/?>/gi, "\n");
        return { id: m[1], label, shape };
      }
    }
    const id = t.replace(/[^A-Za-z0-9_.-]/g, "") || t;
    return { id, label: t, shape: "rect" };
  }

  function renderFlowchart(lines, dirOverride) {
    const first = lines[0].trim();
    const dirMatch = first.match(/\b(TD|TB|BT|LR|RL)\b/i);
    const dir = (dirOverride || (dirMatch ? dirMatch[1].toUpperCase() : "TD")).replace("TB", "TD");
    const horiz = dir === "LR" || dir === "RL";
    const rev = dir === "BT" || dir === "RL";

    const nodes = new Map();
    const edges = [];
    const subgraphs = [];
    const sgStack = [];

    function ensureNode(tok) {
      const parsed = typeof tok === "string" ? parseNodeToken(tok) : tok;
      if (!nodes.has(parsed.id)) {
        nodes.set(parsed.id, { id: parsed.id, label: parsed.label, shape: parsed.shape });
      } else if (parsed.label !== parsed.id) {
        const cur = nodes.get(parsed.id);
        cur.label = parsed.label;
        cur.shape = parsed.shape;
      }
      if (sgStack.length) sgStack[sgStack.length - 1].ids.add(parsed.id);
      return parsed.id;
    }

    const opRe = /(<-->|-->|---|-\.->|-\.-|==>|===|--\s+[^-]+\s+-->|--\s+[^-]+\s+---)(?:\s*\|([^|]*)\|)?/g;

    for (let i = 1; i < lines.length; i++) {
      let line = lines[i].trim().replace(/;$/, "");
      if (!line || line.startsWith("%%") || /^(classDef|class|style|linkStyle|click)\b/i.test(line)) continue;
      if (/^subgraph\b/i.test(line)) {
        const title = line.replace(/^subgraph\s*/i, "").replace(/^\w+\s*\[(.*)\]$/, "$1").replace(/^"(.*)"$/, "$1").trim() || "Group";
        const sg = { title, ids: new Set() };
        subgraphs.push(sg);
        sgStack.push(sg);
        continue;
      }
      if (/^end$/i.test(line)) { sgStack.pop(); continue; }

      opRe.lastIndex = 0;
      const matches = [];
      let m;
      while ((m = opRe.exec(line))) matches.push({ idx: m.index, len: m[0].length, op: m[1], lbl: (m[2] || "").trim() });
      if (matches.length) {
        const segs = [];
        let prev = 0;
        matches.forEach((mt) => { segs.push(line.slice(prev, mt.idx).trim()); prev = mt.idx + mt.len; });
        segs.push(line.slice(prev).trim());
        for (let k = 0; k < matches.length; k++) {
          let op = matches[k].op.trim(), lbl = matches[k].lbl;
          const midLbl = op.match(/^--\s+(.+?)\s+(-->|---)$/);
          if (midLbl) { lbl = midLbl[1].trim(); op = midLbl[2]; }
          const lefts = segs[k].split(/\s*&\s*/).filter(Boolean).map(ensureNode);
          const rights = segs[k + 1].split(/\s*&\s*/).filter(Boolean).map(ensureNode);
          lefts.forEach((f) => rights.forEach((t) => {
            edges.push({ from: f, to: t, label: lbl, dashed: op.includes("."), thick: op.includes("="), arrow: op.includes(">"), bi: op.startsWith("<") });
          }));
        }
      } else {
        ensureNode(line);
      }
    }

    if (!nodes.size) return "";

    // Size nodes
    nodes.forEach((n) => {
      const ls = n.label.split("\n");
      const maxW = Math.max(...ls.map(measureText), 32);
      n.w = Math.max(76, Math.ceil(maxW + (n.shape === "diamond" ? 44 : 28)));
      n.h = Math.max(38, ls.length * 18 + (n.shape === "diamond" ? 28 : 18));
      if (n.shape === "circle") { const d = Math.max(n.w, n.h, 46); n.w = d; n.h = d; }
      if (n.shape === "state-dot") { n.w = 22; n.h = 22; }
    });

    // Assign layers via BFS / longest path with cycle protection
    const adj = new Map(), indeg = new Map();
    nodes.forEach((_, id) => { adj.set(id, []); indeg.set(id, 0); });
    edges.forEach((e) => {
      if (e.from !== e.to) {
        adj.get(e.from).push(e.to);
        indeg.set(e.to, indeg.get(e.to) + 1);
      }
    });

    const layer = new Map();
    const queue = [];
    nodes.forEach((_, id) => { if (indeg.get(id) === 0) { layer.set(id, 0); queue.push(id); } });
    if (!queue.length) { const firstId = nodes.keys().next().value; layer.set(firstId, 0); queue.push(firstId); }

    const visited = new Map();
    while (queue.length) {
      const u = queue.shift();
      const lu = layer.get(u) || 0;
      for (const v of adj.get(u)) {
        const cnt = (visited.get(u + "->" + v) || 0) + 1;
        if (cnt > 2) continue;
        visited.set(u + "->" + v, cnt);
        if (!layer.has(v) || layer.get(v) < lu + 1) {
          layer.set(v, Math.min(lu + 1, nodes.size));
          queue.push(v);
        }
      }
    }
    nodes.forEach((_, id) => { if (!layer.has(id)) layer.set(id, 0); });

    const maxLayer = Math.max(...layer.values());
    const layers = Array.from({ length: maxLayer + 1 }, () => []);
    nodes.forEach((n) => {
      const l = rev ? maxLayer - layer.get(n.id) : layer.get(n.id);
      layers[l].push(n);
    });

    const pad = 34, gapMain = 58, gapCross = 28;
    const layerSizes = layers.map((arr) => arr.reduce((acc, n) => acc + (horiz ? n.h : n.w), 0) + Math.max(0, arr.length - 1) * gapCross);
    const maxCross = Math.max(...layerSizes, 120);

    let cursor = pad;
    layers.forEach((arr, idx) => {
      const depth = Math.max(...arr.map((n) => (horiz ? n.w : n.h)), 38);
      let cross = pad + (maxCross - layerSizes[idx]) / 2;
      arr.forEach((n) => {
        if (horiz) { n.x = cursor + (depth - n.w) / 2; n.y = cross; cross += n.h + gapCross; }
        else { n.x = cross; n.y = cursor + (depth - n.h) / 2; cross += n.w + gapCross; }
      });
      cursor += depth + gapMain;
    });

    const totalW = Math.ceil(horiz ? cursor - gapMain + pad : maxCross + pad * 2);
    const totalH = Math.ceil(horiz ? maxCross + pad * 2 : cursor - gapMain + pad);

    let svg = '<svg viewBox="0 0 ' + totalW + " " + totalH + '" width="' + totalW + '" height="' + totalH + '" xmlns="http://www.w3.org/2000/svg">';
    svg += '<defs><marker id="lm-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--fg-muted)"/></marker></defs>';

    // Subgraphs
    subgraphs.forEach((sg) => {
      const list = Array.from(sg.ids).map((id) => nodes.get(id)).filter(Boolean);
      if (!list.length) return;
      const minX = Math.min(...list.map((n) => n.x)) - 14;
      const minY = Math.min(...list.map((n) => n.y)) - 26;
      const maxX = Math.max(...list.map((n) => n.x + n.w)) + 14;
      const maxY = Math.max(...list.map((n) => n.y + n.h)) + 14;
      svg += '<rect x="' + minX + '" y="' + minY + '" width="' + (maxX - minX) + '" height="' + (maxY - minY) + '" rx="8" fill="var(--bg-alt)" fill-opacity="0.55" stroke="var(--border)" stroke-dasharray="5 3"/>';
      svg += '<text x="' + (minX + 10) + '" y="' + (minY + 16) + '" fill="var(--fg-muted)" font-size="11" font-weight="600">' + esc(sg.title) + "</text>";
    });

    // Edges
    edges.forEach((e) => {
      const a = nodes.get(e.from), b = nodes.get(e.to);
      if (!a || !b) return;
      let x1, y1, x2, y2, cx, cy;
      if (a === b) {
        x1 = a.x + a.w; y1 = a.y + a.h * 0.3; x2 = a.x + a.w; y2 = a.y + a.h * 0.7; cx = x1 + 36; cy = a.y + a.h / 2;
      } else if (horiz) {
        const goRight = b.x >= a.x;
        x1 = goRight ? a.x + a.w : a.x; y1 = a.y + a.h / 2;
        x2 = goRight ? b.x : b.x + b.w; y2 = b.y + b.h / 2;
        cx = (x1 + x2) / 2; cy = (y1 + y2) / 2 + (Math.abs(y1 - y2) < 2 && !goRight ? -32 : 0);
      } else {
        const goDown = b.y >= a.y;
        x1 = a.x + a.w / 2; y1 = goDown ? a.y + a.h : a.y;
        x2 = b.x + b.w / 2; y2 = goDown ? b.y : b.y + b.h;
        cx = (x1 + x2) / 2 + (Math.abs(x1 - x2) < 2 && !goDown ? 38 : 0); cy = (y1 + y2) / 2;
      }
      const dash = e.dashed ? ' stroke-dasharray="5 4"' : "";
      const sw = e.thick ? "2.6" : "1.5";
      const mEnd = e.arrow ? ' marker-end="url(#lm-arr)"' : "";
      const mStart = e.bi ? ' marker-start="url(#lm-arr)"' : "";
      svg += '<path d="M ' + x1 + " " + y1 + " Q " + cx + " " + cy + " " + x2 + " " + y2 + '" fill="none" stroke="var(--fg-muted)" stroke-width="' + sw + '"' + dash + mEnd + mStart + "/>";
      if (e.label) {
        const lx = (x1 + 2 * cx + x2) / 4, ly = (y1 + 2 * cy + y2) / 4;
        const lw = Math.ceil(measureText(e.label) + 12);
        svg += '<rect x="' + (lx - lw / 2) + '" y="' + (ly - 9) + '" width="' + lw + '" height="18" rx="4" fill="var(--bg)" stroke="var(--border)" stroke-width="0.8"/>';
        svg += '<text x="' + lx + '" y="' + (ly + 4) + '" text-anchor="middle" fill="var(--fg-muted)" font-size="11">' + esc(e.label) + "</text>";
      }
    });

    // Nodes
    nodes.forEach((n) => {
      const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
      if (n.shape === "state-dot") {
        svg += '<circle cx="' + cx + '" cy="' + cy + '" r="8" fill="var(--fg)"/>';
        return;
      }
      if (n.shape === "diamond") {
        svg += '<polygon points="' + cx + "," + n.y + " " + (n.x + n.w) + "," + cy + " " + cx + "," + (n.y + n.h) + " " + n.x + "," + cy + '" fill="var(--bg-alt)" stroke="var(--accent)" stroke-width="1.5"/>';
      } else if (n.shape === "circle") {
        svg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (n.w / 2) + '" fill="var(--bg-alt)" stroke="var(--accent)" stroke-width="1.5"/>';
      } else if (n.shape === "hex") {
        const dx = 12;
        svg += '<polygon points="' + (n.x + dx) + "," + n.y + " " + (n.x + n.w - dx) + "," + n.y + " " + (n.x + n.w) + "," + cy + " " + (n.x + n.w - dx) + "," + (n.y + n.h) + " " + (n.x + dx) + "," + (n.y + n.h) + " " + n.x + "," + cy + '" fill="var(--bg-alt)" stroke="var(--accent)" stroke-width="1.5"/>';
      } else {
        const rx = n.shape === "stadium" ? n.h / 2 : n.shape === "round" ? 10 : 5;
        svg += '<rect x="' + n.x + '" y="' + n.y + '" width="' + n.w + '" height="' + n.h + '" rx="' + rx + '" fill="var(--bg-alt)" stroke="var(--accent)" stroke-width="1.5"/>';
      }
      const ls = n.label.split("\n");
      const startY = cy - ((ls.length - 1) * 16) / 2 + 4;
      ls.forEach((ln, idx) => {
        svg += '<text x="' + cx + '" y="' + (startY + idx * 16) + '" text-anchor="middle" fill="var(--fg)" font-size="13">' + esc(ln) + "</text>";
      });
    });

    svg += "</svg>";
    return svg;
  }

  function renderSequence(lines) {
    const actors = [];
    const actorMap = new Map();
    const events = [];

    function addActor(id, label) {
      const k = id.trim();
      if (!actorMap.has(k)) {
        const idx = actors.length;
        actors.push({ id: k, label: (label || k).trim() });
        actorMap.set(k, idx);
      } else if (label) {
        actors[actorMap.get(k)].label = label.trim();
      }
    }

    for (let i = 1; i < lines.length; i++) {
      const l = lines[i].trim();
      if (!l || l.startsWith("%%") || /^(activate|deactivate|autonumber)\b/i.test(l)) continue;
      let m = l.match(/^(?:participant|actor)\s+([^\s]+)(?:\s+as\s+(.+))?$/i);
      if (m) { addActor(m[1], m[2] || m[1]); continue; }
      m = l.match(/^Note\s+(left of|right of|over)\s+([^:]+):\s*(.+)$/i);
      if (m) {
        const who = m[2].split(",").map((s) => s.trim());
        who.forEach((w) => addActor(w));
        events.push({ type: "note", pos: m[1].toLowerCase(), who, text: m[3].trim() });
        continue;
      }
      m = l.match(/^(loop|alt|opt|par|else)\b\s*(.*)$/i);
      if (m) { events.push({ type: "block", kind: m[1].toLowerCase(), text: m[2].trim() }); continue; }
      if (/^end$/i.test(l)) { events.push({ type: "end" }); continue; }
      m = l.match(/^([^\s-:>]+)\s*(-->>|->>|-->|->|--x|-x)\s*([^\s:]+)\s*:\s*(.*)$/);
      if (m) {
        addActor(m[1]); addActor(m[3]);
        events.push({ type: "msg", from: m[1], to: m[3], op: m[2], text: m[4].trim() });
      }
    }
    if (!actors.length) return "";

    const colW = 156, padX = 36, topY = 20, boxH = 34, stepY = 44;
    const width = Math.max(320, actors.length * colW + padX * 2);
    const height = topY + boxH + 26 + events.length * stepY + 48;
    const cx = (id) => padX + actorMap.get(id) * colW + colW / 2;

    let svg = '<svg viewBox="0 0 ' + width + " " + height + '" width="' + width + '" height="' + height + '" xmlns="http://www.w3.org/2000/svg">';
    svg += '<defs><marker id="lm-sarr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--fg)"/></marker></defs>';

    actors.forEach((a) => {
      const x = cx(a.id), bw = Math.min(colW - 18, Math.max(76, measureText(a.label) + 22));
      svg += '<line x1="' + x + '" y1="' + (topY + boxH) + '" x2="' + x + '" y2="' + (height - 46) + '" stroke="var(--border)" stroke-dasharray="4 4"/>';
      svg += '<rect x="' + (x - bw / 2) + '" y="' + topY + '" width="' + bw + '" height="' + boxH + '" rx="6" fill="var(--bg-alt)" stroke="var(--accent)" stroke-width="1.4"/>';
      svg += '<text x="' + x + '" y="' + (topY + 21) + '" text-anchor="middle" fill="var(--fg)" font-size="12.5" font-weight="600">' + esc(a.label) + "</text>";
      svg += '<rect x="' + (x - bw / 2) + '" y="' + (height - 46) + '" width="' + bw + '" height="' + boxH + '" rx="6" fill="var(--bg-alt)" stroke="var(--border)"/>';
      svg += '<text x="' + x + '" y="' + (height - 25) + '" text-anchor="middle" fill="var(--fg-muted)" font-size="12">' + esc(a.label) + "</text>";
    });

    let y = topY + boxH + 34;
    const blockStack = [];
    events.forEach((ev) => {
      if (ev.type === "block") {
        if (ev.kind === "else" && blockStack.length) {
          svg += '<line x1="20" y1="' + (y - 10) + '" x2="' + (width - 20) + '" y2="' + (y - 10) + '" stroke="var(--border)" stroke-dasharray="4 3"/>';
          svg += '<text x="28" y="' + (y + 6) + '" fill="var(--fg-muted)" font-size="11">[' + esc(ev.text || "else") + "]</text>";
        } else {
          blockStack.push({ startY: y - 16, kind: ev.kind, text: ev.text });
        }
      } else if (ev.type === "end") {
        const b = blockStack.pop();
        if (b) {
          svg += '<rect x="18" y="' + b.startY + '" width="' + (width - 36) + '" height="' + (y - b.startY) + '" rx="6" fill="none" stroke="var(--border)" stroke-width="1.2"/>';
          svg += '<rect x="18" y="' + b.startY + '" width="' + (measureText(b.kind) + 18) + '" height="18" rx="4" fill="var(--accent-soft)"/>';
          svg += '<text x="26" y="' + (b.startY + 13) + '" fill="var(--accent)" font-size="11" font-weight="600">' + esc(b.kind.toUpperCase()) + "</text>";
          if (b.text) svg += '<text x="' + (measureText(b.kind) + 42) + '" y="' + (b.startY + 13) + '" fill="var(--fg-muted)" font-size="11">' + esc(b.text) + "</text>";
        }
      } else if (ev.type === "note") {
        const xs = ev.who.map(cx);
        let nx = (Math.min(...xs) + Math.max(...xs)) / 2;
        if (ev.pos === "right of") nx = xs[0] + 68;
        if (ev.pos === "left of") nx = xs[0] - 68;
        const nw = Math.max(90, measureText(ev.text) + 20);
        svg += '<rect x="' + (nx - nw / 2) + '" y="' + (y - 14) + '" width="' + nw + '" height="26" rx="4" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1"/>';
        svg += '<text x="' + nx + '" y="' + (y + 3) + '" text-anchor="middle" fill="var(--fg)" font-size="11.5">' + esc(ev.text) + "</text>";
      } else if (ev.type === "msg") {
        const x1 = cx(ev.from), x2 = cx(ev.to), dash = ev.op.startsWith("--") ? ' stroke-dasharray="5 4"' : "";
        if (x1 === x2) {
          svg += '<path d="M ' + x1 + " " + (y - 6) + " L " + (x1 + 42) + " " + (y - 6) + " L " + (x1 + 42) + " " + (y + 12) + " L " + x1 + " " + (y + 12) + '" fill="none" stroke="var(--fg)" stroke-width="1.4"' + dash + ' marker-end="url(#lm-sarr)"/>';
          svg += '<text x="' + (x1 + 48) + '" y="' + (y + 6) + '" fill="var(--fg)" font-size="12">' + esc(ev.text) + "</text>";
        } else {
          svg += '<line x1="' + x1 + '" y1="' + y + '" x2="' + x2 + '" y2="' + y + '" stroke="var(--fg)" stroke-width="1.4"' + dash + ' marker-end="url(#lm-sarr)"/>';
          svg += '<text x="' + ((x1 + x2) / 2) + '" y="' + (y - 7) + '" text-anchor="middle" fill="var(--fg)" font-size="12">' + esc(ev.text) + "</text>";
        }
      }
      y += stepY;
    });
    return svg + "</svg>";
  }

  function renderPie(lines) {
    let title = "";
    const items = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      const tm = l.match(/^pie(?:\s+showData)?\s+title\s+(.+)$/i) || l.match(/^title\s+(.+)$/i);
      if (tm) { title = tm[1].trim(); continue; }
      const dm = l.match(/^"([^"]+)"\s*:\s*([0-9.]+)$/);
      if (dm) items.push({ label: dm[1], val: parseFloat(dm[2]) });
    }
    const total = items.reduce((a, b) => a + b.val, 0);
    if (!total) return "";
    const cx = 130, cy = title ? 150 : 130, r = 95;
    const width = 460, height = Math.max(cy + r + 28, items.length * 24 + 80);
    let svg = '<svg viewBox="0 0 ' + width + " " + height + '" width="' + width + '" height="' + height + '" xmlns="http://www.w3.org/2000/svg">';
    if (title) svg += '<text x="' + (width / 2) + '" y="26" text-anchor="middle" fill="var(--fg)" font-size="15" font-weight="600">' + esc(title) + "</text>";
    let ang = -Math.PI / 2;
    items.forEach((it, idx) => {
      const frac = it.val / total;
      const next = ang + frac * Math.PI * 2;
      const x1 = cx + r * Math.cos(ang), y1 = cy + r * Math.sin(ang);
      const x2 = cx + r * Math.cos(next), y2 = cy + r * Math.sin(next);
      const large = frac > 0.5 ? 1 : 0;
      const col = PALETTE[idx % PALETTE.length];
      if (frac >= 0.999) svg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + col + '"/>';
      else svg += '<path d="M ' + cx + " " + cy + " L " + x1 + " " + y1 + " A " + r + " " + r + " 0 " + large + " 1 " + x2 + " " + y2 + ' Z" fill="' + col + '" stroke="var(--bg)" stroke-width="1.5"/>';
      const ly = 64 + idx * 24;
      svg += '<rect x="260" y="' + (ly - 10) + '" width="12" height="12" rx="3" fill="' + col + '"/>';
      svg += '<text x="280" y="' + ly + '" fill="var(--fg)" font-size="12.5">' + esc(it.label) + " (" + (frac * 100).toFixed(1) + "%)</text>";
      ang = next;
    });
    return svg + "</svg>";
  }

  function renderMindmap(lines) {
    const raw = lines.slice(1).filter((l) => l.trim() && !l.trim().startsWith("%%"));
    if (!raw.length) return "";
    const flow = ["flowchart LR"];
    const stack = [];
    let seq = 0;
    raw.forEach((line) => {
      const indent = line.match(/^(\s*)/)[1].length;
      const label = line.trim().replace(/^[(\[{]+|[)\]}]+$/g, "").trim();
      const id = "m" + (++seq);
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      if (stack.length) flow.push(stack[stack.length - 1].id + " --> " + id + '("' + label.replace(/"/g, "'") + '")');
      else flow.push(id + '(["' + label.replace(/"/g, "'") + '"])');
      stack.push({ indent, id });
    });
    return renderFlowchart(flow, "LR");
  }

  function renderStateOrClass(lines, kind) {
    const flow = ["flowchart TD"];
    let starCount = 0;
    for (let i = 1; i < lines.length; i++) {
      let l = lines[i].trim();
      if (!l || l.startsWith("%%") || l === "{" || l === "}") continue;
      if (kind === "state") {
        const m = l.match(/^(.+?)\s*-->\s*(.+?)(?:\s*:\s*(.+))?$/);
        if (m) {
          const a = m[1].trim() === "[*]" ? "S_START((●))" : m[1].trim();
          const b = m[2].trim() === "[*]" ? ("S_END" + (++starCount) + "((◎))") : m[2].trim();
          flow.push(a + (m[3] ? " -->|" + m[3].trim() + "| " : " --> ") + b);
        }
      } else {
        const m = l.match(/^([A-Za-z0-9_]+)\s*(?:<\|--|--\|>|\*--|o--|--|\.\.>|<\.\.|\|\|--o\{|\}o--\|\||\|\|--\|\|)\s*([A-Za-z0-9_]+)(?:\s*:\s*(.+))?$/);
        if (m) flow.push(m[1] + (m[3] ? " -->|" + m[3].trim() + "| " : " --> ") + m[2]);
      }
    }
    return flow.length > 1 ? renderFlowchart(flow, "TD") : "";
  }

  function renderDiagram(code) {
    const lines = String(code || "").replace(/\r\n?/g, "\n").split("\n").filter((l, idx) => idx > 0 || l.trim());
    while (lines.length && !lines[0].trim()) lines.shift();
    if (!lines.length) return { type: "mermaid", svg: "" };
    const head = lines[0].trim().toLowerCase();
    if (head.startsWith("flowchart") || head.startsWith("graph")) return { type: "Flowchart", svg: renderFlowchart(lines) };
    if (head.startsWith("sequencediagram")) return { type: "Sequence", svg: renderSequence(lines) };
    if (head.startsWith("pie")) return { type: "Pie", svg: renderPie(lines) };
    if (head.startsWith("mindmap")) return { type: "Mindmap", svg: renderMindmap(lines) };
    if (head.startsWith("statediagram")) return { type: "State", svg: renderStateOrClass(lines, "state") };
    if (head.startsWith("classdiagram") || head.startsWith("erdiagram")) return { type: "Diagram", svg: renderStateOrClass(lines, "class") };
    return { type: "Mermaid", svg: "" };
  }

  function renderBox(code) {
    const { type, svg } = renderDiagram(code);
    const body = svg
      ? '<div class="mermaid-svg-wrap">' + svg + '</div><pre class="mermaid-src hidden"><code>' + esc(code) + "</code></pre>"
      : '<pre class="mermaid-src"><code>' + esc(code) + "</code></pre>";
    return (
      '<div class="mermaid-box">' +
      '<div class="mermaid-bar"><span>Mermaid · ' + esc(type) + '</span><span>' +
      (svg ? '<button class="code-copy mermaid-zoom" type="button">放大</button> <button class="code-copy mermaid-toggle" type="button">源码</button> <button class="code-copy mermaid-dl" type="button">导出SVG</button>' : "<span>暂不支持该图类型（已显示源码）</span>") +
      "</span></div>" + body + "</div>"
    );
  }

  window.LiteMermaid = { renderBox, renderDiagram };
})();
