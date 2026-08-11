# TermNest — Roadmap & Design Notes

TermNest is a project-oriented terminal launcher: group shells by project, click to open a
terminal in the right folder with a command pre-typed (the `hint` is pre-typed, not auto-run).
One `~/.termnest/layout.yaml` drives two apps — a standalone Electron desktop app and a VS Code
extension — via a shared custom parser (`yaml-lite.js`).

## Where it sits (positioning)
The closest existing tools are VS Code config-terminal extensions (e.g. fabiospampinato/vscode-terminals,
ariassd/vscode-load-terminals, Tyriar's Shell Launcher) and the tmux session launchers
(tmuxinator / tmuxp / teamocil). None of them combine what TermNest does: a native GUI with
**two-level project→shell tabs**, **mixed shell types** in one window, **pre-typed (not auto-run)**
commands, a **live dashboard** (buttons, status badges, port probes), and the **same layout file
driving both a standalone app and a VS Code extension**. The one-line pitch: *tmuxinator's
project-YAML idea, but a native GUI with a live ops dashboard — and it works inside VS Code too.*

## Open design questions
- **Windows-first vs cross-platform.** Today the shell taxonomy is Windows-native
  (ps5/ps7/cmd/wsl/gitbash). Staying Windows-first is a clean, ownable niche; going cross-platform
  (bash/zsh/generic) is a bigger audience but more competition and a real shell-layer generalization.
  This decision gates most of the roadmap below.
- **`layout.yaml` schema version.** Add a top-level `schemaVersion` so the parser can warn instead
  of silently dropping unsupported constructs, and so the (feature-lighter) VS Code extension can
  admit what it can't render. Parser today fails silently — the top hand-editing gotcha.
- **Secrets stay out of the file.** Sensitive values (tokens, instance ids, tunnel ids) should be
  referenced from the environment or a local secret store, never embedded. Do not encrypt the layout
  itself — hand-editability is core. If app-managed secret storage is ever needed, use Electron
  `safeStorage` / VS Code `SecretStorage`.

## Import / migration tool (planned)
A one-directional importer that reads a competitor's config and emits a `layout.yaml` scaffold
(then hand-tuned). Every source is a subset of TermNest, so it's import-only (no round-trip), and it
should report what it couldn't translate rather than dropping silently.

| Source | Maps to TermNest | Fidelity |
|---|---|---|
| Windows Terminal profiles | commandline → shell type (pwsh/powershell/cmd/wsl/git-bash), startingDirectory → cwd, tabColor → color | Clean shells; flat → one project |
| vscode-terminals (`.vscode/terminals.json`) | name/cwd/command straight across | Clean; flat → one project |
| tmuxinator / tmuxp / teamocil | name→project, root→dir, windows→shells, command→hint | Lossy: auto-run→pre-type, panes→tabs, *nix→wsl |

Build as a CLI first (`termnest import --from windows-terminal <settings.json>`), then surface as an
in-app "Import from…" action (which doubles as onboarding).

## Path to open source
- Ship a **generic sample** `layout.json` (illustrative `webapp`/`api`/`db` projects), never real infra.
- README with a **GIF** — this is a visual tool; people decide in five seconds of seeing it.
- `CONTRIBUTING.md` + build/run steps (`npm install`, `npm start`; `pack.ps1` to build the tarball).
- Release flow: tag versions → GitHub Releases with the `.tgz` (desktop) and `.vsix` (extension) attached.
- License: MIT (already present).

## Authoring gotchas (for contributors)
1. `layout.yaml` flow-map entries (`{ ... }`) must be **single-line** — the parser drops multi-line ones.
2. The deploy script must never `cd` into the app directory it manages — Windows refuses to delete a
   directory that is any process's current working directory.
3. Never double-click a `.vsix` (an installed IDE may grab it) — use `code --install-extension` or the
   command palette.
4. VS Code extension limits (why the desktop app is richer): it can't intercept terminal paste, is
   limited to 8 registered theme colors (no arbitrary hex), and can't open multiple windows.
