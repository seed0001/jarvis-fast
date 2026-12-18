# Builds dist\Jarvis-Setup.exe from bootstrap\JarvisSetup.cs with the C# compiler every Windows already has
# (.NET Framework's csc.exe), so nothing needs installing to build it and the exe needs nothing to run.
# Run by scripts/release.mjs; by hand: powershell -ExecutionPolicy Bypass -File bootstrap\build.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$out = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $out | Out-Null

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "The C# compiler isn't at $csc" }

# The icon: Jarvis's orb, drawn here so no binary file sits in the repository.
Add-Type -AssemblyName System.Drawing
$ico = Join-Path $out 'jarvis.ico'
$sizes = 256, 64, 48, 32, 16
$pngs = foreach ($size in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $rect = New-Object System.Drawing.RectangleF 0, 0, $size, $size
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(59, 107, 255)), ([System.Drawing.Color]::FromArgb(124, 92, 255)), 45
  $g.FillEllipse($brush, 0.5, 0.5, $size - 1, $size - 1)
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
  $g.FillEllipse($white, $size * 0.27, $size * 0.27, $size * 0.46, $size * 0.46)
  $blue = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(59, 107, 255))
  $g.FillEllipse($blue, $size * 0.41, $size * 0.41, $size * 0.18, $size * 0.18)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  , $ms.ToArray()
}
$fs = [System.IO.File]::Create($ico)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]
  $bw.Write([byte]$(if ($s -ge 256) { 0 } else { $s })); $bw.Write([byte]$(if ($s -ge 256) { 0 } else { $s }))
  $bw.Write([byte]0); $bw.Write([byte]0); $bw.Write([uint16]1); $bw.Write([uint16]32)
  $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
$bw.Close(); $fs.Close()

$exe = Join-Path $out 'Jarvis-Setup.exe'
& $csc /nologo /target:winexe /optimize+ /platform:anycpu "/out:$exe" "/win32icon:$ico" "/win32manifest:$(Join-Path $here 'app.manifest')" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll `
  /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll (Join-Path $here 'JarvisSetup.cs')
if ($LASTEXITCODE -ne 0) { throw "csc ended with $LASTEXITCODE" }
Remove-Item $ico -Force
"Built $exe ($([math]::Round((Get-Item $exe).Length / 1KB)) KB)"
