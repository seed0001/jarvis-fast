# Copies the RTX 3060 Ti build's changed files into an installed OpenSteward 1.4.0, keeping the originals.
# Close OpenSteward first (right-click the tray icon, Quit). Your .env, data/, config/ and models are not touched.
#   powershell -ExecutionPolicy Bypass -File apply-to-install.ps1 [-Install "C:\path\to\OpenSteward"] [-Undo]
param([string]$Install = (Join-Path (Split-Path $PSScriptRoot) 'OpenSteward'), [switch]$Undo)
$ErrorActionPreference = 'Stop'
$files = @('src/gpu.js', 'src/recall.js', 'src/screen.js', 'src/screen/paths.js', 'src/screen/planner.js', 'src/screen/vision.js',
  'src/music.js', 'src/gui-link.js', 'src/projects.js', 'setup/lib/catalog.mjs', 'docs/CONFIGURATION.md', 'PC-BUILD.md',
  'src/screen/app-buttons.js', 'tools/screen/app-buttons.ps1', 'tools/screen/overlay/overlay.html', 'src/tools.js', 'src/reflex.js', 'src/voice/call.js', 'gui/pages/screen-workflows.js')
if (-not (Test-Path (Join-Path $Install 'package.json')) -or -not (Test-Path (Join-Path $Install 'src'))) { throw "No OpenSteward install at $Install" }
if (-not (Test-Path (Join-Path $Install 'src/index.js'))) { Write-Warning 'src/index.js is missing from the install (an antivirus may have quarantined it): restore it from there, or OpenSteward will not start.' }
$version = (Get-Content (Join-Path $Install 'package.json') -Raw | ConvertFrom-Json).version
if ($version -ne '1.4.0') { throw "This build is made from 1.4.0; the install is $version." }
if (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Install*" }) { throw 'OpenSteward is running: quit it from the tray icon first.' }
$backup = Join-Path $Install 'data/backup-before-rtx3060ti'
foreach ($f in $files) {
  $dest = Join-Path $Install $f; $saved = Join-Path $backup $f
  if ($Undo) {
    if (Test-Path $saved) { Copy-Item $saved $dest -Force } elseif ($f -in 'src/gpu.js', 'PC-BUILD.md', 'src/screen/app-buttons.js', 'tools/screen/app-buttons.ps1') { Remove-Item $dest -ErrorAction SilentlyContinue }
  } else {
    if ((Test-Path $dest) -and -not (Test-Path $saved)) { New-Item -ItemType Directory -Force (Split-Path $saved) | Out-Null; Copy-Item $dest $saved }
    New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
    Copy-Item (Join-Path $PSScriptRoot $f) $dest -Force
  }
  Write-Host ($(if ($Undo) { 'restored ' } else { 'updated  ' }) + $f)
}
Write-Host $(if ($Undo) { 'Back to upstream 1.4.0.' } else { "Done. Originals are in $backup. Start OpenSteward again; run setup's Models screen to install screen control for this card." })
