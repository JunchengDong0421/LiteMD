(function () {
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  const SYM = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η",
    theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ",
    pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ",
    phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ",
    Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    pm: "±", mp: "∓", times: "×", div: "÷", cdot: "·", ast: "∗", star: "⋆", circ: "∘", bullet: "•",
    oplus: "⊕", otimes: "⊗", odot: "⊙", ldots: "…", dots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱",
    le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼",
    simeq: "≃", cong: "≅", propto: "∝", ll: "≪", gg: "≫", prec: "≺", succ: "≻", mid: "∣", parallel: "∥", perp: "⊥",
    infty: "∞", partial: "∂", nabla: "∇", forall: "∀", exists: "∃", nexists: "∄", neg: "¬", lnot: "¬",
    land: "∧", lor: "∨", wedge: "∧", vee: "∨", in: "∈", notin: "∉", ni: "∋",
    subset: "⊂", supset: "⊃", subseteq: "⊆", supseteq: "⊇", cup: "∪", cap: "∩", setminus: "∖",
    emptyset: "∅", varnothing: "∅", top: "⊤", bot: "⊥", angle: "∠", triangle: "△", square: "□",
    to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", uparrow: "↑", downarrow: "↓",
    Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", implies: "⟹", iff: "⟺", mapsto: "↦",
    longleftarrow: "⟵", longrightarrow: "⟶", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
    hbar: "ℏ", ell: "ℓ", wp: "℘", Re: "ℜ", Im: "ℑ", aleph: "ℵ", prime: "′", deg: "°"
  };

  const BIG_OPS = {
    sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮",
    bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂", bigvee: "⋁", bigwedge: "⋀"
  };

  const FUNCS = new Set([
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
    "log", "ln", "exp", "lim", "limsup", "liminf", "max", "min", "sup", "inf", "arg", "det", "dim",
    "gcd", "lcm", "ker", "deg", "Pr", "mod", "bmod", "pmod"
  ]);

  const BB_MAP = {
    A: "𝔸", B: "𝔹", C: "ℂ", D: "𝔻", E: "𝔼", F: "𝔽", G: "𝔾", H: "ℍ", I: "𝕀", J: "𝕁", K: "𝕂", L: "𝕃", M: "𝕄",
    N: "ℕ", O: "𝕆", P: "ℙ", Q: "ℚ", R: "ℝ", S: "𝕊", T: "𝕋", U: "𝕌", V: "𝕍", W: "𝕎", X: "𝕏", Y: "𝕐", Z: "ℤ"
  };

  const ACCENTS = {
    hat: "^", widehat: "^", bar: "¯", overline: "¯", vec: "→", tilde: "~", widetilde: "~", dot: "˙", ddot: "¨"
  };

  const ENV_FENCES = {
    pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"],
    vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], cases: ["{", ""]
  };

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === "\\") {
        if (i + 1 < src.length && /[A-Za-z]/.test(src[i + 1])) {
          let j = i + 1;
          while (j < src.length && /[A-Za-z*]/.test(src[j])) j++;
          tokens.push({ t: "cmd", v: src.slice(i + 1, j) });
          i = j;
        } else if (i + 1 < src.length) {
          tokens.push({ t: "cmd", v: src[i + 1] });
          i += 2;
        } else {
          i++;
        }
      } else if ("{}[]^_&".includes(ch)) {
        tokens.push({ t: ch, v: ch });
        i++;
      } else if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        tokens.push({ t: "num", v: src.slice(i, j) });
        i = j;
      } else if (/[A-Za-z]/.test(ch)) {
        tokens.push({ t: "id", v: ch });
        i++;
      } else {
        tokens.push({ t: "op", v: ch });
        i++;
      }
    }
    return tokens;
  }

  function parseMath(src, display) {
    // Pre-extract \text{...}, \mathrm{...}, \operatorname{...} preserving inner spaces
    const textStash = [];
    const pre = String(src || "").replace(/\\(text|textbf|textit|textrm|operatorname)\{([^{}]*)\}/g, (_, fn, inner) => {
      const idx = textStash.length;
      textStash.push({ fn, inner });
      return "\\__TEXT" + idx + " ";
    });

    const tokens = tokenize(pre);
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];

    function readRawGroupText() {
      if (!peek() || peek().t !== "{") return "";
      next();
      let s = "", depth = 1;
      while (pos < tokens.length && depth > 0) {
        const tk = next();
        if (tk.t === "{") depth++;
        else if (tk.t === "}") { depth--; if (depth === 0) break; }
        else s += tk.v;
      }
      return s;
    }

    function parseGroup() {
      if (!peek()) return "<mrow></mrow>";
      if (peek().t === "{") {
        next();
        const inner = parseSeq(["}"]);
        if (peek() && peek().t === "}") next();
        return "<mrow>" + inner + "</mrow>";
      }
      return parseAtom();
    }

    function parseEnv() {
      const env = readRawGroupText();
      // Skip optional column spec like \begin{array}{cc}
      if (env === "array" && peek() && peek().t === "{") readRawGroupText();
      const rows = [[]];
      let cell = [];
      while (pos < tokens.length) {
        const tk = peek();
        if (tk.t === "cmd" && tk.v === "end") {
          next();
          readRawGroupText();
          break;
        }
        if (tk.t === "&") {
          next();
          rows[rows.length - 1].push(cell.join(""));
          cell = [];
          continue;
        }
        if (tk.t === "cmd" && tk.v === "\\") {
          next();
          rows[rows.length - 1].push(cell.join(""));
          cell = [];
          rows.push([]);
          continue;
        }
        cell.push(parseItem());
      }
      rows[rows.length - 1].push(cell.join(""));
      const nonEmpty = rows.filter((r) => r.length > 1 || (r[0] && r[0].trim()));
      const table = "<mtable>" + nonEmpty.map((r) =>
        "<mtr>" + r.map((c) => "<mtd>" + c + "</mtd>").join("") + "</mtr>"
      ).join("") + "</mtable>";
      const fence = ENV_FENCES[env];
      if (!fence) return table;
      const l = fence[0] ? '<mo stretchy="true">' + esc(fence[0]) + "</mo>" : "";
      const r = fence[1] ? '<mo stretchy="true">' + esc(fence[1]) + "</mo>" : "";
      return "<mrow>" + l + table + r + "</mrow>";
    }

    function parseAtom() {
      const tk = next();
      if (!tk) return "";
      if (tk.t === "{") {
        const inner = parseSeq(["}"]);
        if (peek() && peek().t === "}") next();
        return "<mrow>" + inner + "</mrow>";
      }
      if (tk.t === "num") return "<mn>" + esc(tk.v) + "</mn>";
      if (tk.t === "id") return "<mi>" + esc(tk.v) + "</mi>";
      if (tk.t === "op" || tk.t === "[" || tk.t === "]") return "<mo>" + esc(tk.v) + "</mo>";
      if (tk.t === "cmd") {
        const c = tk.v;
        if (c.startsWith("__TEXT")) {
          const item = textStash[Number(c.slice(6))];
          if (!item) return "";
          const style = item.fn === "textbf" ? ' style="font-weight:bold"' : item.fn === "textit" ? ' style="font-style:italic"' : "";
          return "<mtext" + style + ">" + esc(item.inner) + "</mtext>";
        }
        if (c === "frac" || c === "dfrac" || c === "tfrac") return "<mfrac>" + parseGroup() + parseGroup() + "</mfrac>";
        if (c === "binom") return '<mrow><mo stretchy="true">(</mo><mfrac linethickness="0">' + parseGroup() + parseGroup() + '</mfrac><mo stretchy="true">)</mo></mrow>';
        if (c === "sqrt") {
          if (peek() && peek().t === "[") {
            next();
            const idx = parseSeq(["]"]);
            if (peek() && peek().t === "]") next();
            return "<mroot>" + parseGroup() + "<mrow>" + idx + "</mrow></mroot>";
          }
          return "<msqrt>" + parseGroup() + "</msqrt>";
        }
        if (c === "begin") return parseEnv();
        if (c === "left") {
          const d = next();
          const lCh = !d || d.v === "." ? "" : (SYM[d.v] || d.v);
          const body = parseSeq(["__RIGHT__"]);
          let rCh = "";
          if (peek() && peek().t === "cmd" && peek().v === "right") {
            next();
            const rd = next();
            rCh = !rd || rd.v === "." ? "" : (SYM[rd.v] || rd.v);
          }
          return "<mrow>" + (lCh ? '<mo stretchy="true">' + esc(lCh) + "</mo>" : "") + body + (rCh ? '<mo stretchy="true">' + esc(rCh) + "</mo>" : "") + "</mrow>";
        }
        if (c === "mathbb") {
          const raw = readRawGroupText();
          return '<mi mathvariant="normal">' + esc(raw.split("").map((ch) => BB_MAP[ch] || ch).join("")) + "</mi>";
        }
        if (c === "mathbf" || c === "boldsymbol" || c === "bm") return '<mstyle mathvariant="bold">' + parseGroup() + "</mstyle>";
        if (c === "mathrm" || c === "mathcal" || c === "mathsf" || c === "mathtt") return '<mstyle mathvariant="normal">' + parseGroup() + "</mstyle>";
        if (c === "underline") return "<munder>" + parseGroup() + '<mo stretchy="true">_</mo></munder>';
        if (ACCENTS[c]) return '<mover accent="true">' + parseGroup() + "<mo>" + esc(ACCENTS[c]) + "</mo></mover>";
        if (c === "quad") return '<mspace width="1em"></mspace>';
        if (c === "qquad") return '<mspace width="2em"></mspace>';
        if (c === "," || c === ";") return '<mspace width="0.2em"></mspace>';
        if (c === "!" || c === "displaystyle" || c === "textstyle" || c === "limits" || c === "nolimits") return "";
        if (c === "{" || c === "}" || c === "%" || c === "$" || c === "#" || c === "&" || c === "_") return "<mo>" + esc(c) + "</mo>";
        if (c === "\\") return '<mspace linebreak="newline"></mspace>';
        if (BIG_OPS[c]) return { big: true, html: '<mo largeop="true">' + BIG_OPS[c] + "</mo>" };
        if (FUNCS.has(c)) return { big: c === "lim" || c === "max" || c === "min" || c === "sup" || c === "inf", html: '<mi mathvariant="normal">' + esc(c) + "</mi>" };
        if (SYM[c]) return "<mo>" + esc(SYM[c]) + "</mo>";
        return "<mi>" + esc(c) + "</mi>";
      }
      return "";
    }

    function parseItem() {
      let base = parseAtom();
      let isBig = false;
      if (base && typeof base === "object") { isBig = base.big; base = base.html; }
      let sub = null, sup = null;
      while (peek() && (peek().t === "_" || peek().t === "^")) {
        const op = next().t;
        const val = parseGroup();
        if (op === "_") sub = val;
        else sup = val;
      }
      if (sub && sup) return isBig && display ? "<munderover>" + base + sub + sup + "</munderover>" : "<msubsup>" + base + sub + sup + "</msubsup>";
      if (sub) return isBig && display ? "<munder>" + base + sub + "</munder>" : "<msub>" + base + sub + "</msub>";
      if (sup) return isBig && display ? "<mover>" + base + sup + "</mover>" : "<msup>" + base + sup + "</msup>";
      return base;
    }

    function parseSeq(stops) {
      const out = [];
      while (pos < tokens.length) {
        const tk = peek();
        if (stops.includes(tk.t)) break;
        if (stops.includes("__RIGHT__") && tk.t === "cmd" && tk.v === "right") break;
        if (tk.t === "cmd" && tk.v === "end") break;
        out.push(parseItem());
      }
      return out.join("");
    }

    const body = parseSeq([]);
    const disp = display ? ' display="block"' : "";
    return '<math xmlns="http://www.w3.org/1998/Math/MathML"' + disp + "><mrow>" + body + "</mrow></math>";
  }

  window.LiteMath = { render: parseMath };
})();
