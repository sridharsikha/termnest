// TermNest renderer — two-level tabs (projects -> shells) + xterm instances.
// xterm + fit addon load as globals (Terminal, FitAddon) via <script> in index.html.
const Terminal = window.Terminal;
const FitAddon = (window.FitAddon && window.FitAddon.FitAddon) ? window.FitAddon.FitAddon : window.FitAddon;

const api = window.termnest;
const state = {
  layout: null,
  activeProject: null,
  activeShell: {},          // projectId -> shellId currently shown
  terms: new Map(),         // key -> { term, fit, started }
  font: { family: "'Cascadia Code', Consolas, monospace", size: 13 },
  modalOpen: false,         // when true, showShell must not steal focus
};

const DEFAULT_FONT_CHOICES = [
  { label: "Cascadia Code", value: "'Cascadia Code', Consolas, monospace" },
  { label: "Cascadia Mono", value: "'Cascadia Mono', Consolas, monospace" },
  { label: "Consolas",      value: "Consolas, monospace" },
  { label: "Courier New",   value: "'Courier New', monospace" },
  { label: "Lucida Console",value: "'Lucida Console', monospace" },
  { label: "JetBrains Mono",value: "'JetBrains Mono', Consolas, monospace" },
  { label: "Fira Code",     value: "'Fira Code', Consolas, monospace" },
];
const DEFAULT_PALETTE = ["#00BFA5","#2FA85A","#378ADD","#7F77DD","#EF9F27","#D85A30","#D4537E","#8896a4"];

// User-extensible: add `fonts: [ ... ]` and/or `palette: [ ... ]` at the top of
// layout.yaml to append your own. A font entry can be a plain family name
// ("JetBrains Mono") or {label, value}. Palette entries are hex strings.
function getFontChoices() {
  const extra = (state.layout && state.layout.fonts) || [];
  const mapped = extra.map(f => typeof f === "string"
    ? { label: f, value: `'${f}', Consolas, monospace` }
    : f).filter(f => f && f.value);
  // user fonts first (so they're easy to reach), then defaults, de-duped by value
  const seen = new Set();
  return [...mapped, ...DEFAULT_FONT_CHOICES].filter(f => {
    if (seen.has(f.value)) return false; seen.add(f.value); return true;
  });
}
function getPalette() {
  const extra = ((state.layout && state.layout.palette) || [])
    .filter(h => /^#?[0-9a-fA-F]{6}$/.test(h))
    .map(h => h[0] === "#" ? h : "#" + h);
  const seen = new Set();
  return [...extra, ...DEFAULT_PALETTE].filter(h => {
    const k = h.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true;
  });
}

const elProjects = document.getElementById("projects");
const elShells = document.getElementById("shells");
const elTerms = document.getElementById("terms");
const elDash = document.getElementById("dashboard");
const elDashToggle = document.getElementById("dashToggle");

const keyOf = (pid, sid) => `${pid}/${sid}`;
let dragState = null;
function clearDragMarks() {
  document.querySelectorAll(".dropbefore,.dragover-proj").forEach(el => el.classList.remove("dropbefore", "dragover-proj"));
}

// xterm palettes per theme
const xtermThemes = {
  dark: {
    background: "#1c2530", foreground: "#e7edf3", cursor: "#4285F4",
    selectionBackground: "#33506e",
    black:"#2b3a48", red:"#e06c75", green:"#46b46e", yellow:"#e5b567",
    blue:"#4285F4", magenta:"#b48ead", cyan:"#39c5cf", white:"#cdd9e5",
    brightBlack:"#5a6b7b", brightGreen:"#2F7D4A", brightCyan:"#009688",
    brightYellow:"#F28A1E"
  },
  blue: {
    background: "#DCE6F0", foreground: "#1C2733", cursor: "#1A4E99",
    selectionBackground: "#A9C7EC",
    black:"#2E3B47", red:"#B83227", green:"#1E7B34", yellow:"#8A5A00",
    blue:"#1A4E99", magenta:"#7D3C98", cyan:"#0E7490", white:"#C8D4E0",
    brightBlack:"#5A6B7B", brightRed:"#D9483B", brightGreen:"#26A65B",
    brightYellow:"#A87000", brightBlue:"#2563C9", brightCyan:"#1499B0",
    brightPurple:"#9B59B6", brightWhite:"#0F1A24"
  },
  grey: {
    background: "#E8E8E8", foreground: "#2A2A2A", cursor: "#1F5FBF",
    selectionBackground: "#B5D5FF",
    black:"#3B3B3B", red:"#C0392B", green:"#1E7B34", yellow:"#9A6700",
    blue:"#1F5FBF", magenta:"#8E44AD", cyan:"#138D90", white:"#DADADA",
    brightBlack:"#6B6B6B", brightRed:"#E74C3C", brightGreen:"#27AE60",
    brightYellow:"#B8860B", brightBlue:"#3B82F6", brightCyan:"#17A2A5",
    brightPurple:"#A569BD", brightWhite:"#1A1A1A"
  }
};
const THEME_LABELS = { blue: "Blue Slate", grey: "Grey Soft", dark: "Dark" };
function currentTheme() {
  return document.body.getAttribute("data-theme") || "blue";
}
function xtermTheme() {
  return xtermThemes[currentTheme()] || xtermThemes.blue;
}
// apply the current theme to every live terminal AND force a repaint
function applyThemeToAll() {
  const t = xtermTheme();
  for (const rec of state.terms.values()) {
    rec.term.options.theme = t;
    try { rec.term.refresh(0, rec.term.rows - 1); } catch (_) {}
  }
}

// apply font family/size to every live terminal and refit
function applyFontToAll() {
  for (const rec of state.terms.values()) {
    rec.term.options.fontFamily = state.font.family;
    rec.term.options.fontSize = state.font.size;
    try { rec.fit.fit(); api.resize(rec.wrap.dataset.key, rec.term.cols, rec.term.rows); } catch (_) {}
  }
}

// Colorize a command string into command / option / path / arg spans.
function hexToRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return `rgba(120,120,120,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${alpha})`;
}

function colorizeCommand(cmd) {
  const esc = (s) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const tokens = cmd.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  return tokens.map((t, i) => {
    let cls = "h-arg";
    if (i === 0) cls = "h-cmd";
    else if (/^--?[A-Za-z]/.test(t)) cls = "h-opt";
    else if (/[\\/]/.test(t) || /\.\w{1,5}$/.test(t)) cls = "h-path";
    return `<span class="${cls}">${esc(t)}</span>`;
  }).join(" ");
}

function makeTerm(key, spec) {
  const term = new Terminal({
    fontFamily: state.font.family,
    fontSize: state.font.size, cursorBlink: true, theme: xtermTheme(), scrollback: 8000,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);

  const wrap = document.createElement("div");
  wrap.className = "term";
  wrap.dataset.key = key;

  // folder hint bar — colorized: cwd / command / options / args
  const hint = document.createElement("div");
  hint.className = "hint";
  if (spec.hint) {
    const ph = findPlaceholders(spec.hint);
    const warn = ph.length
      ? `<span class="ph-warn" title="Unfilled placeholder(s): ${ph.join(", ")}">⚠ ${ph.join(" ")}</span>`
      : "";
    hint.innerHTML =
      `<span class="h-cwd">${spec.cwd || "~"}</span>` +
      `<span class="h-sep"> &nbsp;·&nbsp; </span>` +
      colorizeCommand(spec.hint) +
      warn +
      `<span class="copy" title="copy command">copy</span>`;
  } else {
    hint.innerHTML = `<span class="h-cwd">${spec.cwd || "~"}</span>`;
  }
  const host = document.createElement("div");
  host.style.position = "relative";
  host.style.flex = "1";
  host.style.minHeight = "0";
  host.style.margin = "0 8px 6px";
  wrap.appendChild(hint);
  wrap.appendChild(host);
  elTerms.appendChild(wrap);

  term.open(host);
  // force an immediate repaint so the themed background applies on first render,
  // plus one on the next frame to beat xterm's first-frame canvas cache
  try { term.refresh(0, term.rows - 1); } catch (_) {}
  requestAnimationFrame(() => { try { term.refresh(0, term.rows - 1); } catch (_) {} });
  const copyBtn = hint.querySelector(".copy");
  if (copyBtn) copyBtn.onclick = () => navigator.clipboard.writeText(spec.hint);

  // pipe keystrokes to the real shell
  term.onData((d) => api.sendInput(key, d));

  // Track whether the shell enabled bracketed paste. xterm exposes it via
  // term.modes.bracketedPasteMode. Default true so paste is safe even before
  // the first prompt sets the mode; we re-read it live at paste time.
  let bracketedPaste = true;
  function bpEnabled() {
    try {
      if (term.modes && typeof term.modes.bracketedPasteMode === "boolean")
        return term.modes.bracketedPasteMode;
    } catch (_) {}
    return bracketedPaste;
  }

  // --- clipboard: paste once, copy on explicit action ---
  let pasting = false;
  // Wrap pastes in bracketed-paste markers (ESC[200~ ... ESC[201~) so the shell,
  // ble.sh/zsh highlighters, vim, etc. insert the text LITERALLY instead of
  // syntax-processing each char (which mangled multi-line pastes). Standard
  // terminal contract; honored when the app enabled bracketed paste.
  const BP_START = "\x1b[200~";
  const BP_END   = "\x1b[201~";
  async function pasteInto(joinLines) {
    if (pasting) return;          // re-entrancy guard — never fire twice
    pasting = true;
    try {
      const text = await api.clipRead();
      if (text) {
        // strip any stray bracketed-paste markers already in the clipboard,
        // normalize Windows/Mac line endings to LF (a bare \r mid-line makes the
        // cursor jump to column 0 and overprint the next line — the ragged
        // multi-line look), and drop a single trailing newline so a multi-line
        // paste lands at the prompt WITHOUT auto-running the last command.
        let clean = text
          .replace(/\x1b\[20[01]~/g, "")
          .replace(/\r\n?/g, "\n")
          .replace(/\n$/, "");

        const isMultiline = clean.includes("\n");
        const isPwsh = /^(ps5|ps7|powershell|pwsh)$/.test(spec.shell || "powershell");

        // PSReadLine does NOT implement bracketed paste (PSReadLine#1471) and
        // scrambles/reverses multi-line pastes (PSReadLine#829). No byte sequence
        // we send can fix that — so for PowerShell ONLY we collapse multi-line
        // blocks to a single line regardless of which paste key was used.
        //
        // We do NOT force the join for Ctrl+Shift+V anymore. In a bracketed-paste
        // shell (bash, zsh, pwsh 7.2+ over SSH/WSL) joining with "; " destroys
        // heredocs (the terminator gets ";"-joined so the shell hangs at its ">"
        // continuation prompt) and Python indentation. Both paste keys now go in
        // verbatim everywhere except PowerShell.
        const mustJoin = isMultiline && isPwsh;

        if (mustJoin) {
          const joined = clean.split("\n")
            .map(l => l.trim())
            .filter(l => l && !l.startsWith("#"))
            .join("; ");
          api.sendInput(key, joined);
          if (!joinLines && isMultiline && isPwsh) {
            // tell the user what we did rather than silently rewriting their paste
            term.write("\r\n\x1b[90m[TermNest: multi-line paste joined with \";\" — " +
                       "PowerShell reorders multi-line pastes]\x1b[0m\r\n");
          }
        } else {
          api.sendInput(key, bpEnabled() ? (BP_START + clean + BP_END) : clean);
        }
      }
    } catch (_) {}
    setTimeout(() => { pasting = false; }, 0);
  }
  let lastCopied = null;
  function copyFrom() {
    const sel = term.getSelection();
    if (sel) { lastCopied = sel; api.clipWrite(sel); return true; }
    return false;
  }
  // Single key path. Returning false tells xterm NOT to also handle the key.
  term.attachCustomKeyEventHandler((e) => {
    if (state.modalOpen) return false;   // modal owns the keyboard
    if (e.type !== "keydown") return true;
    const ctrl = e.ctrlKey, shift = e.shiftKey;
    if (ctrl && shift && (e.key === "v" || e.key === "V")) { e.preventDefault(); pasteInto(true); return false; }
    if (ctrl && (e.key === "v" || e.key === "V")) { e.preventDefault(); pasteInto(false); return false; }
    if (ctrl && shift && (e.key === "c" || e.key === "C")) { if (copyFrom()) return false; }
    if (ctrl && !shift && (e.key === "c" || e.key === "C")) {
      if (term.hasSelection()) { copyFrom(); return false; }
    }
    return true;
  });
  // Swallow the DOM paste event so the browser doesn't ALSO inject the text.
  host.addEventListener("paste", (e) => { if (state.modalOpen) return; e.preventDefault(); e.stopPropagation(); pasteInto(); });
  // right-click pastes
  host.addEventListener("contextmenu", (e) => { e.preventDefault(); pasteInto(); });

  // Copy-on-select — robust against xterm finalizing the selection AFTER mouseup.
  // Reading getSelection() synchronously in mouseup often returns stale/empty,
  // so a NEW copy silently fails and the OLD clipboard persists (the "pasted the
  // previous copy" bug). Fix: (1) defer the mouseup read a tick, and (2) also copy
  // on xterm's onSelectionChange, which fires when the selection is settled.
  function copyCurrentSelection() {
    if (pasting) return;
    const s = term.getSelection();
    if (s && s !== lastCopied) { lastCopied = s; api.clipWrite(s); }
  }
  host.addEventListener("mouseup", () => { setTimeout(copyCurrentSelection, 0); });
  term.onSelectionChange(() => { setTimeout(copyCurrentSelection, 0); });

  const rec = { term, fit, wrap, host, started: false, spec };
  state.terms.set(key, rec);
  return rec;
}

// Detect unfilled ALL_CAPS placeholder tokens like MORPHEUS_IID / MORPHEUS_EIP.
// Heuristic: 2+ segments of A-Z0-9 joined by underscores, at least 6 chars.
// Deliberately narrow so real commands (aws ec2, PS cmdlets) don't trip it.
const PLACEHOLDER_RE = /\b[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)+\b/g;
function findPlaceholders(text) {
  if (!text || typeof text !== "string") return [];
  const skip = new Set(["AWS_PROFILE", "AWS_REGION", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "JAVA_HOME"]);
  const hits = (text.match(PLACEHOLDER_RE) || []).filter(t => !skip.has(t));
  return [...new Set(hits)];
}

// remembered "don't ask again" choices, per tab key
const day0Skip = new Set();

// Run a tab's day0 pre-reqs. Returns true if we should proceed to launch.
async function runDay0Gate(key, spec) {
  if (day0Skip.has(key)) return true;
  if (!spec.day0) return true;
  let res;
  try { res = await api.runDay0(spec); }
  catch (e) { res = { ran: true, ok: false, steps: [{ index: 1, total: 1, cmd: "(day0)", err: e.message }] }; }
  if (!res.ran || res.ok) return true;

  const bad = res.steps[res.steps.length - 1];
  const msg =
    `Day-0 pre-req failed for "${spec.name}".\n\n` +
    `Step ${bad.index} of ${bad.total}:\n  ${bad.cmd}\n\n` +
    `${(bad.err || bad.out || "(no output)").slice(0, 500)}\n\n` +
    `Launch the terminal anyway?\n\n` +
    `OK = proceed   |   Cancel = don't launch`;
  const proceed = confirm(msg);
  if (proceed && confirm(`Don't ask again for "${spec.name}" this session?`)) day0Skip.add(key);
  return proceed;
}

// Warn about unfilled placeholders in a command before running it.
function placeholderGate(label, cmd) {
  const ph = findPlaceholders(cmd);
  if (!ph.length) return true;
  return confirm(
    `"${label}" still has unfilled placeholder${ph.length > 1 ? "s" : ""}:\n\n` +
    `  ${ph.join("\n  ")}\n\n` +
    `Running it now will likely fail. Continue anyway?`
  );
}

async function startIfNeeded(key, spec) {
  const rec = state.terms.get(key);
  if (!rec) return;
  if (rec.started) return;
  if (!(await runDay0Gate(key, spec))) return;   // day0 failed and user declined
  // A terminal that exited leaves a "dead" screen and an exit-hook; clear both
  // so relaunching from the left nav (not just typing in the dead pane) works.
  if (rec.exited) {
    rec.exited = false;
    try { rec.term.write("\x1b[2J\x1b[H"); } catch (_) {}
  }
  api.startPty(key, spec);
  rec.started = true;
  // initial fit + resize push (double-rAF so the pane has real height first)
  requestAnimationFrame(() => requestAnimationFrame(() => doFit(key)));
}

function doFit(key) {
  const rec = state.terms.get(key);
  if (!rec) return;
  try {
    rec.fit.fit();
    api.resize(key, rec.term.cols, rec.term.rows);
  } catch (_) {}
}

// Run a command in a project shell: optionally target a specific shell by its
// 'shell' type (e.g. a button that must run in WSL where the AWS CLI lives);
// otherwise use the active shell. Types the command and sends Enter.
function escHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

// Buttons may declare `icon` explicitly. Older layouts baked the glyph into the
// label (e.g. "● Check VM"), so pull a leading non-alphanumeric symbol out.
function splitIconLabel(b) {
  if (b.icon) return { icon: b.icon, text: (b.label || "").trim() };
  const m = /^\s*([^\w\s])\s+(.*)$/.exec(b.label || "");
  if (m) return { icon: m[1], text: m[2] };
  return { icon: "", text: (b.label || "").trim() };
}

const ICON_CHOICES = ["", "●", "▶", "■", "⏻", "↻", "⚿", "$", "☁", "⚑", "✚", "⚙", "⌁", "⎈", "!"];

async function buttonForm(title, cur, projColor) {
  const r = await modal(title, [
    { key: "icon", label: "Icon (optional)", type: "select",
      options: ICON_CHOICES.map(i => ({ value: i, label: i || "(none)" })),
      value: cur.icon || "" },
    { key: "label", label: "Label", type: "text", value: cur.label || "" },
    { key: "shell", label: "Run in shell", type: "select",
      options: [{value:"ps5",label:"PowerShell 5"},{value:"ps7",label:"PowerShell 7"},
                {value:"wsl",label:"Ubuntu (WSL)"},{value:"cmd",label:"Command Prompt"}],
      value: cur.shell || "wsl" },
    { key: "command", label: "Command (runs immediately on click)", type: "text", value: cur.command || "" },
    { key: "color", label: "Color", type: "color", value: cur.color || projColor || "#4285F4" },
  ]);
  if (!r) return null;
  if (!r.label || !r.label.trim()) return null;
  if (!r.command || !r.command.trim()) return null;
  const out = { label: r.label.trim(), shell: r.shell, command: r.command.trim(), color: r.color };
  if (r.icon) out.icon = r.icon;
  return out;
}

async function addButton(pid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj) return;
  const b = await buttonForm("Add quick-action button", {}, proj.color);
  if (!b) return;
  if (!Array.isArray(proj.buttons)) proj.buttons = [];
  proj.buttons.push(b);
  await api.saveLayout(state.layout);
  renderShells(pid);
}

async function editButton(pid, idx) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj || !Array.isArray(proj.buttons) || !proj.buttons[idx]) return;
  const cur = proj.buttons[idx];
  const { icon, text } = splitIconLabel(cur);
  const b = await buttonForm("Edit button", { ...cur, icon, label: text }, proj.color);
  if (!b) {
    // empty label/command = user cancelled; offer delete as a separate action
    return;
  }
  proj.buttons[idx] = b;
  await api.saveLayout(state.layout);
  renderShells(pid);
}

async function deleteButton(pid, idx) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj || !Array.isArray(proj.buttons) || !proj.buttons[idx]) return;
  const { text } = splitIconLabel(proj.buttons[idx]);
  if (!confirm(`Delete button "${text}"?`)) return;
  proj.buttons.splice(idx, 1);
  if (!proj.buttons.length) delete proj.buttons;
  await api.saveLayout(state.layout);
  renderShells(pid);
}

function runInActiveShell(pid, command, preferShell, label) {
  if (!placeholderGate(label || "This action", command)) return;
  const proj = state.layout.projects.find(p => p.id === pid);
  let sid = null;
  if (preferShell) {
    const m = proj.shells.find(s => (s.shell || "powershell") === preferShell);
    if (m) sid = m.id;
  }
  if (!sid) sid = state.activeShell[pid] || (proj.shells[0] && proj.shells[0].id);
  if (!sid) return;
  showShell(pid, sid);
  const key = keyOf(pid, sid);
  const rec = state.terms.get(key);
  const delay = (rec && rec.spec && rec.spec.shell === "wsl") ? 350 : 80;
  setTimeout(() => { api.sendInput(key, command + "\r"); }, delay);
}

// A tab with no cwd inherits its project's `dir`. Relative/absolute cwds are
// left exactly as written (predictable — no path math). Returns a COPY so the
// stored layout keeps the tab's cwd blank and `dir` stays the single source.
// Combine a project's base `dir` with a tab's `cwd`:
//   • no cwd            -> the project dir
//   • relative cwd      -> resolved UNDER the project dir
//   • absolute cwd      -> used as-is (project dir ignored)
// WSL/posix paths (starting with / or ~) are treated as absolute. This lets a
// project set its folder once and tabs stay short.
function isAbsolutePath(p) {
  return /^([a-zA-Z]:[\\/]|[\\/]|~)/.test(p);   // C:\ , \ , / , or ~
}
function joinUnder(base, rel) {
  const sep = base.includes("/") && !base.includes("\\") ? "/" : "\\";
  return base.replace(/[\\/]+$/, "") + sep + rel.replace(/^[\\/]+/, "");
}
function effectiveSpec(proj, spec) {
  if (!proj || !proj.dir) return spec;
  if (!spec.cwd) return { ...spec, cwd: proj.dir };          // blank -> project dir
  if (isAbsolutePath(spec.cwd)) return spec;                 // absolute -> as-is
  return { ...spec, cwd: joinUnder(proj.dir, spec.cwd) };    // relative -> under dir
}

function showShell(pid, sid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  const raw = proj && proj.shells.find(s => s.id === sid);
  // Shell was deleted (or stale id): don't crash the render. Clear the active
  // pointer so the next renderShells falls back to a real shell, and bail.
  if (!raw) { if (state.activeShell[pid] === sid) delete state.activeShell[pid]; return; }
  const spec = effectiveSpec(proj, raw);
  const key = keyOf(pid, sid);
  if (!state.terms.has(key)) makeTerm(key, spec);
  startIfNeeded(key, spec);

  // toggle visible term
  for (const [k, rec] of state.terms) rec.wrap.classList.toggle("active", k === key);
  state.activeShell[pid] = sid;

  // re-render shell row active state — active tab gets a stronger tint of its own accent
  [...elShells.children].forEach(c => {
    const on = c.dataset.sid === sid;
    c.classList.toggle("active", on);
    if (c.dataset.accent) {
      c.style.background = hexToRgba(c.dataset.accent, on ? 0.5 : 0.22);
      c.style.borderColor = hexToRgba(c.dataset.accent, on ? 0.9 : 0.55);
    }
  });
  if (typeof markActiveProject === "function") markActiveProject();

  // Fit AFTER layout+paint settle. A single rAF often runs before the newly
  // shown .term has its real height, so xterm locks in too few rows and the
  // terminal only fills part of the pane. Double-rAF waits for the paint.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    doFit(key);
    if (!state.modalOpen) { const r = state.terms.get(key); if (r) r.term.focus(); }
  }));
}

function renderShells(pid) {
  elShells.innerHTML = "";
  const proj = state.layout.projects.find(p => p.id === pid);
  proj.shells.forEach(s => {
    const c = s.color || proj.color;
    const el = document.createElement("div");
    el.className = "shell";
    el.dataset.sid = s.id;
    el.draggable = true;
    el.title = s.desc ? `${s.name} — ${s.desc}` : s.name;
    el.style.background = hexToRgba(c, 0.22);
    el.style.borderColor = hexToRgba(c, 0.55);
    el.dataset.accent = c;
    el.innerHTML =
      `<span class="tmove tleft" title="move left">‹</span>` +
      `<span class="lbl">${s.name}</span>` +
      `<span class="tmove tright" title="move right">›</span>` +
      `<span class="x" title="delete shell">×</span>`;
    el.onclick = () => showShell(pid, s.id);
    el.querySelector(".lbl").ondblclick = (e) => { e.stopPropagation(); editShell(pid, s.id); };
    el.querySelector(".tleft").onclick = (e) => { e.stopPropagation(); moveTab(pid, s.id, "left"); };
    el.querySelector(".tright").onclick = (e) => { e.stopPropagation(); moveTab(pid, s.id, "right"); };
    el.querySelector(".x").onclick = (e) => { e.stopPropagation(); deleteShell(pid, s.id); };
    el.addEventListener("dragstart", (e) => { dragState = { kind: "tab", pid, sid }; el.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
    el.addEventListener("dragend", () => { el.classList.remove("dragging"); clearDragMarks(); dragState = null; });
    el.addEventListener("dragover", (e) => { if (dragState && dragState.kind === "tab" && dragState.pid === pid) { e.preventDefault(); el.classList.add("dropbefore"); } });
    el.addEventListener("dragleave", () => el.classList.remove("dropbefore"));
    el.addEventListener("drop", (e) => {
      if (!dragState || dragState.kind !== "tab" || dragState.pid !== pid) return;
      e.preventDefault(); el.classList.remove("dropbefore");
      const sibs = [...elShells.querySelectorAll(".shell[data-sid]")];
      const toIndex = sibs.indexOf(el);
      if (toIndex >= 0) moveTabToIndex(pid, dragState.sid, toIndex);
    });
    elShells.appendChild(el);
  });

  // + add shell (PowerShell or Ubuntu)
  const add = document.createElement("div");
  add.className = "shell";
  add.style.cssText = "font-weight:700;color:var(--muted);";
  add.textContent = "+";
  add.title = "add a shell (PowerShell or Ubuntu)";
  add.onclick = () => addShell(pid);
  elShells.appendChild(add);

  // quick-action buttons (optional, per project in layout.yaml):
  //   buttons:
  //     - { icon: ■, label: Stop VM, shell: wsl, command: aws ec2 stop-instances ..., color: "#c0392b" }
  // Clicking a button types the command into the active shell and runs it.
  // `icon` is optional; for older layouts the glyph may be baked into `label`.
  {
    const bar = document.createElement("div");
    bar.className = "qbar";
    (proj.buttons || []).forEach((b, idx) => {
      const chip = document.createElement("button");
      chip.className = "qchip";
      const { icon, text } = splitIconLabel(b);
      chip.innerHTML =
        (icon ? `<span class="qicon">${escHtml(icon)}</span>` : "") +
        `<span class="qtext">${escHtml(text)}</span>`;
      if (b.color) chip.style.borderColor = b.color, chip.style.color = b.color;
      const ph = findPlaceholders(b.command);
      if (ph.length) {
        chip.classList.add("unconfigured");
        chip.innerHTML += `<span class="qwarn">⚠</span>`;
        chip.title = `Unfilled placeholder(s): ${ph.join(", ")}\n\n${b.command}`;
      } else {
        chip.title = b.command;
      }
      chip.onclick = () => runInActiveShell(pid, b.command, b.shell, text);
      // right-click to edit, shift-click to delete
      chip.oncontextmenu = (e) => { e.preventDefault(); editButton(pid, idx); };
      const ed = document.createElement("span");
      ed.className = "qedit"; ed.textContent = "✎"; ed.title = "edit button";
      ed.onclick = (e) => { e.stopPropagation(); editButton(pid, idx); };
      chip.appendChild(ed);
      const del = document.createElement("span");
      del.className = "qdel"; del.textContent = "×"; del.title = "delete button";
      del.onclick = (e) => { e.stopPropagation(); deleteButton(pid, idx); };
      chip.appendChild(del);
      bar.appendChild(chip);
    });
    const add = document.createElement("button");
    add.className = "qchip qadd";
    add.textContent = "+ button";
    add.title = "add a quick-action button";
    add.onclick = () => addButton(pid);
    bar.appendChild(add);
    elShells.appendChild(bar);
  }

  // restore or default the active shell for this project
  const sid = state.activeShell[pid] || (proj.shells[0] && proj.shells[0].id);
  if (sid) showShell(pid, sid);
}

function showProject(pid) {
  state.activeProject = pid;
  if (typeof markActiveProject === "function") markActiveProject();
  renderShells(pid);
}

function projAbbr(p) {
  if (p.abbr) return p.abbr.slice(0, 5);
  // show up to 5 chars of the name so collapsed/narrow rail is still readable
  return p.name.trim().slice(0, 5);
}

function renderProjects() {
  elProjects.innerHTML = "";
  if (!state.expanded) state.expanded = {};   // pid -> bool
  // default: expand the active project so its shells are visible in the tree
  if (state.activeProject && state.expanded[state.activeProject] === undefined)
    state.expanded[state.activeProject] = true;
  state.layout.projects.forEach(p => {
    const isExp = !!state.expanded[p.id];
    const el = document.createElement("div");
    el.className = "proj";
    el.dataset.pid = p.id;
    el.title = p.desc ? `${p.name} — ${p.desc}` : p.name;
    el.innerHTML =
      `<div class="prow">` +
        `<span class="caret" title="expand/collapse">${p.shells && p.shells.length ? (isExp ? "▾" : "▸") : "&nbsp;"}</span>` +
        `<span class="dot" style="background:${p.color}"></span>` +
        `<span class="abbr">${projAbbr(p)}</span>` +
        `<span class="lbl">${p.name}</span>` +
      `</div>` +
      `<div class="pacts">` +
        `<span class="pmove pup" title="move up">↑</span>` +
        `<span class="pmove pdown" title="move down">↓</span>` +
        `<span class="pscratch" title="open a scratch PS7 terminal">+PS7</span>` +
        `<span class="edit" title="edit project">✎</span>` +
        `<span class="x" title="delete project">×</span>` +
      `</div>`;
    el.onclick = () => showProject(p.id);
    el.querySelector(".caret").onclick = (e) => {
      e.stopPropagation();
      state.expanded[p.id] = !state.expanded[p.id];
      renderProjects();
    };
    el.querySelector(".pup").onclick = (e) => { e.stopPropagation(); moveProject(p.id, "up"); };
    el.querySelector(".pdown").onclick = (e) => { e.stopPropagation(); moveProject(p.id, "down"); };
    el.querySelector(".pscratch").onclick = (e) => { e.stopPropagation(); spawnScratch(p.id); };
    el.addEventListener("dragover", (e) => {
      if (dragState && (dragState.kind === "child" || dragState.kind === "tab") && dragState.pid !== p.id) {
        e.preventDefault(); el.classList.add("dragover-proj");
      }
    });
    el.addEventListener("dragleave", () => el.classList.remove("dragover-proj"));
    el.addEventListener("drop", (e) => {
      if (!dragState || (dragState.kind !== "child" && dragState.kind !== "tab")) return;
      if (dragState.pid === p.id) return;
      e.preventDefault(); el.classList.remove("dragover-proj");
      moveTabAcross(dragState.pid, dragState.sid, p.id);
    });
    el.querySelector(".edit").onclick = (e) => { e.stopPropagation(); renameProject(p.id); };
    el.querySelector(".lbl").ondblclick = (e) => { e.stopPropagation(); renameProject(p.id); };
    el.querySelector(".x").onclick = (e) => { e.stopPropagation(); deleteProject(p.id); };
    elProjects.appendChild(el);

    // nested shell children (only when expanded)
    if (isExp && p.shells) {
      p.shells.forEach(s => {
        const child = document.createElement("div");
        child.className = "proj-child";
        child.dataset.pid = p.id;
        child.dataset.sid = s.id;
        child.title = s.desc ? `${s.name} — ${s.desc}` : s.name;
        const c = s.color || p.color;
        child.innerHTML =
          `<div class="crow">` +
            `<span class="cbar" style="background:${c}"></span>` +
            `<span class="clbl">${s.name}</span>` +
          `</div>` +
          `<div class="cacts">` +
            `<span class="crun" title="open terminal">▶</span>` +
            `<span class="cmove cup" title="move up">↑</span>` +
            `<span class="cmove cdown" title="move down">↓</span>` +
            `<span class="cmove cto" title="move to another project">⇄</span>` +
            `<span class="cedit" title="edit">✎</span>` +
          `</div>`;
        child.onclick = () => { showProject(p.id); showShell(p.id, s.id); };
        child.querySelector(".crun").onclick = (e) => { e.stopPropagation(); showProject(p.id); showShell(p.id, s.id); };
        child.querySelector(".cup").onclick = (e) => { e.stopPropagation(); moveTab(p.id, s.id, "left"); };
        child.querySelector(".cdown").onclick = (e) => { e.stopPropagation(); moveTab(p.id, s.id, "right"); };
        child.querySelector(".cto").onclick = (e) => { e.stopPropagation(); moveTabToProject(p.id, s.id); };
        child.querySelector(".cedit").onclick = (e) => { e.stopPropagation(); editShell(p.id, s.id); };
        child.draggable = true;
        child.addEventListener("dragstart", (e) => { dragState = { kind: "child", pid: p.id, sid: s.id }; child.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.stopPropagation(); });
        child.addEventListener("dragend", () => { child.classList.remove("dragging"); clearDragMarks(); dragState = null; });
        child.addEventListener("dragover", (e) => {
          if (!dragState || dragState.kind !== "child") return;
          e.preventDefault(); child.classList.add("dropbefore");
        });
        child.addEventListener("dragleave", () => child.classList.remove("dropbefore"));
        child.addEventListener("drop", (e) => {
          if (!dragState || dragState.kind !== "child") return;
          e.preventDefault(); e.stopPropagation(); child.classList.remove("dropbefore");
          if (dragState.pid === p.id) {
            // reorder within same project — drop before this child
            const sibs = [...elProjects.querySelectorAll(`.proj-child[data-pid="${p.id}"]`)];
            const toIndex = sibs.indexOf(child);
            if (toIndex >= 0) moveTabToIndex(p.id, dragState.sid, toIndex);
          } else {
            // cross-project move onto a specific child's project
            moveTabAcross(dragState.pid, dragState.sid, p.id);
          }
        });
        elProjects.appendChild(child);
      });
    }
  });

  // + add project
  const addP = document.createElement("div");
  addP.className = "proj";
  addP.style.cssText = "font-weight:700;color:var(--muted);justify-content:flex-start;";
  addP.innerHTML = `<span class="caret">&nbsp;</span><span class="abbr">+</span><span class="lbl">Add project</span>`;
  addP.title = "add a project";
  addP.onclick = addProject;
  elProjects.appendChild(addP);

  renderRailFooter();
  markActiveProject();
  showProject(state.activeProject || state.layout.projects[0].id);
}

function markActiveProject() {
  [...elProjects.children].forEach(c =>
    c.classList.toggle("active", c.classList.contains("proj") && c.dataset.pid === state.activeProject));
  [...elProjects.children].forEach(c => {
    if (c.classList.contains("proj-child"))
      c.classList.toggle("child-active",
        c.dataset.pid === state.activeProject && c.dataset.sid === state.activeShell[state.activeProject]);
  });
}

function renderRailFooter() {
  const foot = document.getElementById("rail-footer");
  foot.innerHTML = "";

  // layout editor (YAML is the single source of truth)
  const editY = document.createElement("div");
  editY.className = "ctl collapsed-hide";
  editY.textContent = "☰ Edit layout";
  editY.title = "open layout.yaml in your editor";
  editY.onclick = () => api.openLayoutYaml();
  foot.appendChild(editY);

  // read-only inventory: aligned table of every shell (tab | cwd | command)
  const inv = document.createElement("div");
  inv.className = "ctl collapsed-hide";
  inv.textContent = "▤ inventory";
  inv.title = "open a read-only table of all shells: project, tab, cwd, command";
  inv.onclick = () => api.openInventory();
  foot.appendChild(inv);

  // changelog — copied to ~/.termnest/CHANGELOG.md on every launch, so it always
  // describes the version actually running
  const chg = document.createElement("div");
  chg.className = "ctl collapsed-hide";
  chg.textContent = "✦ what's new";
  chg.title = "open ~/.termnest/CHANGELOG.md";
  api.getVersion().then(v => { chg.textContent = `✦ what's new (v${v})`; }).catch(() => {});
  chg.onclick = async () => {
    const ok = await api.openChangelog();
    if (!ok) alert("CHANGELOG.md not found in this build.");
  };
  foot.appendChild(chg);

  // profile switcher: jump to / open another layout as its own window
  const prof = document.createElement("select");
  prof.className = "collapsed-hide";
  prof.title = "switch workspace (each layout is its own window)";
  prof.style.cssText = "margin-top:4px;font-size:11px;";
  api.listProfiles().then(({ profiles, current }) => {
    prof.innerHTML = "";
    const head = document.createElement("option");
    head.textContent = "⧉ workspace: " + (current === "layout" ? "default" : current);
    head.value = ""; head.disabled = true; head.selected = true;
    prof.appendChild(head);
    profiles.forEach(p => {
      const o = document.createElement("option");
      o.value = p.name;
      o.textContent = (p.current ? "● " : "○ ") + p.label;
      prof.appendChild(o);
    });
    const add = document.createElement("option");
    add.value = "__new__"; add.textContent = "＋ new workspace…";
    prof.appendChild(add);
  }).catch(() => {});
  prof.onchange = async () => {
    const v = prof.value;
    if (!v) return;
    if (v === "__new__") {
      const name = prompt("New workspace name (creates ~/.termnest/<name>.yaml):");
      if (name && name.trim()) await api.openProfile(name.trim().replace(/\.ya?ml$/i, ""));
    } else {
      await api.openProfile(v);
    }
    prof.selectedIndex = 0;
  };
  foot.appendChild(prof);

  // font family picker
  const fontSel = document.createElement("select");
  fontSel.className = "collapsed-hide";
  fontSel.title = "font";
  getFontChoices().forEach(f => {
    const opt = document.createElement("option");
    opt.value = f.value; opt.textContent = f.label;
    if (f.value === state.font.family) opt.selected = true;
    fontSel.appendChild(opt);
  });
  fontSel.onchange = async () => { state.font.family = fontSel.value; applyFontToAll(); await persistFont(); };
  foot.appendChild(fontSel);

  // font size stepper + theme, on one row
  const sizerow = document.createElement("div");
  sizerow.className = "sizerow collapsed-hide";
  const mk = (txt, fn) => { const b=document.createElement("div"); b.className="ctl"; b.style.flex="0 0 30px";
    b.style.textAlign="center"; b.textContent=txt; b.onclick=fn; return b; };
  const sizeLbl = document.createElement("div");
  sizeLbl.className = "ctl"; sizeLbl.style.cssText = "cursor:default;text-align:center;flex:1;";
  const setSizeLbl = () => sizeLbl.textContent = state.font.size + "px";
  setSizeLbl();
  const dec = mk("−", async () => { state.font.size = Math.max(8, state.font.size - 1);
    setSizeLbl(); applyFontToAll(); await persistFont(); });
  const inc = mk("+", async () => { state.font.size = Math.min(28, state.font.size + 1);
    setSizeLbl(); applyFontToAll(); await persistFont(); });
  sizerow.appendChild(dec); sizerow.appendChild(sizeLbl); sizerow.appendChild(inc);
  foot.appendChild(sizerow);

  const toggle = document.createElement("select");
  toggle.className = "collapsed-hide";
  toggle.title = "theme";
  for (const id of ["blue", "grey", "dark"]) {
    const opt = document.createElement("option");
    opt.value = id; opt.textContent = THEME_LABELS[id];
    if (id === currentTheme()) opt.selected = true;
    toggle.appendChild(opt);
  }
  toggle.onchange = async () => {
    document.body.setAttribute("data-theme", toggle.value);
    applyThemeToAll();
    state.layout.theme = toggle.value;
    await api.saveLayout(state.layout);
  };
  foot.appendChild(toggle);

  // version label
  const ver = document.createElement("div");
  ver.className = "ctl collapsed-hide";
  ver.style.cssText = "cursor:default;border-color:transparent;text-align:center;color:var(--muted);";
  ver.textContent = "v…";
  api.getVersion().then(v => { ver.textContent = "TermNest v" + v; });
  foot.appendChild(ver);
}

// pty output -> the right term
api.onData(({ key, data }) => {
  const rec = state.terms.get(key);
  if (rec) rec.term.write(data);
});
api.onExit(({ key }) => {
  const rec = state.terms.get(key);
  if (!rec) return;
  rec.term.write("\r\n\x1b[90m[process exited — press Enter or click ▶ to restart]\x1b[0m\r\n");
  rec.started = false;
  rec.exited = true;
  // let the user restart by pressing a key in the dead terminal
  if (!rec._exitKeyHooked) {
    rec._exitKeyHooked = true;
    rec.term.onData(() => {
      // only act if the term is still in the exited state — a relaunch from the
      // nav clears rec.exited, so this won't double-spawn.
      if (rec.exited) {
        rec.exited = false;
        rec.term.write("\x1b[2J\x1b[H");   // clear the dead screen
        startIfNeeded(key, rec.spec);
      }
    });
  }
});

window.addEventListener("resize", () => {
  const pid = state.activeProject, sid = state.activeShell[pid];
  if (pid && sid) doFit(keyOf(pid, sid));
});

// Refit whenever the terminal PANE itself changes size — window resize, footer
// showing/hiding, dashboard toggle, devtools. This is what guarantees the
// terminal always fills the pane rather than a fixed initial row count.
try {
  const ro = new ResizeObserver(() => {
    const pid = state.activeProject, sid = state.activeShell[pid];
    if (pid && sid) doFit(keyOf(pid, sid));
  });
  const termsEl = document.getElementById("terms");
  if (termsEl) ro.observe(termsEl);
} catch (_) {}

// ---- add-project / add-shell (persist to layout.json) ----
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || ("x" + Date.now());

// While a modal is open we DISABLE every xterm helper-textarea so xterm can't
// hold or re-grab keyboard focus (the "must Alt-Tab to type in the box" bug).
// A disabled textarea can't be focused at all, so the modal's input wins.
function freezeTerminalFocus() {
  document.querySelectorAll(".xterm-helper-textarea").forEach(t => {
    t.dataset.tnPrevTabindex = t.getAttribute("tabindex") || "";
    t.setAttribute("tabindex", "-1");
    t.blur();
    t.disabled = true;
  });
}
function unfreezeTerminalFocus() {
  document.querySelectorAll(".xterm-helper-textarea").forEach(t => {
    t.disabled = false;
    if (t.dataset.tnPrevTabindex !== undefined) {
      if (t.dataset.tnPrevTabindex === "") t.removeAttribute("tabindex");
      else t.setAttribute("tabindex", t.dataset.tnPrevTabindex);
      delete t.dataset.tnPrevTabindex;
    }
  });
}

// minimal modal: fields = [{key,label,value,type:'text'|'select',options:[...],onpick}]
function modal(title, fields) {
  return new Promise((resolve) => {
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;" +
      "align-items:center;justify-content:center;z-index:1000;";
    const box = document.createElement("div");
    box.style.cssText = "background:var(--bar);color:var(--ink);border:1px solid var(--line);" +
      "border-radius:12px;padding:18px 20px;min-width:340px;font-family:var(--mono);font-size:13px;";
    box.innerHTML = `<div style="font-weight:700;margin-bottom:12px;">${title}</div>`;
    const inputs = {};
    fields.forEach(f => {
      const row = document.createElement("div");
      row.style.cssText = "margin:8px 0;display:flex;flex-direction:column;gap:4px;";
      const lab = document.createElement("label");
      lab.textContent = f.label; lab.style.cssText = "color:var(--muted);font-size:11px;";
      let inp;
      if (f.type === "select") {
        inp = document.createElement("select");
        f.options.forEach(o => { const op=document.createElement("option");
          op.value=typeof o==="string"?o:o.value; op.textContent=typeof o==="string"?o:o.label; inp.appendChild(op); });
      } else if (f.type === "textarea") {
        inp = document.createElement("textarea");
        inp.rows = 3;
        inp.style.cssText = "background:var(--bg);color:var(--ink);border:1px solid var(--line);" +
          "border-radius:6px;padding:6px 8px;font-family:inherit;font-size:13px;resize:vertical;width:100%;";
        if (f.value != null) inp.value = f.value;
        row.appendChild(lab); row.appendChild(inp);
        inputs[f.key] = inp; box.appendChild(row);
        return;
      } else if (f.type === "color") {
        // hex text + native color circle, kept in sync, plus preset swatches
        inp = document.createElement("input"); inp.type = "text";
        inp.style.cssText = "background:var(--bg);color:var(--ink);border:1px solid var(--line);" +
          "border-radius:6px;padding:6px 8px;font-family:var(--mono);font-size:13px;flex:1;";
        const wrap = document.createElement("div");
        wrap.style.cssText = "display:flex;align-items:center;gap:8px;";
        const circle = document.createElement("input");
        circle.type = "color";
        circle.style.cssText = "width:30px;height:30px;padding:0;border:1px solid var(--line);" +
          "border-radius:50%;background:none;cursor:pointer;flex-shrink:0;";
        const norm = (v) => { v = (v||"").trim(); if (v && v[0] !== "#") v = "#" + v;
          return /^#[0-9a-fA-F]{6}$/.test(v) ? v : null; };
        const seed = norm(f.value) || "#7D3C98";
        inp.value = f.value || seed; circle.value = seed;
        inp.oninput = () => { const n = norm(inp.value); if (n) circle.value = n; };
        circle.oninput = () => { inp.value = circle.value; };
        wrap.appendChild(circle); wrap.appendChild(inp);
        const swatches = document.createElement("div");
        swatches.style.cssText = "display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;";
        getPalette().forEach(hex => {
          const sw = document.createElement("div");
          sw.title = hex;
          sw.style.cssText = "width:18px;height:18px;border-radius:50%;cursor:pointer;" +
            "border:1px solid var(--line);background:" + hex + ";";
          sw.onclick = () => { inp.value = hex; circle.value = hex; };
          swatches.appendChild(sw);
        });
        row.appendChild(lab); row.appendChild(wrap); row.appendChild(swatches);
        inputs[f.key] = inp; box.appendChild(row);
        return;   // fully handled this field
      } else {
        inp = document.createElement("input"); inp.type = "text";
      }
      if (f.value != null) inp.value = f.value;
      inp.style.cssText = "background:var(--bg);color:var(--ink);border:1px solid var(--line);" +
        "border-radius:6px;padding:6px 8px;font-family:var(--mono);font-size:13px;";
      row.appendChild(lab); row.appendChild(inp);
      if (f.onpick) {
        const b=document.createElement("button"); b.textContent="browse…";
        b.style.cssText="margin-top:4px;align-self:flex-start;background:var(--bg);color:var(--ink);" +
          "border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer;font-size:11px;";
        b.onclick = async () => { const v = await f.onpick(); if (v) inp.value = v; };
        row.appendChild(b);
      }
      inputs[f.key] = inp; box.appendChild(row);
    });
    const btns = document.createElement("div");
    btns.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:14px;";
    const cancel = document.createElement("button"); cancel.textContent = "Cancel";
    const ok = document.createElement("button"); ok.textContent = "Add";
    [cancel, ok].forEach(b => b.style.cssText =
      "background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:7px;" +
      "padding:6px 14px;cursor:pointer;font-family:var(--mono);font-size:12px;");
    ok.style.borderColor = "var(--muted)"; ok.style.fontWeight = "700";
    const done = (val) => { state.modalOpen = false; unfreezeTerminalFocus(); ov.remove(); document.removeEventListener("keydown", onKey, true); resolve(val); };
    cancel.onclick = () => done(null);
    ok.onclick = () => { const out = {}; for (const k in inputs) out[k] = inputs[k].value; done(out); };
    btns.appendChild(cancel); btns.appendChild(ok); box.appendChild(btns);
    ov.appendChild(box); document.body.appendChild(ov);
    state.modalOpen = true;
    freezeTerminalFocus();
    if (api.focusWindow) { api.focusWindow(); setTimeout(() => api.focusWindow(), 70); }   // force OS keyboard focus onto the window

    // While the modal is open, keep Escape/Enter as shortcuts. We do NOT
    // stopPropagation on ordinary keys — the input fields must receive them.
    // showShell() checks state.modalOpen and won't yank focus back to xterm.
    const onKey = (e) => {
      if (!ov.isConnected) return;
      if (e.key === "Escape") { e.preventDefault(); done(null); }
      else if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); ok.click(); }
    };
    document.addEventListener("keydown", onKey, true);
    ov.addEventListener("mousedown", (e) => { if (e.target === ov) done(null); });

    // Windows/Electron focus fix: xterm's hidden textarea holds a low-level
    // focus grip that a freshly-created DOM input can't take over until the
    // window is re-activated (Alt-Tab away/back "unsticks" it). So we (1) blur
    // the active element (the xterm textarea), and (2) force focus onto the
    // first field across two animation frames plus a short timeout, which beats
    // xterm's own deferred re-focus.
    const first = box.querySelector("input,select");
    const grab = () => {
      if (!ov.isConnected || !first) return;
      const ae = document.activeElement;
      if (ae && ae !== first && typeof ae.blur === "function") ae.blur();
      first.focus();
      // if focus didn't land (window not active yet), nudge the window
      if (document.activeElement !== first) { window.focus(); first.focus(); }
    };
    requestAnimationFrame(() => requestAnimationFrame(grab));
    setTimeout(grab, 60);
  });
}

let scratchCounter = 0;
function spawnScratch(pid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj) return;
  if (!proj.shells) proj.shells = [];
  // ephemeral scratch PS7 — a fresh shell for misc commands. Not persisted:
  // it's added to the in-memory layout only, so it vanishes on next launch.
  const id = "scratch-" + (++scratchCounter);
  const spec = { id, name: "PS7*", shell: "ps7", color: proj.color, _scratch: true };
  proj.shells.push(spec);
  renderShells(pid);
  renderProjects();
  showProject(pid);
  showShell(pid, id);
}

async function moveProject(pid, dir) {
  const arr = state.layout.projects;
  const i = arr.findIndex(p => p.id === pid);
  if (i < 0) return;
  const j = Math.max(0, Math.min(arr.length - 1, dir === "up" ? i - 1 : i + 1));
  if (j === i) return;
  const [it] = arr.splice(i, 1);
  arr.splice(j, 0, it);
  await api.saveLayout(state.layout);
  renderProjects();
  refocusAfterMove(`.proj[data-pid="${pid}"]`);
}

async function moveTabAcross(fromPid, sid, toPid) {
  if (fromPid === toPid) return;
  const from = state.layout.projects.find(p => p.id === fromPid);
  const to = state.layout.projects.find(p => p.id === toPid);
  if (!from || !to || !from.shells) return;
  const i = from.shells.findIndex(s => s.id === sid);
  if (i < 0) return;
  if (!to.shells) to.shells = [];
  const oldKey = keyOf(fromPid, sid);
  const rec = state.terms.get(oldKey);
  if (rec) { api.killPty(oldKey); rec.wrap.remove(); state.terms.delete(oldKey); }
  let it = from.shells.splice(i, 1)[0];
  let id = it.id;
  while (to.shells.some(x => x.id === id)) id += "-2";
  it = { ...it, id };
  to.shells.push(it);
  await api.saveLayout(state.layout);
  if (state.activeShell[fromPid] === sid) delete state.activeShell[fromPid];
  renderProjects();
  showProject(toPid);
}

async function moveTabToIndex(pid, sid, toIndex) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj || !proj.shells) return;
  const i = proj.shells.findIndex(s => s.id === sid);
  if (i < 0) return;
  let j = Math.max(0, Math.min(proj.shells.length - 1, toIndex));
  if (j === i) return;
  const [it] = proj.shells.splice(i, 1);
  proj.shells.splice(j, 0, it);
  await api.saveLayout(state.layout);
  renderShells(pid);
  renderProjects();
}

// After a move the rail re-renders, so the row your cursor sits on is now a
// *different* item — clicking ↑/↓ again would move the wrong thing. We pin the
// moved row AND put the rail into "move mode", where :hover is suppressed and
// only the pinned row's buttons are live. Intent beats cursor position.
function refocusAfterMove(selector) {
  requestAnimationFrame(() => {
    document.querySelectorAll(".move-focus").forEach(el => el.classList.remove("move-focus"));
    const el = document.querySelector(selector);
    if (!el) return;
    el.classList.add("move-focus");
    elProjects.classList.add("move-mode");
    el.scrollIntoView({ block: "nearest" });
  });
}
function clearMoveFocus() {
  document.querySelectorAll(".move-focus").forEach(el => el.classList.remove("move-focus"));
  elProjects.classList.remove("move-mode");
}
// Any click that isn't on the pinned row's own move buttons drops the pin.
document.addEventListener("mousedown", (e) => {
  const btn = e.target.closest(".cmove, .pmove");
  if (btn && btn.closest(".move-focus")) return;   // stepping the pinned item
  clearMoveFocus();
}, true);
// leaving the rail also releases it
document.addEventListener("keydown", (e) => { if (e.key === "Escape") clearMoveFocus(); });

async function moveTab(pid, sid, dir) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj || !proj.shells) return;
  const i = proj.shells.findIndex(s => s.id === sid);
  if (i < 0) return;
  const j = Math.max(0, Math.min(proj.shells.length - 1, dir === "left" ? i - 1 : i + 1));
  if (j === i) return;
  const [it] = proj.shells.splice(i, 1);
  proj.shells.splice(j, 0, it);
  await api.saveLayout(state.layout);
  renderShells(pid);
  renderProjects();
  refocusAfterMove(`.proj-child[data-pid="${pid}"][data-sid="${sid}"]`);
}

async function moveTabToProject(pid, sid) {
  const from = state.layout.projects.find(p => p.id === pid);
  const s = from && from.shells.find(x => x.id === sid);
  if (!from || !s) return;
  const others = state.layout.projects.filter(p => p.id !== pid);
  if (!others.length) { alert("No other project to move to."); return; }
  const r = await modal(`Move "${s.name}" to project`, [
    { key: "target", label: "Destination project", type: "select",
      options: others.map(p => ({ value: p.id, label: p.name })) },
  ]);
  if (!r || !r.target) return;
  const to = state.layout.projects.find(p => p.id === r.target);
  if (!to) return;
  if (!to.shells) to.shells = [];
  // kill any live terminal for the old key; it'll respawn under the new key on demand
  const oldKey = keyOf(pid, sid);
  const rec = state.terms.get(oldKey);
  if (rec) { api.killPty(oldKey); rec.wrap.remove(); state.terms.delete(oldKey); }
  // ensure unique id in destination
  const idx = from.shells.findIndex(x => x.id === sid);
  let it = from.shells.splice(idx, 1)[0];
  let id = it.id;
  while (to.shells.some(x => x.id === id)) id += "-2";
  it = { ...it, id };
  to.shells.push(it);
  await api.saveLayout(state.layout);
  if (state.activeShell[pid] === sid) delete state.activeShell[pid];
  renderProjects();
  showProject(pid);
}

async function renameProject(pid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  const r = await modal("Edit project", [
    { key: "name", label: "Project name", type: "text", value: proj.name },
    { key: "dir", label: "Project folder — optional (tabs inherit it; relative cwds resolve under it)", type: "text", value: proj.dir || "", onpick: () => api.pickFolder() },
    { key: "desc", label: "What is this project? (shown on hover)", type: "textarea", value: proj.desc || "" },
    { key: "color", label: "Accent color", type: "color", value: proj.color },
  ]);
  if (!r || !r.name.trim()) return;
  proj.name = r.name.trim(); proj.color = r.color || proj.color;
  if (r.dir && r.dir.trim()) proj.dir = r.dir.trim(); else delete proj.dir;
  if (r.desc && r.desc.trim()) proj.desc = r.desc.trim(); else delete proj.desc;
  await api.saveLayout(state.layout);
  renderProjects(); showProject(pid);
}

async function deleteProject(pid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  if (!proj) return;
  const shells = Array.isArray(proj.shells) ? proj.shells : [];
  if (!confirm(`Delete project "${proj.name}" and its ${shells.length} shell(s)?`)) return;
  // kill any running ptys for this project's shells
  shells.forEach(s => { const k = keyOf(pid, s.id); api.killPty(k);
    const rec = state.terms.get(k); if (rec) { rec.wrap.remove(); state.terms.delete(k); } });
  state.layout.projects = state.layout.projects.filter(p => p.id !== pid);
  delete state.activeShell[pid];
  await api.saveLayout(state.layout);
  renderProjects();
  if (state.layout.projects.length) showProject(state.layout.projects[0].id);
  else { elShells.innerHTML = ""; elTerms.innerHTML = ""; }
}

async function editShell(pid, sid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  const s = proj.shells.find(x => x.id === sid);
  const r = await modal(`Edit shell "${s.name}"`, [
    { key: "name", label: "Tab name", type: "text", value: s.name },
    { key: "shell", label: "Shell", type: "select",
      options: [{value:"ps5",label:"PowerShell 5"},{value:"ps7",label:"PowerShell 7"},{value:"wsl",label:"Ubuntu (WSL)"},
                {value:"cmd",label:"Command Prompt"},{value:"gitbash",label:"Git Bash"},{value:"custom",label:"Custom (exe + args)"}],
      value: s.shell || "powershell" },
    { key: "command", label: "Custom exe (Custom shell only)", type: "text", value: s.command || "" },
    { key: "args", label: "Args — optional (e.g. ps7 -NoProfile, wsl -d Debian)", type: "text", value: s.args || "" },
    { key: "cwd", label: "Folder (cwd) — blank uses project folder; relative resolves under it", type: "text", value: s.cwd || "", onpick: () => api.pickFolder() },
    { key: "hint", label: "Command to pre-type — optional", type: "text", value: s.hint || "" },
    { key: "desc", label: "What does this tab do? (shown on hover)", type: "textarea", value: s.desc || "" },
    { key: "color", label: "Accent color", type: "color", value: s.color || proj.color },
  ]);
  if (!r || !r.name.trim()) return;

  // did the things that require a fresh pty change?
  const newShell = r.shell || s.shell;
  const newCwd = (r.cwd && r.cwd.trim()) ? r.cwd.trim() : undefined;
  const needsRespawn = (newShell !== s.shell) || (newCwd !== s.cwd);

  // apply edits to the spec
  s.name  = r.name.trim();
  s.shell = newShell;
  s.color = r.color || proj.color;
  if (newShell === "custom") {
    if (r.command && r.command.trim()) s.command = r.command.trim(); else delete s.command;
  } else { delete s.command; }
  // args apply to any shell type now
  if (r.args && r.args.trim()) s.args = r.args.trim(); else delete s.args;
  if (newCwd) s.cwd = newCwd; else delete s.cwd;
  if (r.hint && r.hint.trim()) s.hint = r.hint.trim(); else delete s.hint;
  if (r.desc && r.desc.trim()) s.desc = r.desc.trim(); else delete s.desc;
  await api.saveLayout(state.layout);

  const rec = state.terms.get(keyOf(pid, sid));
  if (rec && needsRespawn) {
    if (confirm("Shell or folder changed. Restart this terminal now to apply?\n(Its running process will be terminated.)")) {
      const k = keyOf(pid, sid);
      rec.wrap.remove();
      state.terms.delete(k);
      await api.killPty(k);        // WAIT for the old pty to fully exit before
      renderShells(pid);           // showShell rebuilds + spawns a fresh pty on
      renderProjects();            // keep the left tree label/color in sync
      showShell(pid, sid);         // the now-free key — no start/kill collision
      return;
    }
  } else if (rec) {
    rec.spec = s;                  // just metadata (name/hint/color) — no restart
  }
  renderShells(pid);
  renderProjects();                // keep the left tree in sync (rename/recolor)
  showShell(pid, sid);
}

async function deleteShell(pid, sid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  const s = proj.shells.find(x => x.id === sid);
  if (!confirm(`Delete shell "${s.name}"? Its running process will be terminated.`)) return;
  const k = keyOf(pid, sid);
  api.killPty(k);
  const rec = state.terms.get(k); if (rec) { rec.wrap.remove(); state.terms.delete(k); }
  proj.shells = proj.shells.filter(x => x.id !== sid);
  if (state.activeShell[pid] === sid) delete state.activeShell[pid];
  await api.saveLayout(state.layout);
  renderShells(pid);
  renderProjects();      // keep the left tree in sync after delete
}

async function addProject() {
  const r = await modal("Add project", [
    { key: "name", label: "Project name", type: "text" },
    { key: "dir", label: "Project folder — optional (tabs inherit it; relative cwds resolve under it)", type: "text", value: "", onpick: () => api.pickFolder() },
    { key: "desc", label: "What is this project? (shown on hover)", type: "textarea", value: "" },
    { key: "color", label: "Accent color", type: "color", value: "#7D3C98" },
  ]);
  if (!r || !r.name.trim()) return;
  const id = slug(r.name);
  if (state.layout.projects.some(p => p.id === id)) { alert("A project with that name already exists."); return; }
  const proj = { id, name: r.name.trim(), color: r.color || "#7D3C98", shells: [] };
  if (r.dir && r.dir.trim()) proj.dir = r.dir.trim();
  if (r.desc && r.desc.trim()) proj.desc = r.desc.trim();
  state.layout.projects.push(proj);
  await api.saveLayout(state.layout);
  renderProjects();
  showProject(id);
}

async function addShell(pid) {
  const proj = state.layout.projects.find(p => p.id === pid);
  const r = await modal(`Add shell to ${proj.name}`, [
    { key: "name", label: "Tab name", type: "text" },
    { key: "shell", label: "Shell", type: "select",
      options: [{value:"ps5",label:"PowerShell 5"},{value:"ps7",label:"PowerShell 7"},{value:"wsl",label:"Ubuntu (WSL)"},
                {value:"cmd",label:"Command Prompt"},{value:"gitbash",label:"Git Bash"},{value:"custom",label:"Custom (exe + args)"}] },
    { key: "command", label: "Custom exe (Custom shell only)", type: "text", value: "" },
    { key: "args", label: "Args — optional (e.g. ps7 -NoProfile, wsl -d Debian)", type: "text", value: "" },
    { key: "cwd", label: "Folder (cwd) — blank uses project folder; relative resolves under it", type: "text", value: "", onpick: () => api.pickFolder() },
    { key: "hint", label: "Command to pre-type — optional", type: "text", value: "" },
    { key: "desc", label: "What does this tab do? (shown on hover)", type: "textarea", value: "" },
    { key: "color", label: "Accent color", type: "color", value: proj.color },
  ]);
  if (!r || !r.name.trim()) return;
  let id = slug(r.name);
  while (proj.shells.some(s => s.id === id)) id += "-2";
  const spec = { id, name: r.name.trim(), shell: r.shell, color: r.color || proj.color };
  if (r.shell === "custom") {
    if (r.command && r.command.trim()) spec.command = r.command.trim();
  }
  if (r.args && r.args.trim()) spec.args = r.args.trim();
  if (r.cwd && r.cwd.trim()) spec.cwd = r.cwd.trim();
  if (r.hint && r.hint.trim()) spec.hint = r.hint.trim();
  if (r.desc && r.desc.trim()) spec.desc = r.desc.trim();
  proj.shells.push(spec);
  await api.saveLayout(state.layout);
  renderShells(pid);
  renderProjects();      // keep the left tree in sync with the new tab
  showShell(pid, id);
}

// save current font into layout.json so it survives restart
async function persistFont() {
  state.layout.font = { family: state.font.family, size: state.font.size };
  await api.saveLayout(state.layout);
}

// ---- Dashboard: all-projects button grid + optional status badges ----------
// Every project becomes a card showing its quick-action buttons as chips. A
// button flagged `status: true` in the layout is ALSO run on refresh and its
// (short) output shown as the card's status badge. Everything else is a plain
// action chip that fires into the project's active shell, exactly like the
// normal button bar.
let dashOpen = false;
let dashTimer = null;

function classifyStatus(text) {
  const t = (text || "").toLowerCase();
  if (/\b(running|active|up|ok|healthy|connected)\b/.test(t)) return "ok";
  if (/\b(stopped|stopping|pending|down|inactive|blocked|failed|error)\b/.test(t)) return "warn";
  if (/\b(starting|booting|initializing)\b/.test(t)) return "run";
  return "";
}

function buildDashboard() {
  elDash.innerHTML = "";
  const bar = document.createElement("div");   // header controls live in #topbar
  for (const p of (state.layout.projects || [])) {
    const card = document.createElement("div");
    card.className = "dcard";
    card.dataset.pid = p.id;

    const head = document.createElement("div");
    head.className = "dcard-head";
    head.innerHTML =
      `<span class="dcard-dot" style="background:${p.color || "#888"}"></span>` +
      `<span class="dcard-name">${escHtml(p.name)}</span>` +
      `<span class="dcard-status" data-role="status">—</span>`;
    card.appendChild(head);

    const body = document.createElement("div");
    const buttons = Array.isArray(p.buttons) ? p.buttons : [];
    const ports = Array.isArray(p.ports) ? p.ports : [];

    // declared ports -> live badges (filled = listening, hollow = down)
    if (ports.length) {
      const prow = document.createElement("div");
      prow.className = "dports";
      ports.forEach(pt => {
        const num = typeof pt === "number" ? pt : pt.port;
        const nm = typeof pt === "number" ? String(pt) : (pt.name || String(pt.port));
        const chip = document.createElement("span");
        chip.className = "dport";
        chip.dataset.port = num;
        chip.innerHTML = `<span class="pdot"></span>${escHtml(nm)}<span class="pnum">${num}</span>`;
        chip.title = `port ${num} — checking…`;
        prow.appendChild(chip);
      });
      card.appendChild(prow);
    }

    if (!buttons.length) {
      body.className = "dcard-empty";
      body.textContent = "no buttons defined";
    } else {
      body.className = "dcard-body";
      buttons.forEach(b => {
        const { text } = splitIconLabel(b);
        const chip = document.createElement("button");
        chip.className = "dbtn";
        chip.textContent = (b.icon ? b.icon + " " : "") + text;
        if (b.color) chip.style.borderColor = b.color;
        const ph = findPlaceholders(b.command);
        if (ph.length) { chip.classList.add("unconfigured"); chip.title = "Unfilled: " + ph.join(", "); }
        else chip.title = b.command;
        chip.onclick = () => runInActiveShell(p.id, b.command, b.shell, text);
        body.appendChild(chip);
      });
    }
    card.appendChild(body);
    elDash.appendChild(card);
  }
}

// Run every `status:true` button, capture output, update its card badge.
async function refreshDashboardStatus() {
  // 1) declared ports — one probe for all of them, then paint each chip
  const allPorts = [];
  for (const p of (state.layout.projects || []))
    for (const pt of (p.ports || [])) allPorts.push(typeof pt === "number" ? pt : pt.port);
  if (allPorts.length) {
    try {
      const results = await api.checkPorts([...new Set(allPorts)]);
      const map = new Map(results.map(r => [String(r.port), r.up]));
      elDash.querySelectorAll(".dport").forEach(chip => {
        const up = map.get(chip.dataset.port);
        chip.classList.toggle("up", up === true);
        chip.classList.toggle("down", up === false);
        chip.title = `port ${chip.dataset.port} — ${up ? "listening" : "not listening"}`;
      });
    } catch (_) {}
  }

  // 2) status:true buttons
  for (const p of (state.layout.projects || [])) {
    const statusBtn = (p.buttons || []).find(b => b.status === true || b.status === "true");
    const card = elDash.querySelector(`.dcard[data-pid="${p.id}"] [data-role="status"]`);
    if (!card) continue;
    if (!statusBtn) { card.textContent = "—"; card.className = "dcard-status"; continue; }
    if (findPlaceholders(statusBtn.command).length) {
      card.textContent = "not configured"; card.className = "dcard-status warn"; continue;
    }
    card.textContent = "…"; card.className = "dcard-status";
    try {
      const res = await api.runDay0({ shell: statusBtn.shell, day0: statusBtn.command });
      const out = res && res.steps && res.steps.length
        ? (res.steps[res.steps.length - 1].out || res.steps[res.steps.length - 1].err || "") : "";
      const short = out.split("\n")[0].slice(0, 40) || "(no output)";
      card.textContent = short;
      card.className = "dcard-status " + classifyStatus(short);
    } catch (e) {
      card.textContent = "error"; card.className = "dcard-status warn";
    }
  }
}

function setAutoRefresh(on) {
  if (dashTimer) { clearInterval(dashTimer); dashTimer = null; }
  if (on) dashTimer = setInterval(() => { if (dashOpen) refreshDashboardStatus(); }, 15000);
}

function openDashboard() {
  dashOpen = true;
  elDashToggle.classList.add("on");
  elShells.hidden = true; elTerms.hidden = true;
  elDash.hidden = false;
  buildDashboard();
  refreshDashboardStatus();
  ensureDashBar();
}
function closeDashboard() {
  dashOpen = false;
  elDashToggle.classList.remove("on");
  elDash.hidden = true;
  elShells.hidden = false; elTerms.hidden = false;
  // the terminal was display:none while the dashboard was up, so xterm's cached
  // size is stale — refit once the pane is laid out again.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const pid = state.activeProject, sid = state.activeShell[pid];
    if (pid && sid) doFit(keyOf(pid, sid));
  }));
}
function toggleDashboard() { dashOpen ? closeDashboard() : openDashboard(); }

// refresh controls in the topbar (built once)
function ensureDashBar() {
  if (document.getElementById("dashbar")) return;
  const bar = document.createElement("div");
  bar.id = "dashbar";
  const refresh = document.createElement("button");
  refresh.textContent = "↻ Refresh";
  refresh.onclick = () => refreshDashboardStatus();
  const auto = document.createElement("label");
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.onchange = () => setAutoRefresh(cb.checked);
  auto.appendChild(cb); auto.appendChild(document.createTextNode(" auto (15s)"));
  bar.appendChild(refresh); bar.appendChild(auto);
  document.getElementById("topbar").appendChild(bar);
}

elDashToggle.onclick = toggleDashboard;

(async function init() {
  state.layout = await api.getLayout();
  document.title = (state.layout.window && state.layout.window.title) || "TermNest";
  if (state.layout.theme) document.body.setAttribute("data-theme", state.layout.theme);
  if (state.layout.font) {
    if (state.layout.font.family) state.font.family = state.layout.font.family;
    if (state.layout.font.size) state.font.size = state.layout.font.size;
  }
  renderProjects();

  // rail pin/lock: restore saved state, wire the toggle
  const rail = document.getElementById("rail");
  const pin = document.getElementById("railPin");
  const setPinned = (on) => {
    rail.classList.toggle("pinned", on);
    rail.classList.toggle("expanded", on);
    pin.textContent = on ? "📌" : "📍";
    pin.title = on ? "unpin — let the nav auto-collapse" : "pin the nav open";
  };
  setPinned(!!(state.layout.rail && state.layout.rail.pinned));
  pin.onclick = async () => {
    const on = !rail.classList.contains("pinned");
    setPinned(on);
    state.layout.rail = { ...(state.layout.rail || {}), pinned: on };
    await api.saveLayout(state.layout);
  };

  // Live reload when layout.yaml changes on disk (hand-edit or VS Code extension).
  // Re-read structure and re-render; keep any running terminals whose keys still
  // exist. This doesn't kill terminals — showShell lazily rebuilds as needed.
  if (api.onLayoutChanged) {
    api.onLayoutChanged(async () => {
      const fresh = await api.getLayout();
      if (!fresh || !fresh.projects) return;
      state.layout = fresh;
      if (fresh.theme) document.body.setAttribute("data-theme", fresh.theme);
      renderProjects();
    });
  }
})();
