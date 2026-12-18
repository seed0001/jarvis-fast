# Builds dist\OpenSteward-Setup.exe from bootstrap\JarvisSetup.cs with the C# compiler every Windows already has
# (.NET Framework's csc.exe), so nothing needs installing to build it and the exe needs nothing to run.
# Run by scripts/release.mjs; by hand: powershell -ExecutionPolicy Bypass -File bootstrap\build.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$out = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $out | Out-Null

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "The C# compiler isn't at $csc" }

# The icon: OpenSteward's key, from branding\icon.ico (made by branding\build.mjs).
$ico = Join-Path $root 'branding\icon.ico'
if (-not (Test-Path $ico)) { throw "The icon isn't at $ico. Run: node branding\build.mjs" }

$exe = Join-Path $out 'OpenSteward-Setup.exe'
& $csc /nologo /target:winexe /optimize+ /platform:anycpu "/out:$exe" "/win32icon:$ico" "/win32manifest:$(Join-Path $here 'app.manifest')" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll `
  /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll (Join-Path $here 'JarvisSetup.cs')
if ($LASTEXITCODE -ne 0) { throw "csc ended with $LASTEXITCODE" }
"Built $exe ($([math]::Round((Get-Item $exe).Length / 1KB)) KB)"
