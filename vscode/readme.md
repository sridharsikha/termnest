# TermNest — Project Terminal Inventory

A VS Code sidebar tree of your **projects** and their **shells**. Click any shell
to launch a VS Code integrated terminal already pointed at the right folder,
with the deploy command **pre-typed at the prompt** (you review, then hit Enter).
Keeps a human-readable **inventory** of what every shell is, where it runs, and
what it does — handy when you're tracking or migrating a fleet of projects.

## Why this vs. other terminal managers

Most terminal extensions are launchers. TermNest is a launcher **plus a project
inventory**: every shell can carry a description, and the `Show Inventory` command
prints an aligned `project / tab / shell / cwd / command / notes` table you can
keep as documentation or a migration checklist.

## Config

TermNest reads a `layout.yaml` (or `layout.json`). It looks, in order, at:

1. `termnest.layoutPath` setting, if set
2. `~/.termnest/layout.yaml` then `~/.termnest/layout.json`
3. `layout.yaml` then `layout.json` in the workspace root

### Example `layout.yaml`

```yaml
projects:
  - name: TessAuth
    color: "#009688"
    shells:
      - name: auth
        shell: powershell
        cwd: C:\Users\you\dev\tessauth-rtp
        hint: .\deployAuth.ps1 -Debug
        desc: Runs the auth deploy against the local RTP box
      - name: relay
        shell: powershell
        cwd: C:\Users\you\dev\tessauth-relay
        hint: .\deploy_relay.ps1
```

Fields per shell: `name`, `shell` (`powershell` | `pwsh` | `cmd` | `wsl`),
`cwd`, `hint` (pre-typed command; set `prefill: false` to disable pre-typing),
`desc` (shown on hover and in the inventory).

## Commands

- **TermNest: Show Inventory** — aligned table of every shell
- **TermNest: Edit layout.yaml** — open your config
- **TermNest: Open All Shells in Project** — launch a project's whole set
- **TermNest: Refresh** — reload after editing

## Notes / limits

- For `wsl` shells with a Linux-side `cwd` (e.g. `/home/you/...`), VS Code's
  `cwd` option expects a host path, so TermNest lets the shell's own default
  apply — put a `cd` in the `hint` if you need a specific directory.
- The command is pre-typed but **not run** by default, on purpose.
