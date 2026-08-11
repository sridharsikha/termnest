# TermNest

A project-oriented terminal launcher. Group your shells by project; click to
open a terminal in the right folder with the right command. Driven by a single
`~/.termnest/layout.yaml`, shared by two apps.

## Repo layout

| Path | What |
|------|------|
| `desktop/` | Standalone Electron desktop app |
| `vscode/`  | VS Code extension (publisher `sutra`, id `sutra.termnest`) |

Both read the same `~/.termnest/layout.yaml`.

## Desktop app

```bash
cd desktop
npm install
npm start
```

Package a release tarball with `desktop/pack.ps1`.

## VS Code extension

```bash
cd vscode
npm install
npx @vscode/vsce package        # builds the .vsix
```

Install locally: `code --install-extension termnest-<version>.vsix`
(don't double-click the .vsix — on Windows, Visual Studio grabs it and fails).

## Layout format

Projects → tabs. Each tab opens a terminal with an optional folder, pre-typed
command, and shell type (ps5 / ps7 / cmd / wsl / gitbash / custom). Projects can
also declare quick-action buttons and ports. See `layout.sample.yaml`.

**One rule:** each `{ ... }` flow-map entry must stay on a single line, or the
parser silently drops it.

## Feature parity

Some features are desktop-only because VS Code's extension API doesn't allow
them — paste interception, exact per-item colors. See each app's CHANGELOG.
