// TermNest — Electron main process
// Spawns one node-pty process per shell tab, lazily on first open, and bridges
// data/resize over IPC. Open-in-folder only: we cd to cwd and DO NOT run any command.

const { app, BrowserWindow, ipcMain, shell, dialog, clipboard } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const pty = require("@homebridge/node-pty-prebuilt-multiarch");
const yaml = require("./yaml-lite");

let win;
const ptys = new Map(); // key: "projectId/shellId" -> pty process

// Let the app programmatically take focus (needed so the modal-open focus grab
// isn't blocked by Chromium/Windows focus-stealing prevention).
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// User layout lives OUTSIDE the build so re-extracting an update never overwrites it.
// Stored in the OS user-data dir; seeded once from the bundled default layout.json.
const DEFAULT_LAYOUT_PATH = path.join(__dirname, "..", "layout.json"); // shipped default (read-only template)
// ---- multi-instance support -------------------------------------------------
// TermNest can run several independent windows, each with its own layout:
//   termnest --layout ops.yaml
//   termnest --layout dev.yaml
// A bare launch uses the default ~/.termnest/layout.yaml. Each distinct layout
// gets its own user-data dir and its own single-instance lock, so "ops" and
// "dev" don't fight over the cache and re-launching one focuses its window.
function parseLayoutArg() {
  const argv = process.argv;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--layout" && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith("--layout=")) return argv[i].slice("--layout=".length);
  }
  return null;
}

const USER_DIR = path.join(os.homedir(), ".termnest");
// Resolve the chosen layout file. A bare name like "ops" or "ops.yaml" lives in
// ~/.termnest/; an absolute/relative path is used as given.
function resolveLayoutFile(arg) {
  if (!arg) return path.join(USER_DIR, "layout.yaml");
  let a = arg;
  if (!/\.(ya?ml|json)$/i.test(a)) a += ".yaml";
  if (path.isAbsolute(a) || a.includes(path.sep) || a.includes("/")) return path.resolve(a);
  return path.join(USER_DIR, a);
}
const LAYOUT_ARG = parseLayoutArg();
const LAYOUT_YAML_PATH = resolveLayoutFile(LAYOUT_ARG);
// a stable profile key from the layout file name, e.g. "ops" -> lock + userData
const PROFILE = path.basename(LAYOUT_YAML_PATH).replace(/\.(ya?ml|json)$/i, "") || "default";
// Give each profile its own Electron user-data dir so instances don't collide.
if (PROFILE !== "layout" && PROFILE !== "default") {
  app.setPath("userData", path.join(app.getPath("userData"), "profiles", PROFILE));
}
const LAYOUT_PATH = path.join(USER_DIR, "layout.json");                // legacy JSON (per-profile below)
const CHANGELOG_PATH   = path.join(USER_DIR, "CHANGELOG.md");         // copied from the app on each launch
const APP_CHANGELOG    = path.join(__dirname, "..", "CHANGELOG.md");  // shipped with the build
let selfWriteUntil = 0;   // suppress the file watcher briefly after our own saves

function ensureUserLayout() {
  try {
    if (!fs.existsSync(USER_DIR)) fs.mkdirSync(USER_DIR, { recursive: true });
    // Keep a readable copy of the changelog next to layout.yaml. It's generated,
    // not user-edited, so overwriting on each launch is correct — it should always
    // describe the version you're actually running.
    try {
      if (fs.existsSync(APP_CHANGELOG)) fs.copyFileSync(APP_CHANGELOG, CHANGELOG_PATH);
    } catch (_) { /* non-fatal */ }
    // first run (or after wiping ~/.termnest): seed layout.yaml from the bundled
    // default (converting the shipped JSON template to YAML). We never create a
    // user layout.json — YAML is the only file.
    if (!fs.existsSync(LAYOUT_YAML_PATH) && !fs.existsSync(LAYOUT_PATH)) {
      const def = JSON.parse(fs.readFileSync(DEFAULT_LAYOUT_PATH, "utf8"));
      fs.writeFileSync(LAYOUT_YAML_PATH, yaml.stringify(def), "utf8");
    }
  } catch (e) { /* fall back to default path below if anything fails */ }
}
function loadLayout() {
  ensureUserLayout();
  // YAML takes precedence if the user created/kept one — it's the friendlier
  // format (no escaped backslashes, shells read as a list).
  let layout;
  if (fs.existsSync(LAYOUT_YAML_PATH)) {
    layout = yaml.parse(fs.readFileSync(LAYOUT_YAML_PATH, "utf8"));
  } else {
    const p = fs.existsSync(LAYOUT_PATH) ? LAYOUT_PATH : DEFAULT_LAYOUT_PATH;
    layout = JSON.parse(fs.readFileSync(p, "utf8"));
    // first run with the new YAML-only model: convert the existing JSON to YAML
    // so YAML becomes the single source going forward.
    try { fs.writeFileSync(LAYOUT_YAML_PATH, yaml.stringify(layout), "utf8"); } catch (_) {}
  }
  // Accept either `tabs` (new, matches VS Code extension) or legacy `shells`.
  // Use `.shells` internally; we write `tabs` back out on save. An empty
  // `tabs:` in YAML parses to "" / null, so coerce to a real array — otherwise
  // things like proj.shells.forEach blow up on empty projects.
  for (const proj of (layout.projects || [])) {
    if (proj.tabs && !proj.shells) proj.shells = proj.tabs;
    delete proj.tabs;
    if (!Array.isArray(proj.shells)) proj.shells = [];
  }
  // One-time, non-destructive: if the RAVPN project exists but has no quick-action
  // buttons yet (older layout), seed the AWS Stop/Start/Check controls from the
  // bundled default. Never overwrites buttons the user already has.
  try {
    const ravpn = (layout.projects || []).find(pr => pr.id === "ravpn");
    if (ravpn && (!Array.isArray(ravpn.buttons) || ravpn.buttons.length === 0)) {
      const def = JSON.parse(fs.readFileSync(DEFAULT_LAYOUT_PATH, "utf8"));
      const dr = (def.projects || []).find(pr => pr.id === "ravpn");
      if (dr && Array.isArray(dr.buttons)) {
        ravpn.buttons = dr.buttons;
        saveLayout(layout);
      }
    }
  } catch (_) { /* leave layout as-is on any merge issue */ }
  return layout;
}
function saveLayout(layout) {
  ensureUserLayout();
  selfWriteUntil = Date.now() + 800;   // ignore watcher events from our own write
  // YAML is the ONLY file. Write the friendlier `tabs` key instead of `shells`,
  // without mutating the in-memory layout the app is using.
  const forFile = JSON.parse(JSON.stringify(layout));
  for (const proj of (forFile.projects || [])) {
    // drop ephemeral scratch terminals — they never persist to disk
    if (proj.shells) proj.shells = proj.shells.filter(s => !s._scratch);
    if (proj.shells) { proj.tabs = proj.shells; delete proj.shells; }
  }
  fs.writeFileSync(LAYOUT_YAML_PATH, yaml.stringify(forFile), "utf8");
}

// Resolve a shell spec into { file, args } for node-pty.
// "powershell" | "pwsh" | "cmd" | "wsl" | custom { command, args }
function resolveShell(spec) {
  const isWin = process.platform === "win32";
  // user-supplied extra args (e.g. ps7 "-NoProfile", wsl "-d Debian"); accepted
  // as an array or a space-separated string on ANY shell type.
  let extra = spec.args || [];
  if (typeof extra === "string") extra = extra.trim() ? extra.trim().split(/\s+/) : [];
  switch (spec.shell) {
    case "ps5":
    case "powershell":
      // extra args go before -Command (which consumes everything after it)
      return { file: "powershell.exe", args: ["-NoLogo", "-NoExit", ...extra, "-Command", psReadLineInit("PS5")] };
    case "ps7":
    case "pwsh":
      return { file: "pwsh.exe", args: ["-NoLogo", "-NoExit", ...extra, "-Command", psReadLineInit("PS7")] };
    case "cmd":
      return { file: "cmd.exe", args: [...extra] };
    case "wsl":
      // open WSL in the given cwd; ~ stays the WSL home. extra e.g. -d Debian
      return { file: "wsl.exe", args: [...extra, ...(spec.cwd ? ["--cd", spec.cwd] : [])] };
    case "gitbash": {
      const fs = require("fs");
      const cands = [
        "C:\\Program Files\\Git\\bin\\bash.exe",
        "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
        (process.env.LOCALAPPDATA || "") + "\\Programs\\Git\\bin\\bash.exe"
      ];
      let file = "bash.exe";
      for (const c of cands) { try { if (fs.existsSync(c)) { file = c; break; } } catch (_) {} }
      return { file, args: extra.length ? extra : ["--login", "-i"] };
    }
    case "custom":
      return { file: spec.command, args: extra };
    default:
      return isWin
        ? { file: "powershell.exe", args: ["-NoLogo", "-NoExit", ...extra, "-Command", psReadLineInit("PS5")] }
        : { file: process.env.SHELL || "bash", args: extra };
  }
}

// Live syntax coloring for what you TYPE, via PSReadLine (built into PowerShell).
// Command / Parameter (options) / String / Number / Operator / Path-ish each get a color.
function psReadLineInit(label) {
  const parts = [
    "if (Get-Module -ListAvailable PSReadLine) {",
    "Import-Module PSReadLine;",
    "Set-PSReadLineOption -Colors @{",
    "Command='#1E7B34';",        // command name — green (darker for light bg)
    "Parameter='#9A6700';",      // -options — amber
    "String='#0E7490';",         // 'strings' / quoted paths — teal
    "Number='#8A2BE2';",         // numbers — violet
    "Operator='#C0392B';",       // | > etc — red
    "Variable='#1A4E99';",       // $vars — blue
    "Type='#7A3E9D';",           // [types] — purple
    "Comment='#6B7280';",        // # comments — gray
    "Keyword='#B7410E';",        // if/foreach/etc — rust
    "Member='#155E75';",         // .Property / .Method — deep teal
    "Default='#2A2A2A'",         // args / everything else — near-black on light
    "} }"
  ];
  if (label) {
    // Override the prompt so the version tag (PS5 / PS7) leads each line,
    // followed by the current path — e.g. "PS7 C:\dev\foo> ".
    parts.push("function prompt { \"" + label + " $($executionContext.SessionState.Path.CurrentLocation)> \" }");
  }
  return parts.join(" ");
}

// For Windows shells we set cwd via node-pty's cwd option (real working dir),
// so the shell opens already in the folder. No command is injected.
function ptyCwd(spec) {
  if (spec.shell === "wsl") return undefined; // handled by --cd
  if (!spec.cwd) return os.homedir();
  // guard: only use it if it exists, else home (avoids spawn failure)
  try { if (fs.existsSync(spec.cwd)) return spec.cwd; } catch (_) {}
  return os.homedir();
}

function ensurePty(key, spec) {
  if (ptys.has(key)) return ptys.get(key);
  const { file, args } = resolveShell(spec);
  const p = pty.spawn(file, args, {
    name: "xterm-color",
    cols: 80,
    rows: 24,
    cwd: ptyCwd(spec),
    // Mark every shell TermNest spawns. Scripts (deploy-termnest.bat/.ps1) check
    // this to know they're running *inside* the app they're about to replace, and
    // relaunch themselves detached instead of killing their own terminal.
    // Also passed into WSL via WSLENV so bash sees it too.
    env: {
      ...process.env,
      TERMNEST_SESSION: "1",
      TERMNEST_VERSION: app.getVersion(),
      WSLENV: [process.env.WSLENV, "TERMNEST_SESSION", "TERMNEST_VERSION"]
        .filter(Boolean).join(":")
    }
  });
  p.onData((data) => {
    if (win && !win.isDestroyed()) win.webContents.send("pty:data", { key, data });
  });
  p.onExit(() => {
    // Only clear the map if WE are still the current pty for this key. During a
    // respawn (edit cwd/shell) a new pty may already own the key; a late onExit
    // from the old process must not delete the replacement (which would silently
    // drop all keyboard input — the "dead cursor after adding a working dir" bug).
    if (ptys.get(key) === p) ptys.delete(key);
    if (win && !win.isDestroyed()) win.webContents.send("pty:exit", { key });
  });
  ptys.set(key, p);

  // Pre-type the hint command at the prompt WITHOUT a trailing newline, so the
  // user just hits Enter to run it. Opt-in via spec.prefill (default on when a
  // hint exists). Rather than a blind timer (which can type OVER a slow-drawing
  // prompt and produce overlapping text), we wait until the shell's initial
  // output has settled — i.e. no new bytes for ~250ms after first output — which
  // means the prompt has finished rendering.
  const prefill = (spec.prefill !== false) && spec.hint;
  if (prefill) {
    let settleTimer = null;
    let done = false;
    const onData = (chunk) => {
      if (done) return;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (done) return;
        done = true;
        try { p.write(spec.hint); } catch (_) {}
      }, 250);
    };
    p.onData(onData);
    // hard cap: if the shell never produces output, type anyway after 3s
    setTimeout(() => { if (!done) { done = true; try { p.write(spec.hint); } catch (_) {} } }, 3000);
  }

  return p;
}

ipcMain.handle("layout:get", () => loadLayout());
ipcMain.handle("layout:save", (_e, layout) => { saveLayout(layout); return true; });
ipcMain.handle("layout:open", () => { shell.openPath(LAYOUT_PATH); return true; });
ipcMain.handle("layout:openYaml", () => {
  // Write the current layout to YAML (creating it if needed) and open it. Once
  // it exists, it becomes the authoritative source on next load and stays in
  // sync on save. Delete the .yaml to revert to JSON.
  const layout = loadLayout();
  fs.writeFileSync(LAYOUT_YAML_PATH, yaml.stringify(layout), "utf8");
  shell.openPath(LAYOUT_YAML_PATH);
  return true;
});
ipcMain.handle("layout:inventory", () => {
  // Read-only flat inventory: one aligned row per shell across all projects.
  const layout = loadLayout();
  const rows = [];
  for (const p of (layout.projects || [])) {
    for (const s of (p.shells || [])) {
      rows.push({
        project: p.name || p.id || "",
        tab: s.name || s.id || "",
        shell: s.shell || "powershell",
        cwd: s.cwd || "",
        command: s.hint || s.command || "",
        desc: s.desc || ""
      });
    }
  }
  const cols = ["project", "tab", "shell", "cwd", "command", "desc"];
  const head = { project: "PROJECT", tab: "TAB", shell: "SHELL", cwd: "CWD", command: "COMMAND", desc: "NOTES" };
  const width = {};
  for (const c of cols) width[c] = String(head[c]).length;
  for (const r of rows) for (const c of cols) width[c] = Math.max(width[c], String(r[c]).length);
  const line = (r) => cols.map(c => String(r[c]).padEnd(width[c])).join("  ").replace(/\s+$/, "");
  const out = [
    "# TermNest shell inventory — read-only snapshot",
    "# generated " + new Date().toISOString().slice(0, 19).replace("T", " "),
    "",
    line(head),
    cols.map(c => "-".repeat(width[c])).join("  "),
    ...rows.map(line)
  ].join("\n") + "\n";
  const invPath = path.join(USER_DIR, "inventory.txt");
  fs.writeFileSync(invPath, out, "utf8");
  shell.openPath(invPath);
  return true;
});
ipcMain.handle("app:changelog", () => {
  // Ensure it's there (a fresh ~/.termnest, or the user deleted it) then open.
  try {
    if (!fs.existsSync(CHANGELOG_PATH) && fs.existsSync(APP_CHANGELOG)) {
      if (!fs.existsSync(USER_DIR)) fs.mkdirSync(USER_DIR, { recursive: true });
      fs.copyFileSync(APP_CHANGELOG, CHANGELOG_PATH);
    }
  } catch (_) {}
  if (fs.existsSync(CHANGELOG_PATH)) { shell.openPath(CHANGELOG_PATH); return true; }
  return false;
});

// Probe declared ports: is anything listening on localhost:<port>? A direct TCP
// connect is faster and more reliable than shelling out to netstat, and it works
// the same on every platform.
ipcMain.handle("ports:check", async (_e, ports) => {
  const net = require("net");
  const probe = (port) => new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (up) => { if (!done) { done = true; try { sock.destroy(); } catch (_) {} resolve(up); } };
    sock.setTimeout(700);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
    try { sock.connect(port, "127.0.0.1"); } catch (_) { finish(false); }
  });
  const list = Array.isArray(ports) ? ports : [];
  const results = await Promise.all(list.map(async (p) => ({ port: p, up: await probe(p) })));
  return results;
});

ipcMain.handle("app:version", () => app.getVersion());

// List available profiles: every *.yaml in ~/.termnest, plus which one we are.
ipcMain.handle("profiles:list", () => {
  let files = [];
  try {
    files = fs.readdirSync(USER_DIR)
      .filter(f => /\.ya?ml$/i.test(f))
      .map(f => f.replace(/\.ya?ml$/i, ""));
  } catch (_) {}
  // "layout" is the default profile — show it as "default"
  const profiles = files.map(name => ({
    name,
    label: name === "layout" ? "default" : name,
    current: name === PROFILE
  }));
  return { profiles, current: PROFILE };
});

// Launch (or focus) another profile as a separate window.
ipcMain.handle("profiles:open", (_e, name) => {
  if (!name) return false;
  const arg = name === "default" ? "layout" : name;
  // seed a new profile's yaml from the current default so it opens with content
  try {
    const target = path.join(USER_DIR, arg + ".yaml");
    if (!fs.existsSync(target)) {
      const src = path.join(USER_DIR, "layout.yaml");
      if (fs.existsSync(src)) fs.copyFileSync(src, target);
    }
  } catch (_) {}
  // relaunch this same executable with --layout <name>; its own per-profile
  // single-instance lock focuses an existing window instead of duplicating.
  const { spawn } = require("child_process");
  const args = [...(process.defaultApp ? [path.resolve(process.argv[1])] : []), "--layout", arg];
  try {
    spawn(process.execPath, args, { detached: true, stdio: "ignore" }).unref();
    return true;
  } catch (e) { return false; }
});

// Force OS-level keyboard focus onto the window. Windows applies focus-stealing
// prevention, so focus() from the renderer is ignored when a modal opens (the
// "must Alt-Tab to type in the box" bug). The reliable cross-setup sequence:
// blur→focus toggles the activation state, always-on-top punches through, and a
// delayed re-assert catches setups where the first call fires too early. As a
// last resort flashFrame nudges the taskbar so the user's next click activates.
ipcMain.on("win:focus", () => {
  if (!win) return;
  const activate = () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.setAlwaysOnTop(true);
    win.show();
    win.blur();               // toggling off→on forces Windows to re-evaluate focus
    win.focus();
    win.moveTop();
    win.setAlwaysOnTop(false);
    win.webContents.focus();  // hand keyboard focus to the page content
  };
  activate();
  setTimeout(activate, 50);   // re-assert after the modal has painted
  setTimeout(() => { if (win && !win.isFocused()) win.flashFrame(true); }, 120);
});
// optional folder picker for the "+ shell" dialog
ipcMain.handle("pick:folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
  return (r.canceled || !r.filePaths.length) ? null : r.filePaths[0];
});

// ---- day0 (pre-req) execution ---------------------------------------------
// A tab may declare `day0:` as a string or a list of commands. They run in the
// tab's own shell context BEFORE the pty spawns — so e.g. `mkdir -p ~/morpheus/tf`
// happens before wsl.exe --cd tries to enter that directory (which would
// otherwise kill the terminal instantly).
const { execFile } = require("child_process");

function day0Commands(spec) {
  const d = spec && spec.day0;
  if (!d) return [];
  if (Array.isArray(d)) return d.filter(x => typeof x === "string" && x.trim());
  if (typeof d === "string" && d.trim()) return [d];
  return [];
}

// run one command in the shell the tab uses; resolve {ok, code, out, err}
function runDay0Step(spec, cmd) {
  return new Promise(resolve => {
    let file, args;
    switch (spec.shell) {
      case "wsl":
        file = "wsl.exe"; args = ["bash", "-lc", cmd]; break;
      case "cmd":
        file = "cmd.exe"; args = ["/c", cmd]; break;
      case "ps7":
      case "pwsh":
        file = "pwsh.exe"; args = ["-NoLogo", "-NoProfile", "-Command", cmd]; break;
      default: // ps5 / powershell
        file = "powershell.exe"; args = ["-NoLogo", "-NoProfile", "-Command", cmd];
    }
    execFile(file, args, { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        cmd,
        code: err && typeof err.code === "number" ? err.code : (err ? 1 : 0),
        out: (stdout || "").trim(),
        err: (stderr || (err ? err.message : "")).trim()
      });
    });
  });
}

// Run all day0 steps in order. Stops at the first failure and reports which one.
ipcMain.handle("day0:run", async (_e, { spec }) => {
  const cmds = day0Commands(spec);
  if (!cmds.length) return { ran: false, ok: true, steps: [] };
  const steps = [];
  for (let i = 0; i < cmds.length; i++) {
    const r = await runDay0Step(spec, cmds[i]);
    steps.push({ index: i + 1, total: cmds.length, ...r });
    if (!r.ok) return { ran: true, ok: false, steps };
  }
  return { ran: true, ok: true, steps };
});

ipcMain.on("pty:start", (_e, { key, spec }) => ensurePty(key, spec));
ipcMain.handle("clip:read", () => clipboard.readText());
ipcMain.on("clip:write", (_e, text) => { if (text) clipboard.writeText(text); });
ipcMain.on("pty:input", (_e, { key, data }) => {
  const p = ptys.get(key);
  if (p) p.write(data);
});
ipcMain.on("pty:resize", (_e, { key, cols, rows }) => {
  const p = ptys.get(key);
  if (p) { try { p.resize(cols, rows); } catch (_) {} }
});
ipcMain.handle("pty:kill", (_e, { key }) => {
  const p = ptys.get(key);
  if (!p) return Promise.resolve(true);
  ptys.delete(key);                 // release the key immediately so onExit no-ops
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(true); } };
    try { p.onExit(finish); } catch (_) {}
    try { p.kill(); } catch (_) {}
    setTimeout(finish, 400);        // fallback: don't hang if exit never fires
  });
});

function createWindow() {
  const layout = loadLayout();
  win = new BrowserWindow({
    width: (layout.window && layout.window.width) || 1280,
    height: (layout.window && layout.window.height) || 800,
    title: (layout.window && layout.window.title || "TermNest") +
           (PROFILE !== "layout" && PROFILE !== "default" ? ` — ${PROFILE}` : ""),
    backgroundColor: "#1c2530",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "index.html"));

  // Watch layout.yaml so hand-edits (or the VS Code extension writing it) refresh
  // the app live. Debounced, and self-writes are suppressed via selfWriteUntil.
  try {
    let debounce = null;
    const watcher = fs.watch(USER_DIR, (evt, fn) => {
      if (fn !== "layout.yaml") return;
      if (Date.now() < selfWriteUntil) return;      // our own save — ignore
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (win && !win.isDestroyed()) win.webContents.send("layout:changed");
      }, 250);
    });
    win.on("closed", () => { try { watcher.close(); } catch (_) {} });
  } catch (_) { /* watching is best-effort */ }
}

// One window PER LAYOUT. The single-instance lock is scoped to this profile's
// user-data dir (set above from --layout), so `--layout ops` and `--layout dev`
// each get their own window, but re-launching the SAME layout focuses the
// existing one instead of spawning a rival that fights over the cache dir.
const gotLock = app.requestSingleInstanceLock({ profile: PROFILE });
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(createWindow);
}
app.on("window-all-closed", () => {
  for (const p of ptys.values()) { try { p.kill(); } catch (_) {} }
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
