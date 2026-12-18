# Ends everything that runs from an OpenSteward folder, so the installer (or the uninstaller) can replace its files:
# the application, the assistant, an older copy's start.bat window, and what they started (the screen models, the
# system monitor, workers). Run by installer\OpenSteward.iss.
#
#   -Dir   the OpenSteward folder
#
# Exit code 0: nothing from the folder is running any more. 1: something still is (it runs as administrator and this
# doesn't, or it wouldn't end).
param([Parameter(Mandatory = $true)][string]$Dir)
$ErrorActionPreference = 'SilentlyContinue'
$d = $Dir.TrimEnd('\') + '\'
$names = 'OpenSteward.exe', 'node.exe', 'electron.exe', 'cmd.exe', 'llama-server.exe', 'eyes-hands.exe', 'LibreHardwareMonitor.exe', 'python.exe', 'acemusic.exe', 'uv.exe'
# The installer itself is never ended, whoever started it (the assistant starts it for an update).
function Is-Installer($p) { return ($p.ProcessId -eq $PID) -or ($p.Name -like 'OpenSteward-Setup*') -or ($p.Name -like 'unins*') -or ($p.Name -like '*.tmp') }
function From-Folder($p) {
  if ($names -notcontains $p.Name) { return $false }
  if ($p.ExecutablePath -and $p.ExecutablePath.StartsWith($d, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  if ($p.CommandLine -and $p.CommandLine.IndexOf($d, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
  return $false
}

function Find-Running {
  $all = @(Get-CimInstance Win32_Process)
  $kill = @{}
  # A process and what it started. A child counts only when it started after its parent: Windows hands old process
  # ids out again, and a stale parent id must never pull in someone else's program.
  function Add-Tree($p) {
    if ($kill.ContainsKey($p.ProcessId) -or (Is-Installer $p)) { return }
    $kill[$p.ProcessId] = $p
    foreach ($c in $all) { if ($c.ParentProcessId -eq $p.ProcessId -and $c.CreationDate -ge $p.CreationDate) { Add-Tree $c } }
  }
  foreach ($p in $all) { if ((-not (Is-Installer $p)) -and (From-Folder $p)) { Add-Tree $p } }
  return @($kill.Values)
}

for ($i = 0; $i -lt 20; $i++) {
  $left = Find-Running
  if ($left.Count -eq 0) { exit 0 }
  foreach ($p in $left) { Stop-Process -Id $p.ProcessId -Force }
  Start-Sleep -Milliseconds 700
}
if ((Find-Running).Count -eq 0) { exit 0 }
exit 1
