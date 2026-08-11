# Change Log

## 0.8.7
- **Dashboard in the Board.** New "Dashboard" toggle shows every project as a card with its quick-action buttons in one grid. Click a chip to run it in a terminal.
- **Status badges.** A button flagged  is run on refresh and its output shown as the card badge (running = green, stopped = amber). Manual refresh + optional auto 15s.
- Quick-action buttons are now supported in the extension (previously parsed but ignored).

## 0.8.6
- New "TermNest: Switch Layout" command — lists the layouts in ~/.termnest and switches this window to the chosen one (or creates a new one). Scope it to the current workspace or globally, so different VS Code workspaces can each use their own layout.

## 0.8.5
- Project folder now feeds tab cwd (blank inherits it, relative resolves under it, absolute overrides).
- Args apply to all shell types (ps7 -NoProfile, wsl -d Debian, etc.).

## 0.8.5
- Project folder: a project can set a dir that fills blank tab cwds.
- Arguments now apply to all shell types (ps7 -NoProfile, wsl -d Debian, etc.), not just Custom.

## 0.8.4
- Deeper purple icon color so violet projects render truer.
- Improved color picker (shows the snap target); new "TermNest: Customize Colors" command drops a workbench.colorCustomizations template so you can recolor the 8 icon colors.

## 0.8.3
- Added Git Bash and Custom shell types (custom lets you set the executable + args, e.g. a named WSL distro).

