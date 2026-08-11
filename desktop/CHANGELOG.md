# TermNest (desktop) — Changelog

## 0.10.1
- **Fixed: multi-line paste with Ctrl+Shift+V was flattened.** Ctrl+Shift+V unconditionally
  collapsed a multi-line block to one line joined with "; ", even in bash/WSL/SSH tabs. That
  broke heredocs (the terminator got ";"-joined, so the shell hung at its ">" continuation
  prompt) and stripped Python indentation. The join is now applied ONLY for PowerShell (whose
  PSReadLine genuinely can't take bracketed paste); every other shell receives the paste
  verbatim via bracketed-paste markers, on both Ctrl+V and Ctrl+Shift+V.

## 0.10.0
- **Port status on the Dashboard.** Declare a project's ports in layout.yaml and the dashboard
  shows a live badge for each — filled green = listening, hollow = down. Checked by a real TCP
  probe on every refresh (manual or auto), so you can see at a glance whether store/rp/relay/
  cloudflared are actually up.

      ports:
        - { name: store, port: 7001 }
        - { name: rp, port: 7002 }

  A bare list also works:  ports: [7001, 7002]

## 0.9.9
- **Fixed: the Dashboard wouldn't close.** It overlaid the terminal and toggling did nothing.
  The `hidden` attribute hides by applying display:none, but #dashboard's own `display:grid`
  (and #shells' `display:flex`) overrode it — so hiding silently failed. The toggle now works
  both ways, and the terminal refits when you return to it.

## 0.9.8
- **Terminal fills the pane (real fix).** Replaced the hardcoded 30px hint-bar offset with a
  flex column layout: the hint bar takes its natural height and the terminal host flexes to fill
  everything below. Combined with the refit-on-resize from 0.9.7, the terminal now always uses
  the full pane regardless of hint length.

## 0.9.7
- **Fixed: terminal not filling the pane.** The terminal sometimes sized to a fixed initial
  row count and left a large empty area below. It now refits after layout settles (double-rAF)
  and a ResizeObserver keeps it filling the pane on any resize — window, footer, dashboard toggle.

## 0.9.6
- **Horizontal tabs get ‹ / › move buttons** (shown on hover), matching the left rail's ↑/↓.
  Reorder tabs in the strip without dragging. ‹ moves left, › moves right; clamped at the ends.

## 0.9.5
- **Fixed: reopening an exited terminal from the left nav.** After a tab's process exited
  (e.g. a .bat finished), clicking it in the nav didn't always respawn — the dead-screen state
  wasn't cleared. Clicking the tab (or its ▶) now reliably relaunches, same as pressing a key
  in the dead pane.

## 0.9.4
- **Project folder feeds tab cwd.** Set a project's folder once; tabs with no cwd open there,
  a relative cwd (e.g. `tests`) resolves under it, and an absolute path overrides. Move a project,
  change one line instead of every tab.
- **Args on all shells.** The Args field now applies to any shell type, not just Custom
  (e.g. `ps7 -NoProfile`, `wsl -d Debian`, `cmd /K tool`). Folder + args fields are shown for
  every shell in the add/edit dialog.

## 0.9.5
- **Left tree now stays in sync.** Adding, renaming, editing, or deleting a tab updated the
  horizontal tab row but not the left nav tree — so a new tab could show up top but be missing
  from the tree. All four now refresh both views together.

## 0.9.4
- **Project folder.** A project can set a `dir`; any tab with a blank cwd inherits it, so you
  set the path once instead of on every tab. Tabs with their own cwd are left exactly as written.
- **Args on every shell.** The optional args field now applies to all shell types, not just
  Custom — e.g. `ps7` with `-NoProfile`, `wsl` with `-d Debian`, `cmd` with `/K sometool`.

## 0.9.3
- **In-app workspace switcher.** A dropdown in the footer lists your layouts (ops, dev, …) and
  opens the chosen one as its own window — or creates a new workspace on the fly. Complements
  launching with --layout from the command line or a pinned shortcut.

## 0.9.2
- **Multiple instances, one per layout.** Launch with `--layout ops` (or dev, p1-debug, …) to
  run independent TermNest windows, each with its own `~/.termnest/<name>.yaml`, its own
  user-data dir, and its own single-instance lock. Re-launching the same layout focuses its
  window instead of duplicating. The profile name shows in the title bar. A bare launch still
  uses the default layout.yaml.

## 0.9.1
- **More shell types.** Added Git Bash and a Custom shell (you specify the executable + args)
  alongside PowerShell 5/7, cmd, and WSL. Custom covers named WSL distros (`wsl -d Debian`),
  REPLs, or any shell — set `shell: custom` with `command` and optional `args` in the layout.

## 0.9.0
- **Dashboard.** A ▦ Dashboard toggle in the new top bar shows every project as a card with
  its quick-action buttons in one grid — a single control surface instead of clicking into
  each project. Manual ↻ Refresh and an optional auto-refresh (15s).
- A button flagged `status: true` in the layout is run on refresh and its output shown as the
  card's status badge (running = green, stopped = amber). Add the flag to your Check VM buttons.

## 0.8.7
- **Move focus, properly.** 0.8.6 pinned the moved row but left `:hover` active, so *two*
  rows showed live buttons — the pinned one and whichever slid under the cursor. Now a move
  puts the rail into move-mode: hover is suppressed, only the pinned row's ↑/↓ respond, and
  it's outlined so you can see what you're stepping. Click elsewhere or press Escape to release.

## 0.8.6
- **Focus follows the item you move.** After clicking ↑/↓ the rail re-rendered and your
  cursor was left hovering whatever row slid into that position — so a second click moved
  the wrong item. The moved row is now pinned (action buttons stay visible, row highlighted,
  scrolled into view) so you can keep stepping it. Clicking elsewhere releases the pin.

## 0.8.5
- The changelog is now copied to `~/.termnest/CHANGELOG.md` on every launch, next to
  `layout.yaml`, so it always describes the version you're actually running.
- New footer button: **✦ what's new (vX.Y.Z)** opens it.

## 0.8.4
- **Ctrl+V of a multi-line block into PowerShell is now safe.** PSReadLine does not implement
  bracketed paste (PSReadLine#1471) and reorders multi-line pastes (PSReadLine#829) — no byte
  sequence a terminal sends can prevent that. So for ps5/ps7 shells, a multi-line paste is
  collapsed to one line joined with ";" automatically, and TermNest says so in the terminal.
  WSL and cmd still paste literally (bash honors bracketed paste).

## 0.8.3
- All tab-move controls now live in the left rail: ▶ run, ↑ ↓ reorder, ⇄ move to another
  project, ✎ edit. The horizontal tabs are down to click-to-switch, drag-to-reorder,
  and × delete.

## 0.8.2
- **Fixed: the rail jittered while scrolling.** Hover action rows toggled `display`, which
  changed each row's height as the cursor passed over it and shoved everything below.
  The row now reserves its height and fades in instead.
- Move ←/→ removed from the horizontal tabs. Reordering lives in the left rail (↑/↓);
  the tabs keep ⇄ (move to another project), × (delete), and drag-to-reorder.

## 0.8.1
- Every shell TermNest spawns now carries `TERMNEST_SESSION=1` (and `TERMNEST_VERSION`),
  exported into WSL via `WSLENV` too. Deploy scripts use it to reliably detect that they
  are running *inside* the app they're about to replace — the old "is any electron running?"
  check detached even from a plain terminal, which is what caused duplicate windows.

## 0.8.0
- **Buttons get a GUI.** Add / edit / delete quick-action buttons from the button bar —
  a `+ button` chip to add, and ✎ / × on hover to edit or remove. No more hand-editing YAML.
- **`icon:` is now its own field**, separate from `label`. Older layouts that baked the glyph
  into the label (`"● Check VM"`) still work — the leading symbol is split out automatically.

## 0.7.1
- Ship CHANGELOG.md with the app.

## 0.7.0
- **Day-0 pre-reqs.** A tab can declare `day0:` (a string or a list of commands) that runs
  in that tab's own shell *before* the terminal spawns — e.g. `mkdir -p ~/morpheus/tf` so
  `wsl.exe --cd` doesn't die on a missing directory. On failure you get the failing step,
  its stderr, and a Proceed / Don't-launch choice (with "don't ask again" per tab).
- **Placeholder guard.** Buttons whose command still contains an unfilled `ALL_CAPS_TOKEN`
  (e.g. `MORPHEUS_IID`) render dashed with a ⚠ and ask for confirmation before running.
  Tab hints show an inline ⚠ badge.

## 0.6.0
- **Single-instance lock.** A second launch focuses the existing window instead of starting
  a rival Electron process (which caused duplicate windows and `Unable to move cache` errors).
- **Fixed: deleting an empty project.** An empty `tabs:` in YAML parses to `""`, not `[]`.
  `"".length` is 0 (so the dialog said "0 shell(s)") but `"".forEach` throws — the delete
  died before it deleted. Shells are now coerced to a real array on load.

## 0.5.9
- Project rows and tree children split onto two lines: name on top, action buttons on a
  second row that appears on hover. Names no longer get squeezed out by the buttons.

## 0.5.8
- **Fixed: dead terminals wouldn't restart.** On process exit the `started` flag was never
  reset, so TermNest still thought the shell was running and clicking the tab did nothing.
  Now shows `[process exited — press Enter or click ▶ to restart]` and respawns on demand.

## 0.5.7
- Drag-and-drop: reorder horizontal tabs left/right; drag tree children up/down or onto
  another project to move them across. Arrow buttons still work for precise moves.
- Hardened the RAVPN quick-action button auto-restore (missing *or* empty array).

## 0.5.6
- **YAML only.** `layout.json` is no longer written or read. First run converts an existing
  json to `layout.yaml` once. Footer is a single "☰ Edit layout" button.

## 0.5.5
- **Fixed: broken rail.** Invisible action buttons (`opacity:0`) still consumed row width,
  squeezing project names down to their colored dots. They now use `display:none`.
- Wider collapsed rail (72px) so project abbreviations actually fit.

## 0.5.4
- `+PS7` scratch button per project: spawns an ephemeral PS7 terminal for ad-hoc commands.
  Never persisted to `layout.yaml`; vanishes on next launch.
- Controls split by purpose: horizontal tabs get ← → ⇄ ×, tree children get ▶ ↑ ↓ ✎.

## 0.5.3
- **Live file watcher.** Hand-edits to `layout.yaml` (or writes from the VS Code extension)
  refresh the app automatically. Debounced; self-writes suppressed.

## 0.5.2
- **Compact flow-YAML.** Each tab emits as a single scannable line —
  `- { id: auth, name: auth-7, shell: ps7, cwd: C:\dev\auth }` — using YAML's standard
  flow-map syntax. Parser reads both compact and block styles.
- YAML is the single source of truth; `layout.json` kept only as a backup.
- Fonts and palette are user-extensible via top-level `fonts:` / `palette:` in `layout.yaml`.

## 0.5.1
- Project abbreviations show 5 characters instead of 2.
- ▶ run button on tree children.

## 0.5.0
- Move projects up/down; move tabs within a project; move tabs across projects (⇄ picker).
- `tabs:` replaces `shells:`, and `ps5`/`ps7` replace `powershell`/`pwsh`. Both old forms
  still load and migrate on next save.

## 0.4.x
- Prompt tags name each terminal (`[TessAuth/auth-7]`); PSReadLine syntax colors.
- Read-only inventory table; 2-tier collapsible rail with descriptions on hover.

## 0.3.x
- Left rail redesign (collapsible, pinnable); colored tabs; window-focus and pty-respawn fixes.

## 0.2.x
- Paste hardening: CRLF normalization, bracketed paste, and Ctrl+Shift+V to collapse a
  multi-line block to one line (PSReadLine reorders multi-line pastes otherwise).
- Add-shell modal focus fixes.
