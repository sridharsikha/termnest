# TermNest

A terminal with **two-level tabs**: a top row of **projects**, and beneath the
selected project, a row of its **shell** tabs. Each shell hosts a real terminal
(PowerShell, WSL, ssh, …). Built because Windows Terminal only has a single flat
tab row — no nested / project→shells grouping.

Electron + [xterm.js](https://xtermjs.org) + [node-pty](https://github.com/microsoft/node-pty).
Same stack as Hyper; small enough to read in one sitting.

```
┌ TessAuth ─ RAVPN ─ personal ─────────────────┐   ← level 1: projects
│  attest  auth  store  relay                   │   ← level 2: shells (of TessAuth)
│ ┌───────────────────────────────────────────┐ │
│ │ PS C:\Users\sridh\dev\tessauth-work\...>   │ │   ← live terminal
│ └───────────────────────────────────────────┘ │
└───────────────────────────────────────────────┘
```

## Quick start

```powershell
git clone https://github.com/sridharsikha/termnest.git
cd termnest
npm install
npm start
```

Uses [`@homebridge/node-pty-prebuilt-multiarch`](https://www.npmjs.com/package/@homebridge/node-pty-prebuilt-multiarch),
a pty that ships **precompiled binaries** — no C++ compiler, no Visual Studio.
Electron is pinned to **19.1.9** and a committed `.npmrc` tells npm to fetch the
pty binary built for *Electron's* ABI (not system Node's) — which is what makes
it load at runtime. `npm install && npm start` and you're running.

> If you bump Electron later, update **both** the `electron` version in
> `package.json` **and** `target=` in `.npmrc` to a version that has a matching
> prebuild (see the package's GitHub releases), or `npm install` will fetch a
> mismatched binary.

## Configure your shells — `layout.json`

Everything is data. No code change to add a project or shell.

```jsonc
{
  "projects": [
    {
      "id": "ravpn", "name": "RAVPN", "color": "#2F7D4A",
      "shells": [
        { "id":"sites", "name":"sites", "shell":"powershell",
          "cwd":"C:\\Users\\sridh\\dev\\ravpn\\ravpn-site-build",
          "color":"#2F7D4A", "hint":".\\start_sites.ps1" },
        { "id":"wsl", "name":"wsl-netadmin", "shell":"wsl", "cwd":"~", "color":"#2F7D4A" },
        { "id":"aws", "name":"aws-vm", "shell":"wsl", "cwd":"~/ravpn-tf",
          "color":"#4285F4", "hint":"ssh -i ravpn-key.pem ubuntu@203.0.113.10" }
      ]
    }
  ]
}
```

| field   | meaning |
|---------|---------|
| `shell` | `powershell` · `pwsh` · `cmd` · `wsl` · `custom` |
| `cwd`   | folder the shell opens in (Windows path, or `~`/`~/dir` for WSL) |
| `color` | accent shown on the shell tab |
| `hint`  | the command you usually run here — **pre-typed at the prompt** (no newline) so you just hit Enter. Set `"prefill": false` to disable. Also shown in a bar with a **copy** button. |
| `command`, `args` | only for `"shell":"custom"` |

**Open-in-folder only.** TermNest cd's into `cwd` and stops. The `hint` is a
reminder with a copy button — it never executes. (Deliberate: you decide when to
fire a deploy.) If you later want auto-run, it's a two-line change in
`src/main.js` (`ensurePty` → write `spec.command + "\r"` after spawn).

## How it works

- **`src/main.js`** — Electron main. Spawns one `node-pty` per shell *lazily* on
  first open, sets the pty `cwd`, streams data to the renderer over IPC. Kills
  all ptys on quit.
- **`src/preload.js`** — the only IPC surface exposed to the page
  (`contextIsolation` on, `nodeIntegration` off).
- **`src/renderer.js`** — builds the two tab rows, makes an xterm per shell on
  demand, keeps one visible at a time, fits on resize.
- **`layout.json`** — your projects/shells.

Lazy spawn means a shell process doesn't start until you click its tab the first
time; after that it stays alive in the background when you switch away.

## Your layout is safe across updates

Your projects/shells/theme/font live in **`%USERPROFILE%\.termnest\layout.json`**
(outside the build), so re-extracting a new version **never** overwrites them. The
bundled `layout.json` in the build is just a one-time seed used on first run.

- **⚙ layout.json** in the top bar opens *your* file (`~/.termnest/layout.json`).
- To reset to the shipped default: delete `~/.termnest\layout.json` and relaunch.

### Updating TermNest (safe)
```powershell
cd C:\Users\sridh\dev
Remove-Item -Recurse -Force termnest -ErrorAction SilentlyContinue
tar -xzf $env:USERPROFILE\Downloads\termnest-vX.Y.Z.tgz
cd termnest
npm install
npm start
```
Your `~/.termnest\layout.json` is untouched — tabs persist.

## Copy & paste

Pastes are wrapped in bracketed-paste markers, so ble.sh / zsh highlighters / vim
insert pasted text literally (no per-char syntax processing, no mangled multi-line
pastes). This is what makes ble.sh usable in TermNest.


- **Paste:** `Ctrl+V`, `Ctrl+Shift+V`, or **right-click** in a terminal.
- **Copy:** select text (auto-copies), or `Ctrl+Shift+C`. Plain `Ctrl+C` stays
  SIGINT unless text is selected.

## Font & size

Top-bar controls (next to the theme picker): a **font dropdown** (Cascadia Code,
Consolas, JetBrains Mono, Fira Code, …) and a **−/+ size** stepper. Both apply to
all terminals live and persist to `layout.json`:
```jsonc
"font": { "family": "'Cascadia Code', Consolas, monospace", "size": 13 }
```
Fonts must be installed on Windows to render; missing ones fall back to Consolas.

## Rename, delete, and syntax coloring

- **Rename** a project or shell: **double-click** its tab label.
- **Delete**: hover the tab and click the **×** (deleting a shell ends its process;
  deleting a project ends all its shells). Both persist to `layout.json`.
- **Hint-bar coloring**: the pre-typed command is colorized — command, `-options`,
  paths, and args each in their own color, themed.
- **Live typing coloring**: PowerShell shells start with a **PSReadLine** color
  profile, so what you type is colored (command / parameter / string / number /
  operator / variable) by the shell itself. Requires PSReadLine (built into modern
  PowerShell; already present on Windows 10/11).

## Theme — Blue Slate / Grey Soft / Dark

Pick from the **dropdown** at the top-right of the project bar — three choices:
**Blue Slate** (light blue/grey), **Grey Soft** (neutral grey), **Dark** (slate).
The terminal background and the chrome both re-theme live.

Set the default in `layout.json`:
```jsonc
"theme": "blue"   // "blue" | "grey" | "dark"
```

## Add tabs without editing JSON

- **`+` on the project row** → name + color → creates a new top-level project (and
  saves it to `layout.json`).
- **`+` on the shell row** → pick **PowerShell** or **Ubuntu (WSL)**, name, folder,
  optional pre-type command → adds a shell to the current project and opens it.
- **⚙ layout.json** (top bar) → opens `layout.json` in your default editor
  (Notepad/VS Code) for hand-editing.

All three persist. For WSL shells, type the folder as a WSL path (`~/ravpn-build`)
rather than using the Windows folder browser.

## Add a new top tab (project)

Add a block to `projects[]` in `layout.json` — no code:
```jsonc
{
  "id": "myproj", "name": "MyProj", "color": "#7D3C98",
  "shells": [
    { "id":"main", "name":"main", "shell":"powershell",
      "cwd":"C:\\Users\\sridh\\dev\\myproj", "color":"#7D3C98" }
  ]
}
```
Restart TermNest (`npm start`). A new top tab appears.

## Add a shell tab to a project (PowerShell or Ubuntu)

Add an entry to that project's `shells[]`:

```jsonc
// a PowerShell shell:
{ "id":"build", "name":"build", "shell":"powershell",
  "cwd":"C:\\Users\\sridh\\dev\\ravpn", "color":"#2F7D4A", "hint":"some cmd" }

// an Ubuntu / WSL shell:
{ "id":"logs", "name":"logs", "shell":"wsl", "cwd":"~/ravpn-build", "color":"#4285F4" }

// an ssh-into-a-box shell (opens WSL, you run ssh — or set it as the hint):
{ "id":"vm2", "name":"vm2", "shell":"wsl", "cwd":"~",
  "hint":"ssh -i key.pem ubuntu@1.2.3.4", "color":"#4285F4" }
```

`shell` accepts: `powershell` · `pwsh` (PS 7) · `cmd` · `wsl` · `custom`
(with `"command"` + `"args"`). Windows paths use `\\`; WSL paths use `~`.
Restart to pick up changes.

## Roadmap ideas

- Persist sessions across restarts (or re-attach to long-runners).
- Split panes *within* a shell tab (xterm supports multiple instances per view).
- Per-project env vars; a "run hint" button (opt-in auto-run).
- Drag to reorder tabs; close/rename from a context menu.

## License
MIT © Sridhar Sikha
