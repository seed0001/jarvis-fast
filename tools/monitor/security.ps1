# Jarvis's security look at this PC and the home network (src/machine.js runs it every 10 minutes and when asked).
# Writes one JSON object: what is listening and who it is open to, live connections by program, the firewall,
# Defender and its threats, what starts with Windows (startup items, services, scheduled tasks), administrators,
# remote access, shared folders, updates, failed sign-ins, the devices on the home network, and the Tailscale peers.
# -Sweep pings every address on the home network first, so devices that have been quiet show up too.
param([switch]$Sweep)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$admin = (New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$procs = @{}
foreach ($p in Get-CimInstance Win32_Process) { $procs[[int]$p.ProcessId] = @{ name = $p.Name; path = $p.ExecutablePath } }
$nameOf = { param($id) if ($procs.ContainsKey([int]$id)) { $procs[[int]$id].name } elseif ($id -eq 4) { 'System' } else { "pid $id" } }
$reach = { param($a) if ($a -in '0.0.0.0', '::') { 'all networks' } elseif ($a -in '127.0.0.1', '::1') { 'this PC only' } else { "only $a" } }

# ---- Listening -------------------------------------------------------------------------------------------------------
$listening = @(Get-NetTCPConnection -State Listen | Sort-Object LocalPort -Unique | ForEach-Object {
  [ordered]@{ proto = 'TCP'; port = [int]$_.LocalPort; address = $_.LocalAddress; open_to = & $reach $_.LocalAddress; program = & $nameOf $_.OwningProcess; pid = [int]$_.OwningProcess; path = $procs[[int]$_.OwningProcess].path }
})
$listening += @(Get-NetUDPEndpoint | Where-Object { $_.LocalAddress -in '0.0.0.0', '::' } | Sort-Object LocalPort -Unique | ForEach-Object {
  [ordered]@{ proto = 'UDP'; port = [int]$_.LocalPort; address = $_.LocalAddress; open_to = 'all networks'; program = & $nameOf $_.OwningProcess; pid = [int]$_.OwningProcess; path = $procs[[int]$_.OwningProcess].path }
})

# ---- Connections -----------------------------------------------------------------------------------------------------
$conns = @(Get-NetTCPConnection -State Established | Where-Object { $_.RemoteAddress -notin '127.0.0.1', '::1' -and $_.RemoteAddress -notlike '::ffff:127.*' })
$connections = @($conns | Group-Object OwningProcess | Sort-Object Count -Descending | ForEach-Object {
  [ordered]@{ program = & $nameOf $_.Name; pid = [int]$_.Name; count = $_.Count; path = $procs[[int]$_.Name].path
    remotes = @($_.Group | Group-Object { "$($_.RemoteAddress):$($_.RemotePort)" } | Select-Object -First 12 | ForEach-Object Name) }
})

# ---- Firewall, Defender ----------------------------------------------------------------------------------------------
$firewall = @(Get-NetFirewallProfile | ForEach-Object { [ordered]@{ profile = $_.Name; on = [bool]($_.Enabled -eq 1 -or $_.Enabled -eq 'True'); inbound = "$($_.DefaultInboundAction)"; outbound = "$($_.DefaultOutboundAction)" } })
$activeProfile = @(Get-NetConnectionProfile | ForEach-Object { "$($_.InterfaceAlias): $($_.Name) ($($_.NetworkCategory))" })
$mp = Get-MpComputerStatus
$defender = if ($mp) { [ordered]@{ antivirus = $mp.AntivirusEnabled; real_time = $mp.RealTimeProtectionEnabled; tamper_protection = $mp.IsTamperProtected; behavior_monitor = $mp.BehaviorMonitorEnabled
  network_inspection = $mp.NISEnabled; signatures_age_days = $mp.AntivirusSignatureAge; signatures = $mp.AntivirusSignatureVersion
  last_quick_scan = if ($mp.QuickScanEndTime) { $mp.QuickScanEndTime.ToString('o') } else { $null }; last_full_scan = if ($mp.FullScanEndTime) { $mp.FullScanEndTime.ToString('o') } else { $null } } } else { $null }
$threats = @(Get-MpThreatDetection | Sort-Object InitialDetectionTime -Descending | Select-Object -First 20 | ForEach-Object {
  $t = Get-MpThreat -ThreatID $_.ThreatID
  [ordered]@{ when = $_.InitialDetectionTime.ToString('o'); threat = $t.ThreatName; severity = "$($t.SeverityID)"; what = @($_.Resources | Select-Object -First 3); action = "$($_.ThreatStatusID)"; process = $_.ProcessName }
})

# ---- What starts with Windows ----------------------------------------------------------------------------------------
$startup = @(Get-CimInstance Win32_StartupCommand | Sort-Object Name | ForEach-Object { [ordered]@{ name = $_.Name; command = $_.Command; where = $_.Location; user = $_.User } })
$services = @(Get-CimInstance Win32_Service | Where-Object { $_.StartMode -eq 'Auto' -and $_.PathName -and $_.PathName -notmatch '(?i)\\Windows\\(system32|SysWOW64|servicing|Microsoft.NET)\\' -and $_.PathName -notmatch '(?i)^"?C:\\Windows\\' } | Sort-Object Name | ForEach-Object {
  [ordered]@{ name = $_.Name; shown_as = $_.DisplayName; state = $_.State; path = $_.PathName; runs_as = $_.StartName } })
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' -and $_.State -ne 'Disabled' } | Sort-Object TaskPath, TaskName | ForEach-Object {
  [ordered]@{ name = "$($_.TaskPath)$($_.TaskName)"; state = "$($_.State)"; runs = (@($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)".Trim() }) -join ' ; '); runs_as = $_.Principal.UserId; when = (@($_.Triggers | ForEach-Object { $_.CimClass.CimClassName -replace '^MSFT_Task|Trigger$', '' }) -join ', ') } })

# ---- Accounts, remote access, shares, updates ------------------------------------------------------------------------
$admins = @(Get-LocalGroupMember -SID 'S-1-5-32-544' | ForEach-Object { "$($_.Name) ($($_.ObjectClass), $($_.PrincipalSource))" })
$users = @(Get-LocalUser | ForEach-Object { [ordered]@{ name = $_.Name; enabled = $_.Enabled; last_sign_in = if ($_.LastLogon) { $_.LastLogon.ToString('o') } else { $null }; password_required = $_.PasswordRequired } })
$ts = Get-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server'
$remote = [ordered]@{
  remote_desktop = ($ts.fDenyTSConnections -eq 0)
  remote_assistance = ((Get-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Remote Assistance').fAllowToGetHelp -eq 1)
  ssh_server = [bool](Get-Service sshd)
  ssh_server_running = ((Get-Service sshd).Status -eq 'Running')
  winrm_running = ((Get-Service WinRM).Status -eq 'Running')
  uac = ((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System').EnableLUA -eq 1)
  smb1 = $(try { (Get-SmbServerConfiguration -ErrorAction Stop).EnableSMB1Protocol } catch { $null })
}
$drives = @(Get-PhysicalDisk | Sort-Object DeviceId | ForEach-Object { [ordered]@{ disk = [int]$_.DeviceId; model = $_.FriendlyName; health = "$($_.HealthStatus)"; status = "$($_.OperationalStatus)" } })
$shares = @(Get-CimInstance Win32_Share | Where-Object { $_.Name -notmatch '\$$' } | ForEach-Object { [ordered]@{ name = $_.Name; path = $_.Path } })
$hotfix = Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn -Descending | Select-Object -First 1
$updates = [ordered]@{ last_installed = if ($hotfix) { "$($hotfix.HotFixID) on $($hotfix.InstalledOn.ToString('yyyy-MM-dd'))" } else { $null }
  days_since = if ($hotfix) { [int]((Get-Date) - $hotfix.InstalledOn).TotalDays } else { $null }
  reboot_pending = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') }
$failed = $null
if ($admin) {
  $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 4625; StartTime = (Get-Date).AddHours(-24) } -MaxEvents 500)
  $failed = [ordered]@{ last_24h = $ev.Count; by_account = @($ev | Group-Object { $_.Properties[5].Value } | Sort-Object Count -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Name): $($_.Count)" })
    from = @($ev | Group-Object { $_.Properties[19].Value } | Sort-Object Count -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Name): $($_.Count)" }) }
}

# ---- The home network ------------------------------------------------------------------------------------------------
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric, InterfaceMetric | Select-Object -First 1
$mine = Get-NetIPAddress -InterfaceIndex $route.ifIndex -AddressFamily IPv4 | Select-Object -First 1
$lan = $null
if ($mine) {
  $prefix = ($mine.IPAddress -split '\.')[0..2] -join '.'
  if ($Sweep -and $mine.PrefixLength -ge 24) {
    $pings = foreach ($i in 1..254) { (New-Object Net.NetworkInformation.Ping).SendPingAsync("$prefix.$i", 800) }
    try { [Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]$pings, 4000) | Out-Null } catch {}
    Start-Sleep -Milliseconds 300
  }
  $neighbors = @(Get-NetNeighbor -InterfaceIndex $route.ifIndex -AddressFamily IPv4 | Where-Object { $_.State -in 'Reachable', 'Stale', 'Delay', 'Probe', 'Permanent' -and $_.LinkLayerAddress -and $_.LinkLayerAddress -ne '00-00-00-00-00-00' -and $_.LinkLayerAddress -ne 'FF-FF-FF-FF-FF-FF' -and $_.IPAddress -notmatch '^(22[4-9]|23\d|255)\.' -and $_.IPAddress -notlike '*.255' })
  $lookups = @{}
  foreach ($n in $neighbors) { $lookups[$n.IPAddress] = [Net.Dns]::GetHostEntryAsync($n.IPAddress) }
  try { [Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($lookups.Values), 5000) | Out-Null } catch {}
  $devices = @($neighbors | Sort-Object { [version]$_.IPAddress } | ForEach-Object {
    $l = $lookups[$_.IPAddress]
    $host_ = if ($l.Status -eq 'RanToCompletion' -and $l.Result.HostName -ne $_.IPAddress) { $l.Result.HostName.Split('.')[0] } else { $null }
    $mac = "$($_.LinkLayerAddress)"
    $random = $mac.Length -ge 2 -and ('2', '6', 'A', 'E' -contains $mac.Substring(1, 1).ToUpper())
    [ordered]@{ ip = $_.IPAddress; mac = $mac; name = $host_; state = "$($_.State)"; router = ($_.IPAddress -eq $route.NextHop); private_mac = $random }
  })
  $lan = [ordered]@{ this_pc = "$($mine.IPAddress)/$($mine.PrefixLength)"; router = $route.NextHop; adapter = (Get-NetAdapter -InterfaceIndex $route.ifIndex).Name; swept = [bool]$Sweep; devices = $devices }
}

$tailscale = $null
$tsExe = 'C:\Program Files\Tailscale\tailscale.exe'
if (Test-Path $tsExe) {
  $j = & $tsExe status --json 2>$null | Out-String | ConvertFrom-Json
  if ($j) {
    $peer = { param($p) [ordered]@{ name = $p.HostName; dns = $p.DNSName; os = $p.OS; ip = @($p.TailscaleIPs)[0]; online = $p.Online; last_seen = $p.LastSeen; exit_node = $p.ExitNode } }
    $tailscale = [ordered]@{ state = $j.BackendState; me = (& $peer $j.Self); peers = @($j.Peer.PSObject.Properties | ForEach-Object { & $peer $_.Value }) }
  }
}

[ordered]@{
  taken = (Get-Date).ToString('o'); admin = $admin
  listening = $listening; connections = $connections; connection_count = $conns.Count
  firewall = $firewall; network_profile = $activeProfile; defender = $defender; threats = $threats
  startup = $startup; services = $services; tasks = $tasks
  admins = $admins; users = $users; remote = $remote; shares = $shares; drives = $drives; updates = $updates; failed_sign_ins = $failed
  lan = $lan; tailscale = $tailscale
} | ConvertTo-Json -Depth 6 -Compress
