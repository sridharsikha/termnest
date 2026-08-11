# pack.ps1 — build termnest-v<version>.tgz from package.json's version.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File pack.ps1
$ErrorActionPreference = "Stop"

$pkg = Get-Content -Raw package.json | ConvertFrom-Json
$ver = $pkg.version
$out = "termnest-v$ver.tgz"

# tar ships with Windows 10/11. Exclude git + installed deps.
tar --exclude=".git" --exclude="node_modules" -czf $out `
    package.json layout.json README.md LICENSE .gitignore pack.ps1 src

Write-Host "Built $out" -ForegroundColor Green
