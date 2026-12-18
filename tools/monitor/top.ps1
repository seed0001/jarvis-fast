# What is using this PC right now, by program (src/machine.js runs it when asked): processor, memory, disk, graphics
# card and graphics memory, measured over about a second. Writes one JSON object.
param([int]$N = 12)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$cores = [Environment]::ProcessorCount
$c = Get-Counter '\Process(*)\% Processor Time', '\Process(*)\IO Data Bytes/sec', '\Process(*)\ID Process', '\Process(*)\Working Set - Private' -SampleInterval 1 -MaxSamples 2
$byInst = @{}
foreach ($s in @($c)[-1].CounterSamples) {
  if ($s.InstanceName -in '_total', 'idle') { continue }
  if (-not $byInst[$s.InstanceName]) { $byInst[$s.InstanceName] = @{} }
  $byInst[$s.InstanceName][($s.Path -split '\\')[-1]] = $s.CookedValue
}
$gpu = @{}; $vram = @{}
foreach ($s in (Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples) { if ($s.InstanceName -match 'pid_(\d+)') { $gpu[[int]$Matches[1]] += $s.CookedValue } }
foreach ($s in (Get-Counter '\GPU Process Memory(*)\Dedicated Usage').CounterSamples) { if ($s.InstanceName -match 'pid_(\d+)') { $vram[[int]$Matches[1]] += $s.CookedValue } }
$cmd = @{}
foreach ($p in Get-CimInstance Win32_Process) { $cmd[[int]$p.ProcessId] = "$($p.CommandLine)" }
$rows = foreach ($k in $byInst.Keys) {
  $v = $byInst[$k]; $id = [int]$v['id process']
  [pscustomobject][ordered]@{ program = ($k -replace '#\d+$', ''); pid = $id; cpu = [math]::Round($v['% processor time'] / $cores, 1); memory_mb = [int]($v['working set - private'] / 1MB)
    disk_kbs = [int]($v['io data bytes/sec'] / 1KB); gpu = [math]::Round([math]::Min(100, $gpu[$id]), 1); vram_mb = [int]($vram[$id] / 1MB)
    command = $cmd[$id].Substring(0, [math]::Min(160, $cmd[$id].Length)) }
}
$rows = @($rows)
[ordered]@{
  cores = $cores
  by_cpu = @($rows | Sort-Object cpu -Descending | Select-Object -First $N)
  by_memory = @($rows | Sort-Object memory_mb -Descending | Select-Object -First $N)
  by_disk = @($rows | Where-Object disk_kbs -gt 0 | Sort-Object disk_kbs -Descending | Select-Object -First $N)
  by_gpu = @($rows | Where-Object { $_.gpu -gt 0 -or $_.vram_mb -gt 0 } | Sort-Object vram_mb -Descending | Select-Object -First $N)
} | ConvertTo-Json -Depth 4 -Compress
