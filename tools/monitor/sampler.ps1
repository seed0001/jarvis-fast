# Jarvis's sensor sampler (src/machine.js starts it and reads it). Runs for as long as he does, and writes one JSON
# line every few seconds: every sensor LibreHardwareMonitor can read (tools\lhm), the disks' read/write speed and how
# busy they are (Windows counters), and how long a ping to the router and to the internet takes.
# Run as a normal user it reads the graphics cards in full (temperatures, hot spot, memory, power, fan, clocks), the
# processor's load per core, memory and the network cards. Run as administrator it also reads the processor's
# temperatures, clocks and power, the motherboard's fans and voltages and the drives' health and temperatures.
# -Parent: the bot's process id; the sampler ends by itself when that process is gone, so a crash never leaves it running.
param([string]$Lhm = (Join-Path $PSScriptRoot '..\lhm'), [int]$Every = 5, [int]$Parent = 0)
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$computer = $null
try {
  Add-Type -Path (Join-Path $Lhm 'LibreHardwareMonitorLib.dll')
  $computer = New-Object LibreHardwareMonitor.Hardware.Computer
  foreach ($p in 'IsCpuEnabled', 'IsGpuEnabled', 'IsMemoryEnabled', 'IsMotherboardEnabled', 'IsStorageEnabled', 'IsNetworkEnabled', 'IsControllerEnabled', 'IsPsuEnabled', 'IsBatteryEnabled') { $computer.$p = $true }
  $computer.Open()
} catch { [Console]::Out.WriteLine((@{ error = "sensors: $($_.Exception.Message)" } | ConvertTo-Json -Compress)) }

$admin = (New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# Disk counters, made once and re-made when the drives change.
$disk = @{}
function Get-DiskCounters {
  $script:disk = @{}
  try {
    $cat = New-Object Diagnostics.PerformanceCounterCategory 'PhysicalDisk'
    foreach ($i in $cat.GetInstanceNames() | Where-Object { $_ -ne '_Total' }) {
      $script:disk[$i] = @{
        read = New-Object Diagnostics.PerformanceCounter 'PhysicalDisk', 'Disk Read Bytes/sec', $i
        write = New-Object Diagnostics.PerformanceCounter 'PhysicalDisk', 'Disk Write Bytes/sec', $i
        idle = New-Object Diagnostics.PerformanceCounter 'PhysicalDisk', '% Idle Time', $i
        queue = New-Object Diagnostics.PerformanceCounter 'PhysicalDisk', 'Current Disk Queue Length', $i
      }
      foreach ($c in $script:disk[$i].Values) { [void]$c.NextValue() }
    }
  } catch {}
}
Get-DiskCounters
$diskAt = Get-Date

$gateway = $null
function Get-Gateway {
  try { (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction Stop | Sort-Object RouteMetric, InterfaceMetric | Select-Object -First 1).NextHop } catch { $null }
}
$gateway = Get-Gateway
$gatewayAt = Get-Date

function Ping-Ms([string]$address) {
  if (-not $address) { return $null }
  try {
    $r = (New-Object Net.NetworkInformation.Ping).Send($address, 1000)
    if ($r.Status -eq 'Success') { return [double]$r.RoundtripTime } else { return -1 }
  } catch { return -1 }
}

function Add-Sensors($h, $out) {
  $h.Update()
  foreach ($s in $h.Sensors) {
    if ($null -eq $s.Value -or [double]::IsNaN([double]$s.Value)) { continue }
    # Without administrator the processor's temperatures, clocks, power and voltages read as 0 or a fixed number:
    # left out rather than recorded as if they were real.
    if (-not $admin -and "$($h.HardwareType)" -eq 'Cpu' -and "$($s.SensorType)" -ne 'Load') { continue }
    $key = "$($h.HardwareType)|$($h.Name)|$($s.SensorType)|$($s.Name)"
    $out[$key] = [math]::Round([double]$s.Value, 3)
  }
  foreach ($sub in $h.SubHardware) { Add-Sensors $sub $out }
}

while ($true) {
  $started = Get-Date
  if ($Parent -and -not (Get-Process -Id $Parent -ErrorAction SilentlyContinue)) { if ($computer) { $computer.Close() }; exit }
  $v = [ordered]@{}
  if ($computer) { foreach ($h in $computer.Hardware) { try { Add-Sensors $h $v } catch {} } }

  if (((Get-Date) - $diskAt).TotalSeconds -gt 60) { Get-DiskCounters; $diskAt = Get-Date }
  foreach ($i in $disk.Keys) {
    try {
      $name = $i -replace '^\d+\s*', ''
      $label = if ($name) { "Disk $($i.Split(' ')[0]) ($name)" } else { "Disk $i" }
      $v["Disk|$label|Throughput|Read Speed"] = [math]::Round($disk[$i].read.NextValue(), 0)
      $v["Disk|$label|Throughput|Write Speed"] = [math]::Round($disk[$i].write.NextValue(), 0)
      $v["Disk|$label|Load|Busy"] = [math]::Round([math]::Max(0, 100 - $disk[$i].idle.NextValue()), 2)
      $v["Disk|$label|Factor|Queue"] = [math]::Round($disk[$i].queue.NextValue(), 2)
    } catch {}
  }

  if (((Get-Date) - $gatewayAt).TotalSeconds -gt 300) { $gateway = Get-Gateway; $gatewayAt = Get-Date }
  $v['Ping|Router|Latency|Router'] = Ping-Ms $gateway
  $v['Ping|Internet|Latency|Internet (1.1.1.1)'] = Ping-Ms '1.1.1.1'

  $line = @{ t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); admin = $admin; gateway = $gateway; v = $v } | ConvertTo-Json -Compress -Depth 4
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
  $wait = $Every * 1000 - ((Get-Date) - $started).TotalMilliseconds
  if ($wait -gt 50) { Start-Sleep -Milliseconds ([int]$wait) }
}
