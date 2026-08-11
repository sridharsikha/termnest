// yaml-lite.js — a tiny, dependency-free YAML reader/writer scoped to TermNest
// layouts. It is NOT a general YAML implementation. It supports exactly the
// shapes this app uses: nested maps, lists of maps (block "- key: value"),
// scalars (string/number/bool), and block/flow are kept simple. Windows paths
// with backslashes work WITHOUT escaping. Values may be quoted to preserve
// leading/trailing spaces or special chars.

function parseScalar(raw) {
  let s = raw.trim();
  if (s === "") return "";
  // inline flow map { k: v, ... } or list [ a, b ] — the compact one-line-per-tab style
  if (s[0] === "{" && s[s.length - 1] === "}") return parseFlowMap(s);
  if (s[0] === "[" && s[s.length - 1] === "]") return parseFlowList(s);
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    // literal double-quoted: strip the quotes, unescape ONLY \" and \\ that we
    // ourselves emit — but since we now emit Windows paths unquoted, quoted
    // strings here are rare (labels with colons, etc.). Keep backslashes literal.
    return s.slice(1, -1).replace(/\\"/g, '"');
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d*\.\d+$/.test(s)) return parseFloat(s);
  return s;
}

// Split on a delimiter, ignoring delimiters inside quotes or nested brackets.
function splitTopLevel(s, delim) {
  const out = []; let depth = 0, q = null, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === "{" || c === "[") { depth++; cur += c; continue; }
    if (c === "}" || c === "]") { depth--; cur += c; continue; }
    if (c === delim && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
function findColon(s) {
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === ":") return i;
  }
  return -1;
}
function parseFlowMap(s) {
  const body = s.slice(1, -1).trim();
  const obj = {};
  if (!body) return obj;
  for (const pair of splitTopLevel(body, ",")) {
    const p = pair.trim(); if (!p) continue;
    const ci = findColon(p); if (ci < 0) continue;
    const k = p.slice(0, ci).trim().replace(/^["']|["']$/g, "");
    obj[k] = parseScalar(p.slice(ci + 1).trim());
  }
  return obj;
}
function parseFlowList(s) {
  const body = s.slice(1, -1).trim();
  if (!body) return [];
  return splitTopLevel(body, ",").map(x => parseScalar(x.trim())).filter(x => x !== "");
}

// tokenize into { indent, isItem, key, value, raw }
function tokenize(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.length - line.replace(/^\s+/, "").length;
    let rest = line.slice(indent);
    let isItem = false;
    if (rest.startsWith("- ")) { isItem = true; rest = rest.slice(2); }
    else if (rest === "-") { isItem = true; rest = ""; }
    // split "key: value" on the FIRST colon that is followed by space or EOL,
    // but not inside quotes.
    let key = null, value = null;
    const trimmed = rest.trim();
    if (trimmed[0] === "{" || trimmed[0] === "[") {
      // inline flow map/list — the whole thing is the value
      value = trimmed;
    } else {
      const m = rest.match(/^([^:]+?):(?:\s+(.*))?$/);
      if (m && !/^["']/.test(trimmed)) { key = m[1].trim(); value = m[2] != null ? m[2] : ""; }
      else { value = rest; }
    }
    out.push({ indent, isItem, key, value });
  }
  return out;
}

// Recursive descent over tokens using indentation.
function build(tokens, i, indent) {
  // Decide: list (items at this indent) or map.
  if (i < tokens.length && tokens[i].isItem && tokens[i].indent === indent) {
    const arr = [];
    while (i < tokens.length && tokens[i].indent === indent && tokens[i].isItem) {
      const t = tokens[i];
      if (t.key != null) {
        // inline first key of a map item; the item is a map starting here
        // treat this token as a map entry at a virtual deeper indent
        const sub = {};
        // first pair on the "- " line
        if (t.value !== "" || !hasChildren(tokens, i, indent)) sub[t.key] = parseScalar(t.value);
        i++;
        // subsequent map keys are indented deeper than the item marker
        const childIndent = i < tokens.length ? tokens[i].indent : indent + 2;
        while (i < tokens.length && tokens[i].indent > indent && !tokens[i].isItem) {
          const [val, ni] = readValue(tokens, i, tokens[i].indent);
          sub[tokens[i].key] = val; i = ni;
        }
        arr.push(sub);
      } else {
        arr.push(parseScalar(t.value)); i++;
      }
    }
    return [arr, i];
  }
  // map
  const obj = {};
  while (i < tokens.length && tokens[i].indent === indent && !tokens[i].isItem) {
    const [val, ni] = readValue(tokens, i, indent);
    obj[tokens[i].key] = val; i = ni;
  }
  return [obj, i];
}

function hasChildren(tokens, i, indent) {
  return i + 1 < tokens.length && tokens[i + 1].indent > indent;
}

function readValue(tokens, i, indent) {
  const t = tokens[i];
  // has a scalar value on the same line
  if (t.value !== "" && t.value != null) { return [parseScalar(t.value), i + 1]; }
  // otherwise a nested block follows (deeper indent)
  if (i + 1 < tokens.length && tokens[i + 1].indent > indent) {
    return build(tokens, i + 1, tokens[i + 1].indent);
  }
  return ["", i + 1];
}

function parse(text) {
  const tokens = tokenize(text);
  if (!tokens.length) return {};
  const [val] = build(tokens, 0, tokens[0].indent);
  return val;
}

// ---- emitter ----
function needsQuote(s) {
  // Quote only when a plain scalar would be misread: leading/trailing space,
  // a ": " sequence, a leading # or quote, reserved words, or a leading char
  // that YAML treats specially. Backslashes and most punctuation are FINE plain
  // (so Windows paths and .\cmd.ps1 stay unquoted and readable).
  if (s === "") return true;
  if (/^\s|\s$/.test(s)) return true;
  if (/:\s/.test(s) || /\s#/.test(s)) return true;
  if (/^["'#&*!|>%@`]/.test(s)) return true;
  if (/^(true|false|null|~)$/.test(s)) return true;
  if (/^-?\d/.test(s)) return true;
  if (s.includes(": ")) return true;
  return false;
}
function emitScalar(v) {
  if (v === null) return "null";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  const s = String(v);
  if (needsQuote(s)) return '"' + s.replace(/"/g, '\\"') + '"';
  return s;
}
function isFlat(o) {
  return o && typeof o === "object" && !Array.isArray(o) &&
    Object.values(o).every(v => v === null || typeof v !== "object");
}
function emitFlowMap(o) {
  const inner = Object.keys(o).map(k => k + ": " + emitScalar(o[k])).join(", ");
  return "{ " + inner + " }";
}
function emit(obj, indent) {
  indent = indent || 0;
  const pad = "  ".repeat(indent);
  let out = "";
  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (isFlat(item)) {
        // compact one-line-per-item flow map (the tab row style)
        out += pad + "- " + emitFlowMap(item) + "\n";
      } else if (item && typeof item === "object" && !Array.isArray(item)) {
        const keys = Object.keys(item);
        keys.forEach((k, idx) => {
          const v = item[k];
          const prefix = idx === 0 ? pad + "- " : pad + "  ";
          if (Array.isArray(v) && v.every(isFlat) && v.length) {
            out += prefix + k + ":\n" + emit(v, indent + 2);
          } else if (v && typeof v === "object") {
            out += prefix + k + ":\n" + emit(v, indent + 2);
          } else {
            out += prefix + k + ": " + emitScalar(v) + "\n";
          }
        });
      } else {
        out += pad + "- " + emitScalar(item) + "\n";
      }
    }
  } else if (obj && typeof obj === "object") {
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (v && typeof v === "object") {
        out += pad + k + ":\n" + emit(v, indent + 1);
      } else {
        out += pad + k + ": " + emitScalar(v) + "\n";
      }
    }
  }
  return out;
}
function stringify(obj) { return emit(obj, 0); }

module.exports = { parse, stringify };
