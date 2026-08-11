// TermNest for VS Code — a sidebar tree of projects -> shells that launches
// VS Code integrated terminals with the right cwd and a pre-typed command,
// plus a read-only inventory of what every shell does.
//
// Reuses the same layout.yaml / layout.json schema as the desktop TermNest.

const vscode = require("vscode");
const fs = require("fs");
const os = require("os");
const path = require("path");
const yaml = require("./yaml-lite");
const panel = require("./panel");

// extension version, read from our own package.json at load time
let EXT_VERSION = "?";
try { EXT_VERSION = require("../package.json").version; } catch (_) {}

// Registered theme-color palette (must match contributes.colors in package.json).
// VS Code won't accept arbitrary per-item hex, so we snap each shell/project
// accent to the nearest palette entry and color the ICON with it.
const PALETTE = {
  "termnest.teal":   "#00BFA5",
  "termnest.green":  "#2FA85A",
  "termnest.blue":   "#378ADD",
  "termnest.purple": "#8A4FBE",
  "termnest.amber":  "#EF9F27",
  "termnest.coral":  "#D85A30",
  "termnest.pink":   "#D4537E",
  "termnest.gray":   "#8896a4"
};

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function nearestThemeColor(hex) {
  const c = hexToRgb(hex);
  if (!c) return "termnest.gray";
  let best = "termnest.gray", bestD = Infinity;
  for (const [id, phex] of Object.entries(PALETTE)) {
    const p = hexToRgb(phex);
    const d = (c[0]-p[0])**2 + (c[1]-p[1])**2 + (c[2]-p[2])**2;
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

// ---- locate & load the layout -------------------------------------------

function resolveLayoutPath() {
  const cfg = vscode.workspace.getConfiguration("termnest").get("layoutPath");
  if (cfg && fs.existsSync(cfg)) return cfg;

  const candidates = [
    path.join(os.homedir(), ".termnest", "layout.yaml"),
    path.join(os.homedir(), ".termnest", "layout.json"),
  ];
  const ws = vscode.workspace.workspaceFolders;
  if (ws && ws.length) {
    candidates.push(path.join(ws[0].uri.fsPath, "layout.yaml"));
    candidates.push(path.join(ws[0].uri.fsPath, "layout.json"));
  }
  return candidates.find(p => fs.existsSync(p)) || null;
}

function loadLayout() {
  const p = resolveLayoutPath();
  if (!p) return { projects: [], _path: null };
  try {
    const raw = fs.readFileSync(p, "utf8");
    const data = p.endsWith(".yaml") ? yaml.parse(raw) : JSON.parse(raw);
    // Accept either `tabs` or legacy `shells` as the per-project list; use
    // `.shells` internally but remember we prefer to WRITE `tabs`.
    for (const proj of (data.projects || [])) {
      if (proj.tabs && !proj.shells) { proj.shells = proj.tabs; }
      delete proj.tabs;
    }
    data._path = p;
    data._version = EXT_VERSION;
    return data;
  } catch (e) {
    vscode.window.showErrorMessage("TermNest: failed to parse " + p + " — " + e.message);
    return { projects: [], _path: p };
  }
}

function saveLayout(layout) {
  const p = layout._path;
  if (!p) {
    vscode.window.showWarningMessage("TermNest: no layout file to save to. Set termnest.layoutPath or create ~/.termnest/layout.yaml.");
    return false;
  }
  const clone = JSON.parse(JSON.stringify(layout));
  delete clone._path;
  delete clone._version;
  // Write the friendlier `tabs` key instead of `shells`.
  for (const proj of (clone.projects || [])) {
    if (proj.shells) { proj.tabs = proj.shells; delete proj.shells; }
  }
  try {
    const text = p.endsWith(".yaml") ? yaml.stringify(clone) : (JSON.stringify(clone, null, 2) + "\n");
    fs.writeFileSync(p, text, "utf8");
    return true;
  } catch (e) {
    vscode.window.showErrorMessage("TermNest: failed to save — " + e.message);
    return false;
  }
}

function slug(name) {
  return (name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
}

const SHELL_CHOICES = [
  { label: "PowerShell 5 (Windows)", value: "ps5" },
  { label: "PowerShell 7 (pwsh)", value: "ps7" },
  { label: "Command Prompt (cmd)", value: "cmd" },
  { label: "Ubuntu / WSL", value: "wsl" },
  { label: "Git Bash", value: "gitbash" },
  { label: "Custom (specify command + args)", value: "custom" }
];
const COLOR_CHOICES = [
  { label: "$(circle-filled) Teal",   value: "#00BFA5" },
  { label: "$(circle-filled) Green",  value: "#2FA85A" },
  { label: "$(circle-filled) Blue",   value: "#378ADD" },
  { label: "$(circle-filled) Purple", value: "#7F77DD" },
  { label: "$(circle-filled) Amber",  value: "#EF9F27" },
  { label: "$(circle-filled) Coral",  value: "#D85A30" },
  { label: "$(circle-filled) Pink",   value: "#D4537E" },
  { label: "$(circle-filled) Gray",   value: "#8896a4" }
];

// VS Code can't register theme colors at runtime, but users CAN recolor the 8
// registered ones through the native workbench.colorCustomizations setting.
// This command drops a ready-to-edit template into their user settings.json.
async function customizeColors() {
  const choice = await vscode.window.showInformationMessage(
    "TermNest uses 8 named icon colors. You can recolor them in settings.json under " +
    "workbench.colorCustomizations. Open settings.json with a template?",
    "Open settings.json", "Cancel");
  if (choice !== "Open settings.json") return;
  const cfg = vscode.workspace.getConfiguration();
  const cur = cfg.get("workbench.colorCustomizations") || {};
  const template = {
    "termnest.teal": "#00BFA5", "termnest.green": "#2FA85A",
    "termnest.blue": "#378ADD", "termnest.purple": "#8A4FBE",
    "termnest.amber": "#EF9F27", "termnest.coral": "#D85A30",
    "termnest.pink": "#D4537E", "termnest.gray": "#8896a4"
  };
  const merged = { ...template, ...cur };   // don't clobber the user's existing keys
  await cfg.update("workbench.colorCustomizations", merged, vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand("workbench.action.openSettingsJson");
  vscode.window.showInformationMessage(
    "Edit the termnest.* hex values under workbench.colorCustomizations, then save — the tree icons recolor live.");
}

// Switch this VS Code window to a different layout file. The desktop app opens
// a separate window per layout; VS Code already has workspaces, so instead we
// just repoint termnest.layoutPath and reload the views in place. Scope choice:
// Workspace = this project only; Global = everywhere.
async function switchLayout(provider, panel) {
  const dir = path.join(os.homedir(), ".termnest");
  let files = [];
  try {
    files = fs.readdirSync(dir).filter(f => /\.(ya?ml|json)$/i.test(f));
  } catch (_) {}
  if (!files.length) {
    vscode.window.showWarningMessage(`TermNest: no layout files found in ${dir}`);
    return;
  }
  const current = vscode.workspace.getConfiguration("termnest").get("layoutPath") || "";
  const items = files.map(f => {
    const full = path.join(dir, f);
    return {
      label: f.replace(/\.(ya?ml|json)$/i, ""),
      description: full === current ? "$(check) current" : "",
      detail: full,
      full
    };
  });
  items.push({ label: "$(add) New layout…", description: "create a new workspace layout", full: "__new__" });

  const pick = await vscode.window.showQuickPick(items, {
    title: "Switch TermNest layout", placeHolder: "pick a workspace layout"
  });
  if (!pick) return;

  let target = pick.full;
  if (target === "__new__") {
    const name = await vscode.window.showInputBox({
      title: "New layout", prompt: "Name (creates ~/.termnest/<name>.yaml)",
      validateInput: v => v && v.trim() ? null : "Enter a name"
    });
    if (!name) return;
    target = path.join(dir, name.trim().replace(/\.(ya?ml|json)$/i, "") + ".yaml");
    if (!fs.existsSync(target)) {
      // seed from the current default so it opens with something
      const src = path.join(dir, "layout.yaml");
      try {
        if (fs.existsSync(src)) fs.copyFileSync(src, target);
        else fs.writeFileSync(target, "projects: []\n", "utf8");
      } catch (e) {
        vscode.window.showErrorMessage("Could not create layout: " + e.message);
        return;
      }
    }
  }

  const scope = await vscode.window.showQuickPick(
    [{ label: "This workspace only", value: vscode.ConfigurationTarget.Workspace },
     { label: "All windows (global)", value: vscode.ConfigurationTarget.Global }],
    { title: "Apply layout to…" });
  if (!scope) return;

  await vscode.workspace.getConfiguration("termnest").update("layoutPath", target, scope.value);
  provider.refresh();          // re-reads layoutPath via loadLayout()
  panel.refresh(provider);
  vscode.window.showInformationMessage(`TermNest: switched to ${path.basename(target)}`);
}

async function pickColor(title, current) {
  const items = COLOR_CHOICES.map(c => ({
    label: `$(circle-filled) ${c.label}`,
    description: c.value + (c.value === current ? "  (current)" : ""),
    value: c.value,
    picked: c.value === current
  }));
  items.push({
    label: "$(edit) Custom hex…",
    description: "any color — the tree icon snaps to the nearest of the 8 above",
    value: "__custom__"
  });
  const sel = await vscode.window.showQuickPick(items, {
    title, placeHolder: current || "pick an accent color", matchOnDescription: true
  });
  if (!sel) return undefined;
  if (sel.value === "__custom__") {
    const hex = await vscode.window.showInputBox({ title: "Custom accent color", value: current || "#00BFA5",
      prompt: "6-digit hex. In VS Code the tree icon shows the nearest registered color; the exact hex is used by the desktop app.",
      validateInput: v => /^#?[0-9a-fA-F]{6}$/.test(v) ? null : "Enter a 6-digit hex like #00BFA5" });
    if (!hex) return undefined;
    return hex[0] === "#" ? hex : "#" + hex;
  }
  return sel.value;
}

async function addProject(provider) {
  const name = await vscode.window.showInputBox({ title: "New project", prompt: "Project name" });
  if (!name || !name.trim()) return;
  const desc = await vscode.window.showInputBox({ title: "New project", prompt: "What is this project? (optional, shown on hover)" });
  const dir = await vscode.window.showInputBox({ title: "New project", prompt: "Project folder — optional (tabs inherit it; relative cwds resolve under it)", placeHolder: "C:\\Users\\you\\dev\\thing  or  ~/thing" });
  const color = await pickColor("Project accent color", "#7D3C98") || "#7D3C98";
  const layout = provider.layout;
  let id = slug(name);
  while ((layout.projects || []).some(p => p.id === id)) id += "-2";
  if (!layout.projects) layout.projects = [];
  const proj = { id, name: name.trim(), color, shells: [] };
  if (dir && dir.trim()) proj.dir = dir.trim();
  if (desc && desc.trim()) proj.desc = desc.trim();
  layout.projects.push(proj);
  if (saveLayout(layout)) provider.refresh();
}

async function addShell(provider, item) {
  const proj = item && item._project;
  if (!proj) { vscode.window.showWarningMessage("TermNest: right-click a project to add a shell to it."); return; }
  const name = await vscode.window.showInputBox({ title: `Add shell to ${proj.name}`, prompt: "Tab name" });
  if (!name || !name.trim()) return;
  const shellPick = await vscode.window.showQuickPick(SHELL_CHOICES, { title: "Shell type" });
  if (!shellPick) return;
  let customCmd, shellArgs;
  if (shellPick.value === "custom") {
    customCmd = await vscode.window.showInputBox({ title: "Custom shell", prompt: "Executable (full path or on PATH)", placeHolder: "wsl.exe   or   a full exe path" });
    if (!customCmd || !customCmd.trim()) return;
  }
  // args apply to any shell type (e.g. ps7 -NoProfile, wsl -d Debian)
  shellArgs = await vscode.window.showInputBox({ title: "Shell arguments", prompt: "Arguments — optional", placeHolder: "-NoProfile    or    -d Debian    or    --login -i" });
  const cwd = await vscode.window.showInputBox({ title: `Add shell to ${proj.name}`, prompt: "Folder (cwd) — optional (blank inherits project folder)", placeHolder: "C:\\Users\\you\\dev\\thing  or  ~/thing" });
  const hint = await vscode.window.showInputBox({ title: "Add shell", prompt: "Command to pre-type — optional" });
  const desc = await vscode.window.showInputBox({ title: "Add shell", prompt: "What does this tab do? — optional" });
  const color = await pickColor("Shell accent color", proj.color) || proj.color;

  let id = slug(name);
  while ((proj.shells || []).some(s => s.id === id)) id += "-2";
  const spec = { id, name: name.trim(), shell: shellPick.value, color };
  if (customCmd) spec.command = customCmd.trim();
  if (shellArgs && shellArgs.trim()) spec.args = shellArgs.trim();
  if (cwd && cwd.trim()) spec.cwd = cwd.trim();
  if (hint && hint.trim()) spec.hint = hint.trim();
  if (desc && desc.trim()) spec.desc = desc.trim();
  if (!proj.shells) proj.shells = [];
  proj.shells.push(spec);
  if (saveLayout(provider.layout)) provider.refresh();
}

async function editShell(provider, item) {
  const proj = item && item._project;
  const s = item && item._shell;
  if (!proj || !s) return;
  const name = await vscode.window.showInputBox({ title: "Edit shell", prompt: "Tab name", value: s.name });
  if (name === undefined) return;
  const shellPick = await vscode.window.showQuickPick(
    SHELL_CHOICES.map(c => ({ ...c, picked: c.value === (s.shell || "powershell") })),
    { title: "Shell type" });
  if (!shellPick) return;
  let customCmd = s.command, customArgs = s.args;
  if (shellPick.value === "custom") {
    customCmd = await vscode.window.showInputBox({ title: "Custom shell", prompt: "Executable (full path or on PATH)", value: s.command || "" });
    if (!customCmd || !customCmd.trim()) return;
    customArgs = await vscode.window.showInputBox({ title: "Custom shell", prompt: "Arguments — optional", value: s.args || "" });
  }
  const cwd = await vscode.window.showInputBox({ title: "Edit shell", prompt: "Folder (cwd) — optional", value: s.cwd || "" });
  const hint = await vscode.window.showInputBox({ title: "Edit shell", prompt: "Command to pre-type — optional", value: s.hint || "" });
  const desc = await vscode.window.showInputBox({ title: "Edit shell", prompt: "What does this tab do? — optional", value: s.desc || "" });
  const color = await pickColor("Shell accent color", s.color || proj.color) || (s.color || proj.color);

  s.name = (name.trim() || s.name);
  s.shell = shellPick.value;
  s.color = color;
  if (shellPick.value === "custom") {
    if (customCmd && customCmd.trim()) s.command = customCmd.trim(); else delete s.command;
    if (customArgs && customArgs.trim()) s.args = customArgs.trim(); else delete s.args;
  } else { delete s.command; delete s.args; }
  if (cwd && cwd.trim()) s.cwd = cwd.trim(); else delete s.cwd;
  if (hint && hint.trim()) s.hint = hint.trim(); else delete s.hint;
  if (desc && desc.trim()) s.desc = desc.trim(); else delete s.desc;
  if (saveLayout(provider.layout)) provider.refresh();
}

async function deleteItem(provider, item) {
  if (!item) return;
  const layout = provider.layout;
  if (item.contextValue === "project") {
    const ok = await vscode.window.showWarningMessage(
      `Delete project "${item._project.name}" and all its shells?`, { modal: true }, "Delete");
    if (ok !== "Delete") return;
    layout.projects = (layout.projects || []).filter(p => p.id !== item._project.id);
  } else if (item.contextValue === "shell") {
    const ok = await vscode.window.showWarningMessage(
      `Delete shell "${item._shell.name}"?`, { modal: true }, "Delete");
    if (ok !== "Delete") return;
    item._project.shells = (item._project.shells || []).filter(s => s.id !== item._shell.id);
  }
  if (saveLayout(layout)) provider.refresh();
}

// ---- tree-item action commands (reuse the panel move logic) --------------

function treeMoveProject(provider, item, dir) {
  if (!item || !item._project) return;
  handlePanelMessage({ type: "move-project", pid: item._project.id, dir }, provider);
}
function treeMoveTab(provider, item, dir) {
  if (!item || !item._project || !item._shell) return;
  handlePanelMessage({ type: "move-tab", pid: item._project.id, sid: item._shell.id, dir }, provider);
}
function treeMoveTabPick(provider, item) {
  if (!item || !item._project || !item._shell) return;
  handlePanelMessage({ type: "move-tab-pick", pid: item._project.id, sid: item._shell.id }, provider);
}
function treeRun(item) {
  if (!item || !item._project || !item._shell) return;
  openShell({ project: item._project, shell: item._shell });
}

// ---- webview panel bridge ------------------------------------------------

function openPanel(context, provider) {
  provider.layout._version = EXT_VERSION;
  panel.open(context, provider, (m, pnl) => handlePanelMessage(m, provider));
}

async function showAbout() {
  const pick = await vscode.window.showInformationMessage(
    `TermNest v${EXT_VERSION} — project terminal inventory & launcher.`,
    "Open Board", "Show Inventory");
  if (pick === "Open Board") vscode.commands.executeCommand("termnest.openPanel");
  if (pick === "Show Inventory") vscode.commands.executeCommand("termnest.inventory");
}

// Classify a status command's output into a badge colour. Deliberately loose —
// it matches common words from cloud CLIs and service tools.
function classifyStatus(text) {
  const t = (text || "").toLowerCase();
  if (/\b(running|active|up|ok|healthy|connected|available)\b/.test(t)) return "ok";
  if (/\b(stopped|stopping|pending|down|inactive|failed|error|denied)\b/.test(t)) return "warn";
  return "";
}

// Run every project's `status: true` button and push the result to the webview.
// Uses exec (not a terminal) so the output can be captured and shown as a badge.
function runStatusChecks(provider) {
  const { exec } = require("child_process");
  const layout = provider.layout;
  for (const p of (layout.projects || [])) {
    const btn = (p.buttons || []).find(b => b.status === true || b.status === "true");
    if (!btn || !btn.command) { panel.postStatus(p.id, "—", ""); continue; }
    // don't run a command that still has unfilled placeholders
    if (/\b[A-Z][A-Z0-9_]{3,}\b/.test(btn.command)) {
      const looksPlaceholder = /(INSTANCE_ID|_IID|_EIP|_SG|_KEY|YOUR_|CHANGEME)/.test(btn.command);
      if (looksPlaceholder) { panel.postStatus(p.id, "not configured", "warn"); continue; }
    }
    panel.postStatus(p.id, "…", "");
    // WSL commands need to run through wsl.exe; everything else via the shell.
    const cmd = (btn.shell === "wsl" && process.platform === "win32")
      ? `wsl.exe -- ${btn.command}` : btn.command;
    exec(cmd, { timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
      const out = (stdout || stderr || "").trim();
      if (err && !out) { panel.postStatus(p.id, "error", "warn"); return; }
      const short = out.split("\n")[0].slice(0, 40) || "(no output)";
      panel.postStatus(p.id, short, classifyStatus(short));
    });
  }
}

function handlePanelMessage(m, provider) {
  const layout = provider.layout;
  const findProj = (pid) => (layout.projects || []).find(p => p.id === pid);
  switch (m.type) {
    case "refresh":
      provider.refresh(); panel.refresh(provider); return;
    case "run-button": {
      // Fire a project's quick-action button into a terminal, the same way the
      // desktop app does — visible output, not a silent background run.
      const p = findProj(m.pid);
      const b = p && Array.isArray(p.buttons) && p.buttons[m.bi];
      if (!b || !b.command) return;
      const name = `${p.name}: ${b.label || "button"}`;
      const opts = { name };
      const sp = shellPathFor(b.shell || "ps7", b);
      if (sp) opts.shellPath = sp;
      if (p.dir) opts.cwd = resolveCwd(p.dir, b.shell);
      const term = vscode.window.createTerminal(opts);
      term.show(true);
      term.sendText(b.command, true);
      return;
    }
    case "refresh-status": {
      runStatusChecks(provider);
      return;
    }
    case "inventory":
      showInventory(provider); return;
    case "edit-yaml":
      editLayout(provider); return;
    case "open": {
      const p = findProj(m.pid); const s = p && (p.shells||[]).find(x=>x.id===m.sid);
      if (p && s) openShell({ project: p, shell: s });
      return;
    }
    case "get": {
      // send the entity back to the webview to populate the edit form
      const p = findProj(m.pid);
      if (m.kind === "project" && p) panel.postEdit("project", p);
      if (m.kind === "shell" && p) {
        const s = (p.shells||[]).find(x=>x.id===m.sid);
        if (s) panel.postEdit("shell", { ...s, _pid: p.id });
      }
      return;
    }
    case "del": {
      const p = findProj(m.pid);
      if (m.kind === "project" && p) {
        layout.projects = layout.projects.filter(x => x.id !== p.id);
      } else if (m.kind === "shell" && p) {
        p.shells = (p.shells||[]).filter(x => x.id !== m.sid);
      }
      if (saveLayout(layout)) { provider.refresh(); panel.refresh(provider); }
      return;
    }
    case "save": {
      applyPanelSave(layout, m.payload);
      if (saveLayout(layout)) { provider.refresh(); panel.refresh(provider); }
      return;
    }
    case "move-project": {
      // m.pid + m.dir ('up'|'down')  OR  m.pid + m.toIndex
      const arr = layout.projects || [];
      const i = arr.findIndex(p => p.id === m.pid);
      if (i < 0) return;
      let j = (m.toIndex != null) ? m.toIndex : (m.dir === "up" ? i - 1 : i + 1);
      j = Math.max(0, Math.min(arr.length - 1, j));
      if (j === i) return;
      const [it] = arr.splice(i, 1);
      arr.splice(j, 0, it);
      if (saveLayout(layout)) { provider.refresh(); panel.refresh(provider); }
      return;
    }
    case "move-tab": {
      // within a project: m.pid + m.sid + m.dir/m.toIndex
      // across projects:  m.pid + m.sid + m.toPid (+ optional m.toIndex)
      const from = findProj(m.pid);
      if (!from || !from.shells) return;
      const i = from.shells.findIndex(s => s.id === m.sid);
      if (i < 0) return;
      if (m.toPid && m.toPid !== m.pid) {
        const to = findProj(m.toPid);
        if (!to) return;
        if (!to.shells) to.shells = [];
        // ensure unique id in destination
        let it = from.shells.splice(i, 1)[0];
        let id = it.id;
        while (to.shells.some(s => s.id === id)) id += "-2";
        it = { ...it, id };
        const at = (m.toIndex != null) ? Math.max(0, Math.min(to.shells.length, m.toIndex)) : to.shells.length;
        to.shells.splice(at, 0, it);
      } else {
        let j = (m.toIndex != null) ? m.toIndex : (m.dir === "up" ? i - 1 : i + 1);
        j = Math.max(0, Math.min(from.shells.length - 1, j));
        if (j === i) return;
        const [it] = from.shells.splice(i, 1);
        from.shells.splice(j, 0, it);
      }
      if (saveLayout(layout)) { provider.refresh(); panel.refresh(provider); }
      return;
    }
    case "move-tab-pick": {
      // open a picker of other projects to move this tab to
      const from = findProj(m.pid);
      const s = from && (from.shells||[]).find(x => x.id === m.sid);
      if (!from || !s) return;
      const others = (layout.projects||[]).filter(p => p.id !== from.id)
        .map(p => ({ label: p.name, id: p.id }));
      if (!others.length) { vscode.window.showInformationMessage("No other project to move to."); return; }
      vscode.window.showQuickPick(others, { title: `Move "${s.name}" to which project?` }).then(pick => {
        if (!pick) return;
        handlePanelMessage({ type: "move-tab", pid: m.pid, sid: m.sid, toPid: pick.id }, provider);
      });
      return;
    }
  }
}

function applyPanelSave(layout, payload) {
  const norm = (c) => (c && /^#?[0-9a-fA-F]{6}$/.test(c)) ? (c[0]==="#"?c:"#"+c) : undefined;
  if (payload.kind === "project") {
    const orig = payload.orig || {};
    if (orig.id) {
      const p = (layout.projects||[]).find(x => x.id === orig.id);
      if (!p) return;
      p.name = payload.name; p.color = norm(payload.color) || p.color;
      if (payload.desc) p.desc = payload.desc; else delete p.desc;
    } else {
      let id = slug(payload.name);
      while ((layout.projects||[]).some(p => p.id === id)) id += "-2";
      if (!layout.projects) layout.projects = [];
      const proj = { id, name: payload.name, color: norm(payload.color) || "#7D3C98", shells: [] };
      if (payload.desc) proj.desc = payload.desc;
      layout.projects.push(proj);
    }
  } else {
    // shell — orig carries _pid (edit) or we get pid from the add-form context
    const orig = payload.orig || {};
    const pid = orig._pid || orig.pid;
    const p = (layout.projects||[]).find(x => x.id === pid);
    if (!p) return;
    if (!p.shells) p.shells = [];
    let s = orig.id ? p.shells.find(x => x.id === orig.id) : null;
    if (!s) {
      let id = slug(payload.name);
      while (p.shells.some(x => x.id === id)) id += "-2";
      s = { id };
      p.shells.push(s);
    }
    s.name = payload.name;
    s.shell = payload.shell || "powershell";
    s.color = norm(payload.color) || p.color;
    if (payload.cwd) s.cwd = payload.cwd; else delete s.cwd;
    if (payload.hint) s.hint = payload.hint; else delete s.hint;
    if (payload.desc) s.desc = payload.desc; else delete s.desc;
  }
}

// map our shell keys to a VS Code shellPath (best-effort; undefined = default)
function shellPathFor(shell, spec) {
  switch (shell) {
    case "ps7":
    case "pwsh": return "pwsh.exe";
    case "ps5":
    case "powershell": return process.platform === "win32" ? "powershell.exe" : undefined;
    case "cmd": return process.platform === "win32" ? "cmd.exe" : undefined;
    case "wsl": return process.platform === "win32" ? "wsl.exe" : undefined;
    case "gitbash": {
      // common install locations; fall back to bash on PATH
      const fs = require("fs");
      const cands = [
        "C:\\Program Files\\Git\\bin\\bash.exe",
        "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
        (process.env.LOCALAPPDATA || "") + "\\Programs\\Git\\bin\\bash.exe"
      ];
      for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch (_) {} }
      return "bash.exe";
    }
    case "custom": return (spec && spec.command) ? spec.command : undefined;
    default: return undefined;
  }
}
// is this any PowerShell variant?
function isPwsh(shell) { return shell === "ps5" || shell === "ps7" || shell === "powershell" || shell === "pwsh"; }

// tilde-expand and normalize a cwd; return undefined if not usable
function resolveCwd(cwd, shell) {
  if (!cwd) return undefined;
  if (cwd === "~") return os.homedir();
  if (cwd.startsWith("~/")) return path.join(os.homedir(), cwd.slice(2));
  // WSL paths are Linux-side; VS Code's cwd option expects a host path, so for
  // wsl we skip cwd and let the shell's own default apply (the pre-typed
  // command can cd if needed).
  if (shell === "wsl" && /^\//.test(cwd)) return undefined;
  return cwd;
}

// ---- tree data provider --------------------------------------------------

class TermNestProvider {
  constructor() {
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    this.layout = loadLayout();
  }
  refresh() {
    this.layout = loadLayout();
    this._onDidChangeTreeData.fire();
  }
  getTreeItem(el) { return el; }
  getChildren(el) {
    if (!el) {
      // root: projects
      return (this.layout.projects || []).map(p => {
        const item = new vscode.TreeItem(p.name || p.id, vscode.TreeItemCollapsibleState.Expanded);
        item.contextValue = "project";
        item.description = p.desc ? "ⓘ" : "";   // just a hint that there's info; full text on hover
        item.tooltip = p.desc ? `${p.name} — ${p.desc}` : (p.name || p.id);
        item.iconPath = new vscode.ThemeIcon("folder", new vscode.ThemeColor(nearestThemeColor(p.color)));
        item._project = p;
        return item;
      });
    }
    if (el.contextValue === "project") {
      const p = el._project;
      return (p.shells || []).map(s => {
        const item = new vscode.TreeItem(s.name || s.id, vscode.TreeItemCollapsibleState.None);
        item.contextValue = "shell";
        item.description = (s.desc || s.hint || s.command) ? "ⓘ" : "";
        item.tooltip = buildShellTooltip(p, s);
        const accent = s.color || p.color;
        item.iconPath = new vscode.ThemeIcon("terminal", new vscode.ThemeColor(nearestThemeColor(accent)));
        item._project = p;
        item._shell = s;
        item.command = {
          command: "termnest.openShell",
          title: "Open Shell",
          arguments: [{ project: p, shell: s }]
        };
        return item;
      });
    }
    return [];
  }
}

function buildShellTooltip(p, s) {
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${s.name}**  \n`);
  if (s.desc) md.appendMarkdown(`${s.desc}\n\n`);
  md.appendMarkdown(`- shell: \`${s.shell || "powershell"}\`\n`);
  if (s.cwd) md.appendMarkdown(`- cwd: \`${s.cwd}\`\n`);
  const cmd = s.hint || s.command;
  if (cmd) md.appendMarkdown(`- command: \`${cmd}\`\n`);
  md.appendMarkdown(`\n_project: ${p.name}_`);
  return md;
}

// ---- terminal launch -----------------------------------------------------

// track live terminals by "pid/sid" so repeated clicks reveal the existing one
// instead of piling up duplicates (Alt/force still makes a fresh one).
const openTerms = new Map();

function openShell({ project, shell, forceNew }) {
  const key = `${project.id}/${shell.id}`;
  if (!forceNew) {
    const existing = openTerms.get(key);
    if (existing) {
      // still alive? VS Code marks closed terminals with exitStatus set
      if (existing.exitStatus === undefined) { existing.show(); return; }
      openTerms.delete(key);
    }
  }
  const name = `${project.name}: ${shell.name}`;
  const opts = { name };
  const sp = shellPathFor(shell.shell, shell);
  if (sp) opts.shellPath = sp;
  // user args, accepted as array or space-separated string, on ANY shell type
  let userArgs = shell.args || [];
  if (typeof userArgs === "string") userArgs = userArgs.trim() ? userArgs.trim().split(/\s+/) : [];
  // a tab with no cwd inherits the project's `dir` (blank-fill only; set cwds
  // are left exactly as written)
  // Combine project.dir with shell.cwd: blank -> project dir; relative ->
  // under it; absolute -> as-is. Lets a project set its folder once.
  let effCwd = shell.cwd || "";
  if (project.dir) {
    if (!effCwd) effCwd = project.dir;
    else if (!/^([a-zA-Z]:[\\/]|[\\/]|~)/.test(effCwd)) {
      const sep = project.dir.includes("/") && !project.dir.includes("\\") ? "/" : "\\";
      effCwd = project.dir.replace(/[\\/]+$/, "") + sep + effCwd.replace(/^[\\/]+/, "");
    }
  }
  const cwd = resolveCwd(effCwd, shell.shell);
  if (cwd) opts.cwd = cwd;
  opts.iconPath = new vscode.ThemeIcon("terminal", new vscode.ThemeColor(nearestThemeColor(shell.color || project.color)));
  opts.color = new vscode.ThemeColor(nearestThemeColor(shell.color || project.color));

  // Inject the tab-name prompt tag via STARTUP ARGS so it runs before the first
  // prompt draws and never shows as a typed command. PowerShell supports this
  // cleanly with -NoExit -Command. For WSL we DON'T stack an extra bash (that
  // showed up as a nested child terminal); we tag the prompt with a single
  // sent line instead, which is one visible line but no extra shell layer.
  const tag = `${project.name}/${shell.name}`.replace(/"/g, "");
  let wslTagLine = null;
  if (isPwsh(shell.shell)) {
    // one -Command that (1) tags the prompt and (2) turns on PSReadLine syntax
    // colors so what you TYPE is highlighted (command=green, -params=amber,
    // strings=teal, etc.). Note: PSReadLine colors live typing only — a
    // pre-typed command stays plain until you edit it.
    const init = [
      `function prompt { "[${tag}] $($executionContext.SessionState.Path.CurrentLocation)> " };`,
      `if (Get-Module -ListAvailable PSReadLine) { Import-Module PSReadLine;`,
      `Set-PSReadLineOption -Colors @{`,
      `Command='#1E7B34'; Parameter='#9A6700'; String='#0E7490'; Number='#8A2BE2';`,
      `Operator='#C0392B'; Variable='#1A4E99'; Type='#7A3E9D'; Comment='#6B7280';`,
      `Keyword='#B7410E'; Member='#155E75'; Default='#2A2A2A' } }`
    ].join(" ");
    // user args go before -Command (which consumes everything after it)
    opts.shellArgs = ["-NoExit", ...userArgs, "-Command", init];
  } else if (shell.shell === "gitbash") {
    opts.shellArgs = userArgs.length ? userArgs : ["--login", "-i"];
  } else if (shell.shell === "custom") {
    opts.shellArgs = userArgs;
  } else if (shell.shell === "wsl") {
    // wsl extra args (e.g. -d Debian) prepend; prompt tag sent after launch
    if (userArgs.length) opts.shellArgs = userArgs;
    wslTagLine = `PS1="[${tag}] $PS1"`;
  } else if (userArgs.length) {
    opts.shellArgs = userArgs;
  }

  const term = vscode.window.createTerminal(opts);
  openTerms.set(key, term);
  term.show();

  if (wslTagLine) {
    setTimeout(() => { try { term.sendText(wslTagLine, true); } catch (_) {} }, 400);
  }

  // pre-type the command WITHOUT running it (matches desktop TermNest's "hint"
  // behavior) unless prefill is explicitly false. sendText(cmd, false) leaves it
  // at the prompt so the user reviews and hits Enter.
  const cmd = shell.hint || shell.command;
  if (cmd && shell.prefill !== false) {
    setTimeout(() => { try { term.sendText(cmd, false); } catch (_) {} }, 700);
  }
}

function openAll(item) {
  const p = item && item._project;
  if (!p) return;
  (p.shells || []).forEach((s, i) => setTimeout(() => openShell({ project: p, shell: s }), i * 300));
}

// ---- inventory -----------------------------------------------------------

function buildInventory(layout) {
  const rows = [];
  for (const p of (layout.projects || []))
    for (const s of (p.shells || []))
      rows.push({
        project: p.name || p.id || "",
        tab: s.name || s.id || "",
        shell: s.shell || "powershell",
        cwd: s.cwd || "",
        command: s.hint || s.command || "",
        notes: s.desc || ""
      });
  const cols = ["project", "tab", "shell", "cwd", "command", "notes"];
  const head = { project: "PROJECT", tab: "TAB", shell: "SHELL", cwd: "CWD", command: "COMMAND", notes: "NOTES" };
  const w = {};
  for (const c of cols) w[c] = head[c].length;
  for (const r of rows) for (const c of cols) w[c] = Math.max(w[c], String(r[c]).length);
  const line = r => cols.map(c => String(r[c]).padEnd(w[c])).join("  ").replace(/\s+$/, "");
  return [
    "# TermNest inventory — " + new Date().toISOString().slice(0, 19).replace("T", " "),
    "",
    line(head),
    cols.map(c => "-".repeat(w[c])).join("  "),
    ...rows.map(line)
  ].join("\n") + "\n";
}

async function showInventory(provider) {
  const text = buildInventory(provider.layout);
  const doc = await vscode.workspace.openTextDocument({ content: text, language: "plaintext" });
  await vscode.window.showTextDocument(doc, { preview: false });
}

async function editLayout(provider) {
  const p = provider.layout._path;
  if (!p) {
    vscode.window.showWarningMessage(
      "TermNest: no layout file found. Create ~/.termnest/layout.yaml or a layout.yaml in your workspace, or set termnest.layoutPath."
    );
    return;
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p));
  await vscode.window.showTextDocument(doc);
}

// ---- activate ------------------------------------------------------------

function activate(context) {
  const provider = new TermNestProvider();

  // drop terminals from our map when the user closes them
  context.subscriptions.push(vscode.window.onDidCloseTerminal((t) => {
    for (const [k, v] of openTerms) if (v === t) openTerms.delete(k);
  }));
  const view = vscode.window.createTreeView("termnestTree", { treeDataProvider: provider, showCollapseAll: true });
  context.subscriptions.push(view);

  context.subscriptions.push(
    vscode.commands.registerCommand("termnest.refresh", () => { provider.refresh(); panel.refresh(provider); }),
    vscode.commands.registerCommand("termnest.openShell", (arg) => openShell(arg)),
    vscode.commands.registerCommand("termnest.openAll", (item) => openAll(item)),
    vscode.commands.registerCommand("termnest.inventory", () => showInventory(provider)),
    vscode.commands.registerCommand("termnest.editLayout", () => editLayout(provider)),
    vscode.commands.registerCommand("termnest.addProject", () => addProject(provider)),
    vscode.commands.registerCommand("termnest.addShell", (item) => addShell(provider, item)),
    vscode.commands.registerCommand("termnest.editShell", (item) => editShell(provider, item)),
    vscode.commands.registerCommand("termnest.deleteItem", (item) => deleteItem(provider, item)),
    vscode.commands.registerCommand("termnest.openPanel", () => openPanel(context, provider)),
    vscode.commands.registerCommand("termnest.about", () => showAbout()),
    vscode.commands.registerCommand("termnest.customizeColors", () => customizeColors()),
    vscode.commands.registerCommand("termnest.switchLayout", () => switchLayout(provider, panel)),
    vscode.commands.registerCommand("termnest.run", (item) => treeRun(item)),
    vscode.commands.registerCommand("termnest.projUp", (item) => treeMoveProject(provider, item, "up")),
    vscode.commands.registerCommand("termnest.projDown", (item) => treeMoveProject(provider, item, "down")),
    vscode.commands.registerCommand("termnest.tabUp", (item) => treeMoveTab(provider, item, "up")),
    vscode.commands.registerCommand("termnest.tabDown", (item) => treeMoveTab(provider, item, "down")),
    vscode.commands.registerCommand("termnest.tabMove", (item) => treeMoveTabPick(provider, item))
  );

  // auto-refresh when the layout file changes on disk. VS Code's own watcher is
  // far more reliable on Windows than fs.watch (which misses editor write-rename
  // saves). Refresh BOTH the tree and the board.
  const lp = provider.layout._path;
  if (lp) {
    const watcher = vscode.workspace.createFileSystemWatcher(lp);
    const onChange = () => { provider.refresh(); panel.refresh(provider); };
    watcher.onDidChange(onChange);
    watcher.onDidCreate(onChange);
    context.subscriptions.push(watcher);
  }

  // Optionally open the colored Board on startup, so the user lands in the rich
  // view instead of the plain tree (whose inline-rename is fiddly). On by
  // default; turn off with "termnest.openBoardOnStartup": false.
  const cfg = vscode.workspace.getConfiguration("termnest");
  if (cfg.get("openBoardOnStartup", true)) {
    // defer so the window finishes restoring first, then focus the Board
    setTimeout(() => {
      try { vscode.commands.executeCommand("termnest.openPanel"); } catch (_) {}
    }, 600);
  }
}

function deactivate() {}

module.exports = { activate, deactivate };
